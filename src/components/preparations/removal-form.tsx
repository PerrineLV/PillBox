import { useState, useRef } from 'react';
import { Text, View } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { formatLongFrenchCivilDate } from '@/components/treatments/civil-date';
import { parseStockQuantity } from '@/domain/inventory/stock-quantity';
import {
  checkRemoval,
  returnLimit,
  type RemovalPlan,
  type RemovalChoice,
} from '@/domain/preparations/removal';
import { formatHalfUnits as units } from '@/domain/treatments/treatment';
import { removePreparedUnits } from '@/infrastructure/preparations/removal-repository';
import {
  refreshAfterIntakeChange,
  synchronizeTreatmentIntakeReminders,
} from '@/infrastructure/reminders/intake-reminder-scheduler';
import {
  AppScreen,
  ChoicePills,
  AppCard,
  AppField,
  StackHeader,
  Toggle,
  Message,
  PillButton,
  INTAKE_SLOT_LABELS,
  typography,
} from '@/ui';

export function RemovalForm({
  plan,
  name,
  close,
}: {
  plan: RemovalPlan;
  name: string;
  close: () => void;
}) {
  const db = useSQLiteContext();
  const [continuation, setContinuation] =
    useState<RemovalChoice['continuation']>(null);
  const [ids, setIds] = useState<number[]>([]);
  const [amounts, setAmounts] = useState<Record<number, string>>({});
  const [returning, setReturning] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [choice, setChoice] = useState<RemovalChoice>();
  const [error, setError] = useState('');
  const [savedWarning, setSavedWarning] = useState(false);
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const selected = plan.cases.filter((item) => ids.includes(item.id));
  const summary = choice && checkRemoval(plan, choice);
  const total = selected.reduce((sum, item) => sum + item.halfUnits, 0);
  function review() {
    try {
      const returns: Record<number, number> = {};
      if (returning) {
        for (const box of plan.boxes)
          if (box.traceable)
            returns[box.id] =
              2 *
              parseStockQuantity(
                (amounts[box.id] ?? units(returnLimit(selected, box))).trim() ||
                  '0',
              );
        if (!Object.values(returns).some(Boolean))
          throw new Error('Indiquez les quantités à remettre en stock.');
      }
      const next = { ids, returns, continuation, confirmedStorage: confirmed };
      checkRemoval(plan, next);
      setError('');
      setChoice(next);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Vérifiez les quantités.',
      );
    }
  }
  async function submit() {
    if (lock.current || !choice) return;
    lock.current = true;
    setSaving(true);
    try {
      await removePreparedUnits(db, plan, choice);
      if (choice.continuation === 'archive') {
        try {
          await synchronizeTreatmentIntakeReminders(
            db,
            selected[0].treatmentId,
          );
        } catch {
          setSavedWarning(true);
          return;
        }
      } else
        await refreshAfterIntakeChange(
          db,
          selected.map(({ date, slot }) => ({ date, slot })),
        );
      close();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Retrait impossible.',
      );
      lock.current = false;
      setSaving(false);
    }
  }
  if (savedWarning)
    return (
      <AppScreen
        header={<StackHeader title="Retrait enregistré" onBack={close} />}
      >
        <Message tone="warning">
          Rouvrez l’application pour actualiser les rappels.
        </Message>
        <PillButton label="Fermer" onPress={close} />
      </AppScreen>
    );
  return (
    <AppScreen
      header={
        <StackHeader
          title={choice ? 'Confirmer le retrait' : 'Retirer du pilulier'}
          subtitle={name}
          onBack={() => {
            if (!saving) close();
          }}
        />
      }
    >
      {!choice ? (
        <Text style={typography.detail}>
          Cochez uniquement les unités encore présentes.
        </Text>
      ) : null}
      {[...new Set(plan.cases.map((item) => item.treatmentId))].map((id) => {
        const items = plan.cases.filter(
          (item) =>
            item.treatmentId === id && (!choice || ids.includes(item.id)),
        );
        if (!items.length) return null;
        return (
          <AppCard key={id}>
            <Text style={typography.cardTitle}>
              {name} · #{id}
            </Text>
            {items.map((item) => {
              const label = `${formatLongFrenchCivilDate(item.date)} · ${INTAKE_SLOT_LABELS[item.slot]} · ${units(item.halfUnits)} unité(s)${item.status === 'SKIPPED' ? ' · ignorée' : ''}`;
              const origins = Object.entries(item.origins ?? {})
                .map(([id, qty]) => `#${id} × ${units(qty)}`)
                .join(' + ');
              const detail = origins ? `${label} · ${origins}` : label;
              return choice ? (
                <Text key={item.id} style={typography.detail}>
                  {detail}
                </Text>
              ) : (
                <Toggle
                  key={item.id}
                  label={detail}
                  value={ids.includes(item.id)}
                  disabled={!!selected.length && selected[0].treatmentId !== id}
                  onChange={(value) => {
                    setIds(
                      value
                        ? [...ids, item.id]
                        : ids.filter((i) => i !== item.id),
                    );
                    if (!selected.length || (selected.length === 1 && !value))
                      setContinuation(null);
                    setConfirmed(false);
                    setAmounts({});
                    setReturning(false);
                  }}
                />
              );
            })}
            {items[0].active && selected[0]?.treatmentId === id ? (
              <>
                {!choice ? (
                  <>
                    <Text style={typography.cardTitle}>
                      Le traitement continue-t-il ?
                    </Text>
                    <ChoicePills<'continue' | 'archive'>
                      options={[
                        { value: 'continue', label: 'Oui' },
                        { value: 'archive', label: 'Non, archiver' },
                      ]}
                      value={continuation}
                      onChange={setContinuation}
                    />
                  </>
                ) : null}
                <Message tone="warning">
                  {continuation === 'archive'
                    ? 'Le traitement sera archivé et ses rappels arrêtés.'
                    : continuation === 'continue'
                      ? 'Traitement actif. Les prises retirées restent suivies hors pilulier.'
                      : 'Le traitement est toujours actif.'}
                </Message>
              </>
            ) : null}
          </AppCard>
        );
      })}
      {!plan.cases.length ? (
        <Message tone="info">Aucune case à retirer.</Message>
      ) : (
        <>
          <Text style={typography.cardTitle}>
            {units(total)} unité(s) à retirer
          </Text>
          {!choice ? (
            <AppCard>
              {plan.boxes.some(
                (box) => box.traceable && returnLimit(selected, box) > 0,
              ) ? (
                <Toggle
                  label="Remettre des unités en stock"
                  value={returning}
                  onChange={(value) => {
                    setReturning(value);
                    setConfirmed(false);
                  }}
                />
              ) : null}
              {plan.boxes.map((box) => (
                <View key={box.id}>
                  <Text style={typography.detail}>
                    Boîte #{box.id} · {box.name} · lot{' '}
                    {box.lot ?? 'non renseigné'} ·{' '}
                    {formatLongFrenchCivilDate(box.expiry)}
                  </Text>
                  {!box.traceable || selected.some((item) => !item.origins) ? (
                    <Text style={typography.micro}>
                      Retour impossible · boîte archivée, périmée ou origine non
                      vérifiable.
                    </Text>
                  ) : returning && returnLimit(selected, box) > 0 ? (
                    <AppField
                      label={`Retour identifié (max. ${units(returnLimit(selected, box))})`}
                      keyboardType="decimal-pad"
                      value={
                        amounts[box.id] ?? units(returnLimit(selected, box))
                      }
                      onChangeText={(value) => {
                        setAmounts({ ...amounts, [box.id]: value });
                        setConfirmed(false);
                      }}
                    />
                  ) : null}
                </View>
              ))}
              {returning ? (
                <Toggle
                  label="J’ai suivi l’ordre de remplissage et je confirme les lots et la bonne conservation des unités."
                  value={confirmed}
                  onChange={setConfirmed}
                />
              ) : null}
            </AppCard>
          ) : null}
          {summary && choice ? (
            <AppCard>
              {plan.boxes.map((box) =>
                choice.returns[box.id] ? (
                  <Text key={box.id} style={typography.detail}>
                    Retour boîte #{box.id} · lot {box.lot} ·{' '}
                    {units(choice.returns[box.id])} unité(s)
                  </Text>
                ) : null,
              )}
              <Text style={typography.cardTitle}>
                À éliminer · {units(summary.discarded)} unité(s)
              </Text>
              <Text style={typography.detail}>
                Prescription et posologie inchangées.
              </Text>
            </AppCard>
          ) : null}
          {!summary || summary.discarded > 0 ? (
            <Text style={typography.detail}>
              Les unités non remises en stock seront éliminées sans autre
              déstockage. Rapportez les médicaments à la pharmacie.
            </Text>
          ) : null}
          {error ? <Message tone="error">{error}</Message> : null}
          <PillButton
            label={choice ? 'Confirmer le retrait' : 'Vérifier le retrait'}
            disabled={!ids.length || saving}
            onPress={() => (choice ? void submit() : review())}
          />
          {choice ? (
            <PillButton
              label="Modifier"
              tone="outline"
              disabled={saving}
              onPress={() => setChoice(undefined)}
            />
          ) : null}
        </>
      )}
      <PillButton
        label="Annuler"
        tone="outline"
        disabled={saving}
        onPress={close}
      />
    </AppScreen>
  );
}
