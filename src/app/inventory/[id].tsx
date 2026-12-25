import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { BoxDeletionConfirmation } from '@/components/inventory/delete-confirmation';
import { parseStockQuantity } from '@/domain/inventory/stock-quantity';
import { GenericGroupSection } from '@/components/medications/generic-group-section';
import { OrphanBoxGenericMatch } from '@/components/medications/orphan-box-generic-match';
import {
  formatFrenchDateTime,
  formatLongFrenchCivilDate,
} from '@/components/treatments/civil-date';
import {
  buildAttachedSpecialtyCisSet,
  isOrphanBox,
} from '@/domain/inventory/box-attachment';
import {
  isExpired,
  todayIso,
  type StockMovement,
} from '@/domain/inventory/inventory';
import type { TreatmentGenericEquivalence } from '@/domain/preparations/preparation';
import type { Treatment } from '@/domain/treatments/treatment';
import {
  updateSupplementLot,
  adjustMedicationBox,
  deleteUnusedMedicationBox,
  discardExpiredMedicationBox,
  getMedicationBox,
  getMedicationBoxRemovalAction,
  listStockMovements,
  type MedicationBoxRemovalAction,
} from '@/infrastructure/inventory/inventory-repository';
import { listAllGenericEquivalenceConfirmations } from '@/infrastructure/treatments/generic-equivalence-repository';
import { listTreatments } from '@/infrastructure/treatments/treatment-repository';
import {
  AppCard,
  AppModal,
  AppField,
  AppScreen,
  Banner,
  DenseList,
  DenseRow,
  LoadingState,
  Message,
  PillButton,
  ProgressBar,
  Section,
  STOCK_MOVEMENT_TYPE_LABELS,
  StackHeader,
  Stepper,
  Tile,
  TileRow,
  colors,
  severity as severityScale,
  typography,
  useToast,
  type SeverityLevel,
} from '@/ui';

