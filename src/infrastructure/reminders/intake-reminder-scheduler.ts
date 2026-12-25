import { createSerialTaskQueue } from '@/infrastructure/database/serial-task-queue';
import type { SQLiteDatabase } from 'expo-sqlite';

import {
  INTAKE_REMINDER_HORIZON_DAYS,
  localCivilDate,
  planIntakeReminders,
  type PlannedIntakeReminder,
} from '@/domain/reminders/intake-reminder';
import {
  type IntakeGroupKey,
  type PendingIntakeCount,
  pendingIntakeCountForGroups,
  snapshotGeneratedIntake,
} from '@/domain/intakes/intake-tracking';
import { generateIntakes } from '@/domain/treatments/generate-intakes';
import { reconcileIntakePostponements } from '@/infrastructure/intakes/intake-postponement-service';
import type { Treatment } from '@/domain/treatments/treatment';
import {
  listPendingIntakeCounts,
  materializeIntakeSnapshots,
} from '@/infrastructure/intakes/intake-repository';
import { listTreatments } from '@/infrastructure/treatments/treatment-repository';
import {
  cancelIntakeReminders,
  cancelScheduledNotifications,
  getLocalNotificationPermission,
  scheduleIntakeReminder,
} from './local-notifications';
import {
  getGlobalIntakeReminderSettings,
  isIntakeRemindersEnabled,
  listScheduledReminderManifest,
  replaceScheduledReminderManifest,
} from './intake-reminder-repository';

// Le démarrage et les validations peuvent se chevaucher. Une seule opération
// à la fois doit lire et remplacer le manifeste des notifications natives.
const reminderQueue = createSerialTaskQueue();

export function synchronizeIntakeReminders(
  database: SQLiteDatabase,
  now?: Date,
) {
  return reminderQueue.run(() => rebuildReminders(database, now));
}

export function synchronizeTreatmentIntakeReminders(
  database: SQLiteDatabase,
  treatmentId: number,
  now?: Date,
) {
  return reminderQueue.run(() => refreshReminders(database, treatmentId, now));
}

export async function refreshAfterIntakeChange(
  database: SQLiteDatabase,
  groups: readonly IntakeGroupKey[],
  now?: Date,
): Promise<void> {
  try {
    await reminderQueue.run(async () => {
      const current = now ?? new Date();
      try {
        await refreshReminders(database, groups, current);
      } finally {
        await reconcileIntakePostponements(database, current, true, groups);
      }
    });
  } catch {
    // La prise est déjà enregistrée, parfois avec un mouvement de stock.
    // Ne pas inviter à la rejouer. Le retour au premier plan resynchronise.
  }
}

/**
 * Recalcule l’intégralité des rappels de prise.
 *
 * L’ordre des vérifications est une règle de sûreté : rien n’est supprimé avant
 * de savoir que la suppression est voulue. Seule une désactivation explicite
 * efface la programmation. Une permission Android retirée laisse les alarmes en
 * place : elles ne peuvent pas être affichées tant que la permission manque,
 * mais elles redeviennent utiles dès qu’elle est rendue, alors qu’une
 * suppression silencieuse serait irrécupérable sans action de l’utilisatrice.
 */
async function rebuildReminders(
  database: SQLiteDatabase,
  now = new Date(),
): Promise<number> {
  if (!(await isIntakeRemindersEnabled(database))) {
    await cancelIntakeReminders();
    await replaceScheduledReminderManifest(database, []);
    return 0;
  }
  if ((await getLocalNotificationPermission()) !== 'granted') {
    return (await listScheduledReminderManifest(database)).length;
  }
  await cancelIntakeReminders();
  await replaceScheduledReminderManifest(database, []);
  const until = new Date(now);
  until.setDate(until.getDate() + INTAKE_REMINDER_HORIZON_DAYS);
  const treatments = await listTreatments(database);
  const planned = planIntakeReminders(
    treatments,
    await getGlobalIntakeReminderSettings(database),
    now,
    until,
  );
  await materializePlannedIntakes(database, treatments, planned, now, until);
  const pending = await listPendingIntakeCounts(
    database,
    localCivilDate(now),
    localCivilDate(until),
  );
  const manifest: {
    notificationId: string;
    scheduledAt: string;
    treatmentIds: readonly number[];
  }[] = [];
  try {
    for (const reminder of planned) {
      const item = await schedulePending(reminder, treatments, pending);
      if (item) manifest.push(item);
    }
    await replaceScheduledReminderManifest(database, manifest);
    return manifest.length;
  } catch (error) {
    await cancelIntakeReminders();
    await replaceScheduledReminderManifest(database, []);
    throw error;
  }
}

