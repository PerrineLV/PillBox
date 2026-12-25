import { useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import {
  formatFrenchWeekdayAndDate,
  formatLongFrenchCivilDate,
} from '@/components/treatments/civil-date';
import { allocateItemCompletion } from '@/domain/preparations/pending-completion';
import { buildBoxFillingGuide } from '@/domain/preparations/box-filling-guide';
import type { MedicationBox } from '@/domain/inventory/inventory';
import type {
  MedicationRequirement,
  PreparationSnapshot,
} from '@/domain/preparations/preparation';
import { formatHalfUnits } from '@/domain/treatments/treatment';
import type { SavedPreparationProgress } from '@/infrastructure/preparations/preparation-repository';
import { Banner, ChevronIcon, colors, typography } from '@/ui';

import { SLOT_LABELS } from './labels';
import { styles } from './styles';

/**
 * Médicament en cours de vérification : le besoin restant tient compte des
 * boîtes déjà retenues dans cette préparation, lorsque la première s'est
 * terminée avant de couvrir toute la semaine.
 */
export type CurrentRequirement = MedicationRequirement & {
  remainingHalfUnits: number;
  contributions: readonly SavedPreparationProgress[];
};

export function MedicationStep({
  snapshot,
  current,
  boxes,
  theoreticalRenewalDate,
  pendingComplementEnabled,
}: {
  snapshot: PreparationSnapshot;
  current: CurrentRequirement;
  boxes: readonly MedicationBox[];
  theoreticalRenewalDate: string | null;
  /** État ticket 30b : réservé aux délivrances encadrées/fractionnées. */
  pendingComplementEnabled: boolean;
}) {
  const cases = snapshot.items.filter(
    (item) => item.specialtyCis === current.specialtyCis,
  );
  const expectedCoverage = allocateItemCompletion(
    cases,
    current.requiredHalfUnits - current.missingHalfUnits,
  );
  const pendingCases = expectedCoverage.filter(
    (item) => item.status === 'PENDING_COMPLEMENT',
  );
  const coveredCaseCount = expectedCoverage.length - pendingCases.length;
  const coverageLabel = `${coveredCaseCount} prise${coveredCaseCount > 1 ? 's' : ''} couverte${coveredCaseCount > 1 ? 's' : ''} sur ${cases.length}.`;
  const pendingCasesLabel = pendingCases
    .map(
      (item) =>
        `${formatFrenchWeekdayAndDate(item.date)} · ${SLOT_LABELS[item.slot]}`,
    )
    .join(' ; ');
  const shortageDescription = `${coverageLabel}${
    theoreticalRenewalDate
      ? ` Selon l’ordonnance, un complément pourrait être demandé à partir du ${formatLongFrenchCivilDate(theoreticalRenewalDate)}. Cette date est indicative et ne garantit pas une délivrance.`
      : ''
  }`;
  const fillingGuide = buildBoxFillingGuide(
    cases,
    current.contributions,
    boxes,
  );
  return (
    <View style={styles.step}>
      {pendingComplementEnabled && pendingCases.length > 0 ? (
        <Banner level="warning" title="Stock insuffisant pour toute la semaine">
          {shortageDescription}
        </Banner>
      ) : null}
      <CaseDetails key={current.specialtyCis} count={cases.length}>
        {pendingComplementEnabled && pendingCases.length > 0 ? (
          <Text style={styles.case}>
            En attente de complément : {pendingCasesLabel}.
          </Text>
        ) : null}
        {current.contributions.length > 0 ? (
          <View>
            <Text style={typography.itemTitle}>Répartition par boîte</Text>
            {fillingGuide.map((step, index) => {
              const lot = step.box?.lot ?? 'non renseigné';
              return (
                <Text
                  key={`${step.contribution.boxId}-${index}`}
                  style={styles.case}
                >
                  • Boîte #{step.contribution.boxId} · lot {lot} :{' '}
                  {step.segments.length > 0
                    ? step.segments
                        .map(
                          (segment) =>
                            `${formatFrenchWeekdayAndDate(segment.item.date)} · ${SLOT_LABELS[segment.item.slot]} (${formatHalfUnits(segment.quantityHalfUnits)})`,
                        )
                        .join(' ; ')
                    : formatHalfUnits(step.contribution.quantityHalfUnits)}
                  {step.remainingInBoxAfterHalfUnits !== null
                    ? `. Après validation, il restera ${formatHalfUnits(step.remainingInBoxAfterHalfUnits)} dans cette boîte.`
                    : '.'}
                </Text>
              );
            })}
          </View>
        ) : null}
        {cases.map((item, index) => {
          const deposited = fillingGuide
            .flatMap((step) => step.segments)
            .filter((segment) => segment.item === item)
            .reduce((sum, segment) => sum + segment.quantityHalfUnits, 0);
          const remaining = item.quantityHalfUnits - deposited;
          const filled = remaining === 0;
          const status = filled
            ? '✓ Remplie'
            : deposited > 0
              ? '→ À compléter'
              : '→ À remplir';
          const quantity = filled
            ? `${formatHalfUnits(item.quantityHalfUnits)} déposée(s)`
            : `${formatHalfUnits(remaining)} à déposer${deposited > 0 ? ` · ${formatHalfUnits(deposited)} déjà déposée(s)` : ''}`;
          const label = `${formatFrenchWeekdayAndDate(item.date)} · ${SLOT_LABELS[item.slot]}`;
          return (
            <Text
              accessibilityLabel={`${label} : ${status}. ${quantity}.`}
              key={`${item.date}-${item.slot}-${index}`}
              style={styles.case}
            >
              {filled ? '✓' : '→'} {label} : {quantity}
            </Text>
          );
        })}
      </CaseDetails>
    </View>
  );
}

function CaseDetails({
  count,
  children,
}: {
  count: number;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Détail par jour"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)}
        style={styles.caseToggle}
      >
        <Text style={styles.caseToggleText}>
          Détail par jour · {count} case{count > 1 ? 's' : ''}
        </Text>
        <ChevronIcon
          direction={expanded ? 'up' : 'down'}
          color={colors.brand}
        />
      </Pressable>
      {expanded ? children : null}
    </View>
  );
}
