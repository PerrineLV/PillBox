import type { SQLiteDatabase } from 'expo-sqlite';
import { buildBoxFillingGuide } from '@/domain/preparations/box-filling-guide';
import { archiveTreatmentInTransaction } from '@/infrastructure/treatments/treatment-repository';
import { todayIso } from '@/domain/inventory/inventory';
import {
  checkRemoval,
  type RemovalPlan,
  type RemovalCase,
  type OriginBox,
  type RemovalChoice,
} from '@/domain/preparations/removal';

export async function readRemovalPlan(
  db: SQLiteDatabase,
  preparationId: number,
  cis: string,
): Promise<RemovalPlan> {
  const cases = await db.getAllAsync<RemovalCase>(
    `
 SELECT p.id,p.source_treatment_id treatmentId,p.intake_date date,p.slot,p.quantity_half_units halfUnits,
 COALESCE(i.status,'UNSET') status, EXISTS(SELECT 1 FROM treatments t WHERE t.id=p.source_treatment_id AND t.archived_at IS NULL AND t.active=1) active
 FROM preparation_items p JOIN preparations prep ON prep.id=p.preparation_id
 LEFT JOIN intake_records i ON i.source_treatment_id=p.source_treatment_id AND i.intake_date=p.intake_date AND i.slot=p.slot
 WHERE prep.status='COMPLETED' AND p.preparation_id=? AND p.specialty_cis=?
 AND p.removed_at IS NULL AND COALESCE(p.completion_status,'FILLED')='FILLED'
 AND COALESCE(i.status,'UNSET') IN ('UNSET','SKIPPED')
 ORDER BY p.source_treatment_id,p.intake_date,CASE p.slot WHEN 'morning' THEN 1 WHEN 'noon' THEN 2 WHEN 'evening' THEN 3 ELSE 4 END`,
    preparationId,
    cis,
  );
  const boxes = await db.getAllAsync<OriginBox>(
    `
 SELECT b.id,b.specialty_name name,u.lot,u.expiration_date expiry,
 u.quantity_half_units-u.returned_half_units availableHalfUnits,
 (b.archived=0 AND b.expiration_date>=? AND b.expiration_date=u.expiration_date
 AND length(trim(u.lot))>0 AND b.lot=u.lot AND b.presentation_cip13=u.presentation_cip13
 AND b.specialty_cis=COALESCE(u.matched_cis,u.specialty_cis)
 AND EXISTS (SELECT 1 FROM stock_movements m WHERE m.preparation_id=u.preparation_id AND m.box_id=b.id AND m.type='PILLBOX_PREPARATION')) traceable
 FROM preparation_box_usages u JOIN medication_boxes b ON b.id=u.box_id
 WHERE u.preparation_id=? AND u.specialty_cis=? ORDER BY b.id`,
    todayIso(),
    preparationId,
    cis,
  );
  // Rejouer le guide sur TOUTES les cases, y compris les prises passées.
  // Les compléments différés ne suivent pas forcément le guide initial.
  const items = await db.getAllAsync<{
    id: number;
    treatmentId: number;
    date: string;
    slot: RemovalCase['slot'];
    quantityHalfUnits: number;
  }>(
    `
    SELECT id,source_treatment_id treatmentId,intake_date date,slot,quantity_half_units quantityHalfUnits
    FROM preparation_items WHERE preparation_id=? AND specialty_cis=?
      AND COALESCE(completion_status,'FILLED')='FILLED' ORDER BY id`,
    preparationId,
    cis,
  );
  const contributions = await db.getAllAsync<{
    boxId: number;
    quantityHalfUnits: number;
    used: number;
  }>(
    `
    SELECT p.box_id boxId,p.quantity_half_units quantityHalfUnits,u.quantity_half_units used
    FROM preparation_progress p JOIN preparation_box_usages u USING(preparation_id,specialty_cis,box_id)
    WHERE p.preparation_id=? AND p.specialty_cis=? ORDER BY p.rowid`,
    preparationId,
    cis,
  );
  const filled = items.reduce((sum, item) => sum + item.quantityHalfUnits, 0);
  const used = await db.getFirstAsync<{ total: number }>(
    `SELECT SUM(quantity_half_units) total FROM preparation_box_usages WHERE preparation_id=? AND specialty_cis=?`,
    preparationId,
    cis,
  );
  if (!used || filled > used.total)
    throw new Error('Impossible de vérifier les cases remplies.');
  if (boxes.length === 1) {
    for (const item of cases) item.origins = { [boxes[0].id]: item.halfUnits };
  } else if (
    contributions.length === boxes.length &&
    contributions.every((c) => c.used === c.quantityHalfUnits) &&
    filled === used?.total
  ) {
    const steps = buildBoxFillingGuide(
      items.map((item) => ({
        ...item,
        specialtyCis: cis,
        specialtyName: '',
        pharmaceuticalForm: null,
      })),
      contributions,
      [],
    );
    const byId = new Map(
      cases.map((item) => [
        `${item.treatmentId}:${item.date}:${item.slot}`,
        item,
      ]),
    );
    for (const step of steps)
      for (const segment of step.segments) {
        const item = byId.get(
          `${segment.item.treatmentId}:${segment.item.date}:${segment.item.slot}`,
        );
        if (item) {
          item.origins ??= {};
          item.origins[step.contribution.boxId] = segment.quantityHalfUnits;
        }
      }
  }
  return { preparationId, cis, cases, boxes };
}

export async function removePreparedUnits(
  db: SQLiteDatabase,
  preview: RemovalPlan,
  choice: RemovalChoice,
) {
  await db.withExclusiveTransactionAsync(async (tx) => {
    const plan = await readRemovalPlan(tx, preview.preparationId, preview.cis);
    if (JSON.stringify(plan) !== JSON.stringify(preview))
      throw new Error(
        'La préparation ou le stock a changé. Recommencez le retrait.',
      );
    const { selected } = checkRemoval(plan, choice);
    if (choice.continuation === 'archive')
      await archiveTreatmentInTransaction(tx, selected[0].treatmentId);
    for (const item of selected) {
      const result = await tx.runAsync(
        'UPDATE preparation_items SET removed_at=CURRENT_TIMESTAMP WHERE id=? AND removed_at IS NULL',
        item.id,
      );
      if (result.changes !== 1) throw new Error('Case déjà retirée.');
    }
    for (const box of plan.boxes) {
      const amount = choice.returns[box.id];
      if (!amount) continue;
      await tx.runAsync(
        'UPDATE preparation_box_usages SET returned_half_units=returned_half_units+? WHERE preparation_id=? AND specialty_cis=? AND box_id=?',
        amount,
        plan.preparationId,
        plan.cis,
        box.id,
      );
      const update = await tx.runAsync(
        'UPDATE medication_boxes SET remaining_quantity=remaining_quantity+?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND archived=0',
        amount / 2,
        box.id,
      );
      if (update.changes !== 1) throw new Error('Boîte indisponible.');
      await tx.runAsync(
        `INSERT INTO stock_movements(box_id,type,quantity_delta,quantity_after,explanation,lot)
 SELECT id,'CORRECTION',?,remaining_quantity,?,lot FROM medication_boxes WHERE id=?`,
        amount / 2,
        `Retour du pilulier #${plan.preparationId} · traitement #${selected[0].treatmentId}`,
        box.id,
      );
    }
  });
}