async function refreshReminders(
  database: SQLiteDatabase,
  change: number | readonly IntakeGroupKey[],
  now = new Date(),
): Promise<number> {
  const existing = await listScheduledReminderManifest(database);
  const groups = typeof change === 'number' ? undefined : change;
  if (!(await isIntakeRemindersEnabled(database))) {
    if (groups) return existing.length;
    await cancelScheduledNotifications(
      existing.map((item) => item.notificationId),
    );
    await replaceScheduledReminderManifest(database, []);
    return 0;
  }
  // Même règle que la synchronisation complète : une permission manquante ne
  // justifie pas de détruire une programmation encore récupérable. Le prochain
  // passage au premier plan avec la permission rendue recalculera tout.
  if ((await getLocalNotificationPermission()) !== 'granted') {
    return existing.length;
  }
  if (!groups) await reconcileIntakePostponements(database, now, true);
  const until = new Date(now);
  until.setDate(until.getDate() + INTAKE_REMINDER_HORIZON_DAYS);
  const treatments = await listTreatments(database);
  const desired = planIntakeReminders(
    treatments,
    await getGlobalIntakeReminderSettings(database),
    now,
    until,
  );
  if (!groups)
    await materializePlannedIntakes(database, treatments, desired, now, until);
  const affectedTimes = new Set<string>();
  if (typeof change === 'number') {
    for (const item of existing)
      if (item.treatmentIds.includes(change))
        affectedTimes.add(item.scheduledAt);
  }
  for (const item of desired) {
    const affected =
      typeof change === 'number'
        ? item.treatmentIds.includes(change)
        : item.scheduledAt > now &&
          item.groups.some((group) =>
            change.some(
              (key) => key.date === group.date && key.slot === group.slot,
            ),
          );
    if (affected) affectedTimes.add(item.scheduledAt.toISOString());
  }
  if (!affectedTimes.size) return existing.length;
  const dates = groups?.map((group) => group.date).sort();
  const pending = await listPendingIntakeCounts(
    database,
    dates?.[0] ?? localCivilDate(now),
    dates?.at(-1) ?? localCivilDate(until),
  );
  const removed = existing.filter((item) =>
    affectedTimes.has(item.scheduledAt),
  );
  const manifest = existing.filter(
    (item) => !affectedTimes.has(item.scheduledAt),
  );
  const created: string[] = [];
  try {
    for (const reminder of desired) {
      if (!affectedTimes.has(reminder.scheduledAt.toISOString())) continue;
      const item = await schedulePending(reminder, treatments, pending);
      if (item) {
        created.push(item.notificationId);
        manifest.push(item);
      }
    }
    await cancelScheduledNotifications(
      removed.map((item) => item.notificationId),
    );
    await replaceScheduledReminderManifest(database, manifest);
    return manifest.length;
  } catch (error) {
    await cancelScheduledNotifications(created);
    throw error;
  }
}

async function schedulePending(
  reminder: PlannedIntakeReminder,
  treatments: readonly Treatment[],
  pending: readonly PendingIntakeCount[],
) {
  const groups = reminder.groups.filter(
    (group) => pendingIntakeCountForGroups(pending, [group]) > 0,
  );
  if (!groups.length) return null;
  return {
    notificationId: await scheduleIntakeReminder(
      reminder.scheduledAt,
      groups,
      pendingIntakeCountForGroups(pending, groups),
      ...(reminderNeedsBoxSelection(reminder, treatments) ||
      pending.some(
        (item) =>
          item.removedFromPillbox &&
          groups.some(
            (group) => group.date === item.date && group.slot === item.slot,
          ),
      )
        ? [true]
        : []),
    ),
    scheduledAt: reminder.scheduledAt.toISOString(),
    treatmentIds: reminder.treatmentIds,
  };
}

function reminderNeedsBoxSelection(
  reminder: PlannedIntakeReminder,
  treatments: readonly Treatment[],
): boolean {
  const byId = new Map(
    treatments.map((treatment) => [treatment.id, treatment]),
  );
  return reminder.treatmentIds.some((id) => {
    const treatment = byId.get(id);
    return (
      treatment?.dosageKind === 'SCHEDULED' && !treatment.includedInPillbox
    );
  });
}

async function materializePlannedIntakes(
  database: SQLiteDatabase,
  treatments: readonly Treatment[],
  planned: readonly PlannedIntakeReminder[],
  from: Date,
  until: Date,
): Promise<void> {
  const expected = new Set<string>();
  for (const reminder of planned)
    for (const treatmentId of reminder.treatmentIds)
      for (const group of reminder.groups)
        expected.add(`${treatmentId}:${group.date}:${group.slot}`);
  const treatmentById = new Map(treatments.map((item) => [item.id, item]));
  const intakes = generateIntakes(
    treatments,
    localCivilDate(from),
    localCivilDate(until),
    { includeTreatmentsOutsidePillbox: true },
  ).filter((item) =>
    expected.has(`${item.treatmentId}:${item.date}:${item.slot}`),
  );
  await materializeIntakeSnapshots(
    database,
    intakes.map((item) =>
      snapshotGeneratedIntake(
        item,
        treatmentById.get(item.treatmentId)?.pharmaceuticalForm ?? null,
      ),
    ),
  );
}