export default function BoxDetailScreen() {
  const database = useSQLiteContext();
  const { showToast } = useToast();
  const { id: idParam } = useLocalSearchParams<{ id: string }>();
  const id = Number(idParam);
  const [box, setBox] =
    useState<Awaited<ReturnType<typeof getMedicationBox>>>(null);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [treatments, setTreatments] = useState<Treatment[]>([]);
  const [equivalences, setEquivalences] = useState<
    TreatmentGenericEquivalence[]
  >([]);
  /** Pré-rempli avec la quantité restante réelle, jamais la quantité initiale. */
  const [editedLot, setEditedLot] = useState<string | null>(null);
  const [quantityText, setQuantityText] = useState('0');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  let quantity = NaN;
  try {
    quantity = parseStockQuantity(quantityText);
  } catch {
    // Conserver la saisie brute ; la validation affiche l’erreur à l’enregistrement.
  }
  const [explanation, setExplanation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [removalAction, setRemovalAction] =
    useState<MedicationBoxRemovalAction | null>(null);
  const [discardVisible, setDiscardVisible] = useState(false);
  const [discardError, setDiscardError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteConfirmationVisible, setDeleteConfirmationVisible] =
    useState(false);

  const load = async () => {
    if (!Number.isInteger(id))
      throw new Error('Identifiant de boîte invalide.');
    const [
      nextBox,
      nextMovements,
      nextRemovalAction,
      nextTreatments,
      nextConfirmations,
    ] = await Promise.all([
      getMedicationBox(database, id),
      listStockMovements(database, id),
      getMedicationBoxRemovalAction(database, id),
      listTreatments(database),
      listAllGenericEquivalenceConfirmations(database),
    ]);
    setBox(nextBox);
    setMovements(nextMovements);
    setRemovalAction(nextRemovalAction);
    setTreatments(nextTreatments);
    setEquivalences(
      nextConfirmations.map((confirmation) => ({
        treatmentId: confirmation.treatmentId,
        cis: confirmation.cis,
      })),
    );
    if (nextBox) setQuantityText(String(nextBox.remainingQuantity));
  };

  useEffect(() => {
    load().catch((reason: unknown) =>
      setError(
        reason instanceof Error ? reason.message : 'Chargement impossible.',
      ),
    );
    // La base et l’identifiant sont les seules sources de rechargement.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [database, id]);

  const adjust = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await adjustMedicationBox(
        database,
        id,
        parseStockQuantity(quantityText),
        'MANUAL_ADJUSTMENT',
        explanation,
      );
      setExplanation('');
      setError(null);
      await load();
      showToast('Ajustement du stock enregistré.', 'success');
    } catch (reason: unknown) {
      setError(
        reason instanceof Error ? reason.message : 'Ajustement impossible.',
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const discard = async () => {
    if (!box || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setDiscardError(null);
    try {
      await discardExpiredMedicationBox(database, id, box.remainingQuantity);
      await load();
      setDiscardVisible(false);
      showToast('Boîte périmée déstockée. Historique conservé.', 'success');
    } catch (reason: unknown) {
      setDiscardError(
        reason instanceof Error ? reason.message : 'Déstockage impossible.',
      );
      await load().catch(() => undefined);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  /**
   * En cas de refus, l'écran est rechargé : la raison du refus vient de la
   * base et non de l'état affiché avant la confirmation.
   */
  const remove = async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteUnusedMedicationBox(database, id);
      router.replace('/inventory');
    } catch (reason: unknown) {
      setDeleteError(
        reason instanceof Error ? reason.message : 'Suppression impossible.',
      );
      setDeleting(false);
      await load().catch(() => undefined);
    }
  };

  const attachedCis = useMemo(
    () => buildAttachedSpecialtyCisSet(treatments, equivalences),
    [treatments, equivalences],
  );

  if (!box) {
    return (
      <AppScreen header={<StackHeader title="Boîte" />}>
        {error ? (
          <Message tone="error">{error}</Message>
        ) : (
          <LoadingState label="Chargement de la boîte…" />
        )}
      </AppScreen>
    );
  }

  const today = todayIso();
  const expired = isExpired(box.expirationDate, today);
  const orphan = isOrphanBox(box, attachedCis);
  const level: SeverityLevel = expired
    ? 'high'
    : box.remainingQuantity === 0
      ? 'warning'
      : 'ok';
  const blockedReason = REMOVAL_BLOCKED_REASONS[removalAction ?? 'DELETE'];

  return (
    <AppScreen
      header={
        <StackHeader subtitle={box.specialtyName} title={`Boîte #${box.id}`} />
      }
    >
      <AppCard>
        <Text style={typography.sectionLabel}>Quantité restante</Text>
        <View style={styles.remainingRow}>
          <Text
            style={[styles.remaining, { color: severityScale[level].text }]}
          >
            {box.remainingQuantity}
          </Text>
          <Text style={styles.initial}>/ {box.initialQuantity}</Text>
        </View>
        <ProgressBar
          color={severityScale[level].text}
          height={6}
          ratio={
            box.initialQuantity > 0
              ? box.remainingQuantity / box.initialQuantity
              : 0
          }
        />
        <TileRow>
          <Tile label="Lot" value={box.lot ?? 'Non renseigné'} />
          <Tile
            label="Péremption"
            value={formatLongFrenchCivilDate(box.expirationDate)}
          />
          <Tile
            label="Origine"
            value={box.origin === 'SCAN' ? 'Scan' : 'Manuelle'}
          />
        </TileRow>
        {!box.archived && box.productType === 'SUPPLEMENT' ? (
          editedLot === null ? (
            <PillButton
              label="Modifier le lot"
              tone="outline"
              onPress={() => setEditedLot(box.lot ?? '')}
            />
          ) : (
            <>
              <AppField
                label="Lot (facultatif)"
                value={editedLot}
                onChangeText={setEditedLot}
                editable={!saving}
              />
              <PillButton
                label="Enregistrer le lot"
                disabled={saving}
                onPress={async () => {
                  if (savingRef.current) return;
                  savingRef.current = true;
                  setSaving(true);
                  try {
                    await updateSupplementLot(database, id, editedLot);
                    setEditedLot(null);
                    setError(null);
                    await load();
                  } catch (reason) {
                    setError(
                      reason instanceof Error
                        ? reason.message
                        : 'Modification impossible.',
                    );
                  } finally {
                    savingRef.current = false;
                    setSaving(false);
                  }
                }}
              />
              <PillButton
                label="Annuler"
                disabled={saving}
                tone="outline"
                onPress={() => setEditedLot(null)}
              />
            </>
          )
        ) : null}
        <Text style={typography.micro}>{box.presentationLabel}</Text>
        {box.productSource !== 'BDPM' ? (
          <Text style={typography.micro}>
            {box.productSource === 'COMPL_ALIM'
              ? 'Complément · Compl’Alim'
              : 'Produit saisi manuellement'}
          </Text>
        ) : null}
      </AppCard>

      {box.archived ? (
        <Banner level="warning" title="Boîte archivée">
          Quantité conservée hors du stock disponible.
        </Banner>
      ) : (
        <>
          {expired ? (
            <Banner level="high" title="Boîte périmée">
              Stock utilisable : 0. Cette boîte ne pourra pas être sélectionnée
              pendant une préparation.
            </Banner>
          ) : null}
          {orphan ? (
            <Banner level="warning" title="Aucun traitement actif associé">
              Aucun traitement actif ne correspond à ce produit : cette boîte ne
              participe à aucun calcul de besoin pour l’instant.
            </Banner>
          ) : null}
          {box.productSource === 'BDPM' ? (
            <OrphanBoxGenericMatch
              onConfirmed={() => {
                void load();
                showToast(
                  'Équivalence générique confirmée pour ce traitement.',
                  'success',
                );
              }}
              personalDatabase={database}
              specialtyCis={box.specialtyCis}
              specialtyName={box.specialtyName}
            />
          ) : null}
          {box.productSource === 'BDPM' ? (
            <GenericGroupSection cis={box.specialtyCis} />
          ) : null}

          <Section label="Ajuster le stock physique">
            <AppCard>
              <View style={styles.adjustRow}>
                <Text style={styles.adjustLabel}>
                  Nouvelle quantité restante
                </Text>
                <Stepper
                  disabled={saving}
                  input={{ value: quantityText, onChangeText: setQuantityText }}
                  label="nouvelle quantité restante"
                  min={0}
                  max={Number.MAX_SAFE_INTEGER / 2}
                  onChange={(value) => setQuantityText(String(value))}
                  value={quantity}
                />
              </View>
              <Text style={typography.micro}>
                Stock final de la boîte, et non quantité à ajouter. Demi-unités
                acceptées (exemple : 2,5).
              </Text>
              <AppField
                editable={!saving}
                label="Explication de l’ajustement"
                multiline
                onChangeText={setExplanation}
                placeholder="Pourquoi le stock diffère-t-il ?"
                value={explanation}
              />
              {error ? <Message tone="error">{error}</Message> : null}
              <PillButton
                disabled={saving}
                label="Enregistrer l’ajustement"
                onPress={() => void adjust()}
              />
              <PillButton
                disabled={saving}
                label="Annuler la saisie"
                onPress={() => {
                  setQuantityText(String(box.remainingQuantity));
                  setExplanation('');
                  setError(null);
                }}
              />
            </AppCard>
          </Section>

          <Section label="Retirer cette boîte du stock">
            {expired && box.remainingQuantity > 0 ? (
              <PillButton
                disabled={saving || deleting}
                label="Déstocker la boîte périmée"
                onPress={() => {
                  setDiscardError(null);
                  setDiscardVisible(true);
                }}
                tone="destructive"
              />
            ) : null}
            {deleteError ? <Message tone="error">{deleteError}</Message> : null}
            {removalAction === 'DELETE' ? (
              <PillButton
                disabled={deleting || saving}
                height={46}
                label="Supprimer cette boîte"
                onPress={() => setDeleteConfirmationVisible(true)}
                tone="destructive"
              />
            ) : blockedReason ? (
              <Banner level="warning" title="Suppression impossible">
                {blockedReason}
              </Banner>
            ) : null}
          </Section>

          <AppModal
            visible={discardVisible}
            title="Déstocker cette boîte périmée ?"
            primaryLabel="Confirmer le déstockage"
            destructive
            busy={saving}
            onCancel={() => {
              if (!savingRef.current) setDiscardVisible(false);
            }}
            onPrimary={() => void discard()}
          >
            <Text style={typography.detail}>
              {`Boîte #${box.id} de ${box.specialtyName}, lot ${box.lot ?? 'non renseigné'} : retirer les ${box.remainingQuantity} unité(s) restantes pour péremption. La boîte et son historique seront conservés.`}
            </Text>
            {discardError ? (
              <Message tone="error">{discardError}</Message>
            ) : null}
          </AppModal>

          <BoxDeletionConfirmation
            box={box}
            onCancel={() => setDeleteConfirmationVisible(false)}
            onConfirm={() => {
              setDeleteConfirmationVisible(false);
              void remove();
            }}
            visible={deleteConfirmationVisible}
          />
        </>
      )}
      <Section aside={String(movements.length)} label="Mouvements">
        <DenseList>
          {movements.map((movement, index) => (
            <DenseRow
              detail={`${movement.explanation} · reste ${movement.quantityAfter}`}
              first={index === 0}
              key={movement.id}
              title={
                <View style={styles.movementTitle}>
                  <Text style={styles.movementType}>
                    {STOCK_MOVEMENT_TYPE_LABELS[movement.type]}
                  </Text>
                  <Text style={styles.movementDate}>
                    {formatFrenchDateTime(movement.createdAt)}
                  </Text>
                </View>
              }
              trailing={
                <Text
                  style={[
                    styles.delta,
                    movement.quantityDelta >= 0
                      ? styles.deltaPositive
                      : styles.deltaNegative,
                  ]}
                >
                  {movement.quantityDelta >= 0 ? '+' : '−'}
                  {Math.abs(movement.quantityDelta)}
                </Text>
              }
            />
          ))}
        </DenseList>
      </Section>
    </AppScreen>
  );
}

const REMOVAL_BLOCKED_REASONS: Record<
  MedicationBoxRemovalAction,
  string | null
> = {
  DELETE: null,
  KEEP_USED_IN_PREPARATION:
    'Cette boîte a déjà servi à une préparation : la supprimer effacerait cet historique. Utilisez « Archiver » dans le stock.',
  KEEP_USED_FOR_OUTSIDE_PILLBOX_INTAKE:
    'Cette boîte a déjà servi à une prise hors pilulier : la supprimer effacerait cet historique. Utilisez « Archiver » dans le stock.',
  KEEP_IN_DRAFT_PREPARATION:
    'Cette boîte est désignée dans une préparation en cours. Terminez ou annulez cette préparation avant de la supprimer.',
};

const styles = StyleSheet.create({
  remainingRow: { alignItems: 'baseline', flexDirection: 'row', gap: 7 },
  remaining: {
    ...typography.numeric,
    fontSize: 26,
    lineHeight: 29,
  },
  initial: {
    color: colors.textTertiary,
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 15,
  },
  adjustRow: {
    alignItems: 'stretch',
    gap: 12,
    justifyContent: 'space-between',
  },
  adjustLabel: {
    ...typography.itemTitle,
    fontSize: 14.5,
    minWidth: 0,
  },
  movementTitle: { gap: 3 },
  movementType: {
    ...typography.itemTitle,
    fontSize: 13.5,
    lineHeight: 17,
  },
  movementDate: {
    ...typography.numeric,
    color: colors.textTertiary,
    fontSize: 11,
    fontWeight: '500',
    lineHeight: 14,
  },
  delta: {
    ...typography.numeric,
    fontSize: 15,
    lineHeight: 18,
  },
  deltaPositive: { color: colors.success },
  deltaNegative: { color: colors.destructive },
});
