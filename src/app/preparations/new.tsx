import type { BarcodeScanningResult } from 'expo-camera';
import { CameraView } from 'expo-camera';
import { router, Stack } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import type { SQLiteDatabase } from 'expo-sqlite';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Text, type ScrollViewInstance, View } from 'react-native';

import { GenericMatchConfirmation } from '@/components/medications/generic-match-confirmation';
import {
  BoxConfirmation,
  type PendingBox,
} from '@/components/preparations/box-confirmation';
import { Centered } from '@/components/preparations/centered';
import { DailyFinalCheck } from '@/components/preparations/daily-final-check';
import {
  MedicationStep,
  type CurrentRequirement,
} from '@/components/preparations/medication-step';
import { PreparationGrid } from '@/components/preparations/preparation-grid';
import { StockBoxChoice } from '@/components/preparations/stock-box-choice';
import { styles } from '@/components/preparations/styles';
import { UsageSummary } from '@/components/preparations/usage-summary';
import { WeekChoice } from '@/components/preparations/week-choice';
import { usePreparationKeepAwake } from '@/components/preparations/use-preparation-keep-awake';
import { useBarcodeScanner } from '@/components/scanning/use-barcode-scanner';
import {
  ScanHeader,
  Viewfinder,
  WithoutScanLink,
} from '@/components/scanning/viewfinder';
import { parseGs1DataMatrix } from '@/domain/datamatrix/parse-gs1';
import { buildWeeklyGrid } from '@/domain/home/weekly-grid';
import {
  formatFrenchCivilPeriod,
  formatLongFrenchCivilDate,
} from '@/components/treatments/civil-date';
import {
  parseGs1Expiration,
  todayIso,
  type MedicationBox,
} from '@/domain/inventory/inventory';
import { normalizeScannedGtinToCip13 } from '@/domain/medications/normalize-scanned-identifier';
import {
  effectiveUsableBoxes,
  generatePreparationSnapshot,
  listBoxesForMedication,
  matchScannedBox,
  preparationWeeks,
  preparationWeekState,
  remainingHalfUnitsFor,
  verifyPreparationBox,
  type BoxVerificationMethod,
  type KnownPreparation,
  type PreparationSnapshot,
} from '@/domain/preparations/preparation';
import type { PrescriptionItem } from '@/domain/prescriptions/prescription';
import {
  productSourceFromKey,
  type Treatment,
} from '@/domain/treatments/treatment';
import { listIntakeHistory } from '@/infrastructure/intakes/intake-repository';
import { listMedicationBoxes } from '@/infrastructure/inventory/inventory-repository';
import {
  getGenericGroupMembers,
  type GenericGroupMember,
} from '@/infrastructure/medications/medication-reference';
import { useMedicationReferenceDatabase } from '@/infrastructure/medications/medication-reference-provider';
import {
  cancelPreparation,
  createPreparation,
  completePreparation,
  getLatestDraftPreparation,
  listPreparationWeeks,
  savePreparationProgress,
  removePreparationContribution,
  type SavedPreparationProgress,
} from '@/infrastructure/preparations/preparation-repository';
import { listPrescriptionItems } from '@/infrastructure/prescriptions/prescription-repository';
import { schedulePendingCompletionReminderFor } from '@/infrastructure/reminders/pending-completion-reminder-scheduler';
import {
  confirmGenericEquivalence,
  isGenericEquivalenceConfirmed,
  listAllGenericEquivalenceConfirmations,
} from '@/infrastructure/treatments/generic-equivalence-repository';
import { listTreatments } from '@/infrastructure/treatments/treatment-repository';
import {
  AppCard,
  AppModal,
  AppScreen,
  Banner,
  LoadingState,
  Message,
  PillButton,
  SeverityBadge,
  typography,
} from '@/ui';

/** Boîte en attente d'une confirmation explicite de correspondance générique. */
type PendingGenericMatch = Readonly<{
  box: MedicationBox;
  method: BoxVerificationMethod;
  raw: string | null;
  treatmentId: number;
  groupLabel: string;
}>;

/**
 * Vérifie une boîte avec le référentiel BDPM partagé, distinct de `pillbox.db`.
 */
export default function NewPreparationScreen() {
  const personalDatabase = useSQLiteContext();
  return <NewPreparationScreenContent personalDatabase={personalDatabase} />;
}

function NewPreparationScreenContent({
  personalDatabase,
}: {
  personalDatabase: SQLiteDatabase;
}) {
  const referenceDatabase = useMedicationReferenceDatabase();
  const scanner = useBarcodeScanner();
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const autoStartAttempted = useRef(false);
  const [snapshot, setSnapshot] = useState<PreparationSnapshot | null>(null);
  const [preparationId, setPreparationId] = useState<number | null>(null);
  const [boxes, setBoxes] = useState<MedicationBox[]>([]);
  const [treatments, setTreatments] = useState<Treatment[]>([]);
  const [prescriptionItems, setPrescriptionItems] = useState<
    PrescriptionItem[]
  >([]);
  const [weeks, setWeeks] = useState<KnownPreparation[]>([]);
  const [progress, setProgress] = useState<SavedPreparationProgress[]>([]);
  const [contributionToCorrect, setContributionToCorrect] =
    useState<SavedPreparationProgress | null>(null);
  const [pending, setPending] = useState<PendingBox | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanChoice, setScanChoice] = useState<{
    boxes: MedicationBox[];
    raw: string;
  } | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [finalized, setFinalized] = useState(false);
  usePreparationKeepAwake(preparationId !== null && !finalized);
  /**
   * CIS explicitement laissés sans couverture complète pour un traitement à
   * délivrance encadrée (ticket 30b) : transitoire, comme `pending`/`choosing`
   * ci-dessus. Non persisté — une reprise après fermeture de l'application
   * redemande la décision, sans perte de progression réelle.
   */
  const [skippedCis, setSkippedCis] = useState<ReadonlySet<string>>(new Set());
  const [pendingAfterValidation, setPendingAfterValidation] = useState<
    readonly string[]
  >([]);
  const [finalConfirmationVisible, setFinalConfirmationVisible] =
    useState(false);
  const [cancelConfirmationVisible, setCancelConfirmationVisible] =
    useState(false);
  const [error, setError] = useState<string | null>(null);
  const [genericCandidates, setGenericCandidates] = useState<
    readonly GenericGroupMember[]
  >([]);
  const [pendingGenericMatch, setPendingGenericMatch] =
    useState<PendingGenericMatch | null>(null);
  const [confirmingGenericMatch, setConfirmingGenericMatch] = useState(false);
  const upcomingWeek = useMemo(() => preparationWeeks(todayIso())[0], []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [
          saved,
          inventory,
          knownWeeks,
          allTreatments,
          allPrescriptionItems,
          equivalenceConfirmations,
        ] = await Promise.all([
          getLatestDraftPreparation(personalDatabase),
          listMedicationBoxes(personalDatabase),
          listPreparationWeeks(personalDatabase),
          listTreatments(personalDatabase),
          listPrescriptionItems(personalDatabase),
          listAllGenericEquivalenceConfirmations(personalDatabase),
        ]);
        if (!active) return;
        setBoxes(inventory);
        setWeeks(knownWeeks);
        setTreatments(allTreatments);
        setPrescriptionItems(allPrescriptionItems);
        if (saved) {
          setSnapshot(saved.snapshot);
          setPreparationId(saved.id);
          setProgress([...saved.progress]);
          return;
        }
        if (
          !autoStartAttempted.current &&
          preparationWeekState(upcomingWeek.startDate, knownWeeks) ===
            'AVAILABLE'
        ) {
          autoStartAttempted.current = true;
          const referenceDate = todayIso();
          const generated = generatePreparationSnapshot(
            allTreatments,
            inventory,
            upcomingWeek.startDate,
            referenceDate,
            equivalenceConfirmations.map((confirmation) => ({
              treatmentId: confirmation.treatmentId,
              cis: confirmation.cis,
            })),
            await listIntakeHistory(personalDatabase, {
              startDate: upcomingWeek.startDate,
              endDate: upcomingWeek.endDate,
              treatmentId: null,
            }),
          );
          const id = await createPreparation(personalDatabase, generated);
          if (!active) return;
          setSnapshot(generated);
          setPreparationId(id);
          setWeeks([
            ...knownWeeks,
            { id, startDate: generated.startDate, status: 'DRAFT' },
          ]);
        }
      } catch (reason: unknown) {
        if (active)
          setError(message(reason, 'Chargement de la préparation impossible.'));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [personalDatabase, upcomingWeek]);

  /**
   * CIS des traitements couverts par au moins une ligne d'ordonnance en mode
   * FRACTIONAL (ticket 45, anciennement `controlledDispensing` sur
   * Treatment) : seuls eux peuvent être laissés en attente de complément
   * (ticket 30b), jamais un traitement sans ce dispositif.
   */
  const fractionalTreatmentIds = useMemo(
    () =>
      new Set(
        prescriptionItems
          .filter((item) => item.dispensingMode === 'FRACTIONAL')
          .map((item) => item.treatmentId),
      ),
    [prescriptionItems],
  );
  const controlledDispensingActiveCis = useMemo(
    () =>
      new Set(
        treatments
          .filter((treatment) => fractionalTreatmentIds.has(treatment.id))
          .map((treatment) => treatment.specialtyCis),
      ),
    [treatments, fractionalTreatmentIds],
  );
  /**
   * Date théorique de renouvellement à joindre lors du passage en attente de
   * complément (ticket 30b) : la ligne FRACTIONAL la plus récemment émise
   * pour le traitement, cohérent avec `listPrescriptionItems` et la même
   * jointure côté `preparation-repository.ts`.
   */
  const theoreticalRenewalDateBySpecialtyCis = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of prescriptionItems) {
      if (
        item.dispensingMode !== 'FRACTIONAL' ||
        item.theoreticalRenewalDate === null
      )
        continue;
      const treatment = treatments.find(
        (entry) => entry.id === item.treatmentId,
      );
      if (!treatment || map.has(treatment.specialtyCis)) continue;
      map.set(treatment.specialtyCis, item.theoreticalRenewalDate);
    }
    return map;
  }, [treatments, prescriptionItems]);

  const current = useMemo<CurrentRequirement | null>(() => {
    if (!snapshot) return null;
    for (const requirement of snapshot.requirements) {
      if (skippedCis.has(requirement.specialtyCis)) continue;
      const contributions = progress.filter(
        (item) => item.specialtyCis === requirement.specialtyCis,
      );
      const remainingHalfUnits = remainingHalfUnitsFor(
        requirement.requiredHalfUnits,
        contributions,
      );
      if (remainingHalfUnits > 0) {
        return { ...requirement, remainingHalfUnits, contributions };
      }
    }
    return null;
  }, [progress, snapshot, skippedCis]);

  /**
   * Laisse le médicament courant sans couverture complète, réservé aux
   * traitements à délivrance encadrée active : la case concernée passera à
   * l'état « en attente de complément » à la validation finale (ticket 30b).
   * Transitoire (voir `skippedCis`) : jamais persisté avant la validation.
   */
  function skipCurrentMedication(): void {
    if (!current || !controlledDispensingActiveCis.has(current.specialtyCis))
      return;
    setSkippedCis((previous) => new Set([...previous, current.specialtyCis]));
  }

  const currentSpecialtyCis = current?.specialtyCis ?? null;
  useEffect(() => {
    let active = true;
    if (
      currentSpecialtyCis === null ||
      productSourceFromKey(currentSpecialtyCis) !== 'BDPM'
    ) {
      setGenericCandidates([]);
      return;
    }
    getGenericGroupMembers(referenceDatabase, currentSpecialtyCis)
      .then((members) => {
        if (active) setGenericCandidates(members);
      })
      .catch(() => {
        // Purement informatif : si le référentiel des groupes génériques est
        // indisponible, la vérification se comporte comme avant ce ticket
        // (CIS différent toujours refusé), sans bloquer la préparation.
        if (active) setGenericCandidates([]);
      });
    return () => {
      active = false;
    };
  }, [referenceDatabase, currentSpecialtyCis]);

  const genericCandidatesByCis = useMemo(
    () => new Map(genericCandidates.map((member) => [member.cis, member])),
    [genericCandidates],
  );

  /** Traitement à l'origine du besoin pour ce CIS, pour mémoriser une équivalence à son nom. */
  function treatmentIdForSpecialty(specialtyCis: string): number | null {
    return (
      snapshot?.items.find((item) => item.specialtyCis === specialtyCis)
        ?.treatmentId ?? null
    );
  }

  /**
   * Vue du stock où chaque boîte déjà retenue par cette préparation (en tout
   * ou en partie) voit sa quantité restante réduite d'autant : le stock en
   * base n'est décrémenté qu'à la validation finale, mais une même boîte ne
   * doit jamais paraître disponible deux fois au sein d'une même préparation.
   */
  const effectiveBoxes = useMemo(
    () => effectiveUsableBoxes(boxes, progress),
    [boxes, progress],
  );

  const completedRequirementsCount = useMemo(() => {
    if (!snapshot) return 0;
    return snapshot.requirements.filter(
      (requirement) =>
        skippedCis.has(requirement.specialtyCis) ||
        remainingHalfUnitsFor(
          requirement.requiredHalfUnits,
          progress.filter(
            (item) => item.specialtyCis === requirement.specialtyCis,
          ),
        ) === 0,
    ).length;
  }, [progress, snapshot, skippedCis]);

  const selectedWeekState = preparationWeekState(upcomingWeek.startDate, weeks);

  async function generate(): Promise<void> {
    if (loading || preparationId !== null) return;
    if (selectedWeekState !== 'AVAILABLE') return;
    setLoading(true);
    setError(null);
    try {
      const referenceDate = todayIso();
      const currentTreatments = await listTreatments(personalDatabase);
      const equivalenceConfirmations =
        await listAllGenericEquivalenceConfirmations(personalDatabase);
      const generated = generatePreparationSnapshot(
        currentTreatments,
        boxes,
        upcomingWeek.startDate,
        referenceDate,
        equivalenceConfirmations.map((confirmation) => ({
          treatmentId: confirmation.treatmentId,
          cis: confirmation.cis,
        })),
        await listIntakeHistory(personalDatabase, {
          startDate: upcomingWeek.startDate,
          endDate: upcomingWeek.endDate,
          treatmentId: null,
        }),
      );
      const id = await createPreparation(personalDatabase, generated);
      setTreatments(currentTreatments);
      setSnapshot(generated);
      setPreparationId(id);
    } catch (reason: unknown) {
      setError(message(reason, 'Génération impossible.'));
    } finally {
      setLoading(false);
    }
    // Après une création comme après un refus de doublon, l'écran doit refléter
    // l'état réel de la base locale.
    try {
      setWeeks(await listPreparationWeeks(personalDatabase));
    } catch {
      // Les semaines déjà chargées restent affichées.
    }
  }

  function requestCancel(): void {
    if (preparationId === null || saving) return;
    if (progress.length > 0 || pending !== null) {
      setCancelConfirmationVisible(true);
      return;
    }
    void cancelCurrentPreparation();
  }

  async function cancelCurrentPreparation(): Promise<void> {
    if (preparationId === null || saving) return;
    setSaving(true);
    setError(null);
    try {
      await cancelPreparation(personalDatabase, preparationId);
      setPreparationId(null);
      setSnapshot(null);
      setCancelConfirmationVisible(false);
      router.replace('/');
    } catch (reason: unknown) {
      setError(message(reason, 'Annulation impossible.'));
    } finally {
      setSaving(false);
    }
  }

  function beginScan(): void {
    setScanChoice(null);
    setError(null);
    setPending(null);
    setChoosing(false);
    scanner.unlock();
    setScanning(true);
  }

  function beginChoice(): void {
    setScanChoice(null);
    setError(null);
    setPending(null);
    setChoosing(true);
  }

  /**
   * Applique les mêmes contrôles de médicament, de lot et de péremption quelle
   * que soit la manière dont la boîte a été désignée. Un CIS différent de
   * celui attendu n'est jamais accepté silencieusement : s'il appartient au
   * même groupe générique officiel (BDPM), une confirmation explicite est
   * exigée la première fois, puis mémorisée pour ce couple (traitement, CIS).
   */
  async function verifyBox(
    box: MedicationBox,
    method: BoxVerificationMethod,
    raw: string | null,
  ): Promise<void> {
    if (current === null) return;
    if (box.specialtyCis === current.specialtyCis) {
      runVerification(box, method, raw, null);
      return;
    }
    if (productSourceFromKey(current.specialtyCis) !== 'BDPM') {
      rejectBox(
        `Produit différent détecté : ${box.specialtyName}. Boîte refusée.`,
        method,
      );
      return;
    }
    const candidate = genericCandidatesByCis.get(box.specialtyCis);
    if (candidate === undefined) {
      rejectBox(
        `Produit différent détecté : ${box.specialtyName}. Boîte refusée.`,
        method,
      );
      return;
    }
    const treatmentId = treatmentIdForSpecialty(current.specialtyCis);
    if (treatmentId === null) {
      // Ne devrait jamais arriver : chaque besoin provient d'au moins une
      // ligne de préparation_items rattachée à un traitement.
      rejectBox(
        `Produit différent détecté : ${box.specialtyName}. Boîte refusée.`,
        method,
      );
      return;
    }
    try {
      const alreadyConfirmed = await isGenericEquivalenceConfirmed(
        personalDatabase,
        treatmentId,
        box.specialtyCis,
      );
      if (alreadyConfirmed) {
        runVerification(box, method, raw, box.specialtyCis);
        return;
      }
      setScanning(false);
      setChoosing(false);
      setPendingGenericMatch({
        box,
        method,
        raw,
        treatmentId,
        groupLabel: candidate.groupLabel,
      });
    } catch (reason: unknown) {
      setError(
        message(reason, 'Vérification de la correspondance impossible.'),
      );
    }
  }

  function runVerification(
    box: MedicationBox,
    method: BoxVerificationMethod,
    raw: string | null,
    matchedCis: string | null,
  ): void {
    if (current === null) return;
    const verification = verifyPreparationBox(
      current.specialtyCis,
      current.remainingHalfUnits,
      box,
      effectiveBoxes,
      todayIso(),
      matchedCis,
    );
    if (verification.status === 'EXPIRED') {
      rejectBox(
        `Boîte périmée depuis le ${formatLongFrenchCivilDate(verification.box.expirationDate)} : utilisation bloquée.`,
        method,
      );
    } else if (verification.status === 'WRONG_MEDICATION') {
      rejectBox(
        `Produit différent détecté : ${verification.box.specialtyName}. Boîte refusée.`,
        method,
      );
    } else if (verification.status === 'INSUFFICIENT') {
      rejectBox(
        'Cette boîte ne contient plus aucune quantité utilisable pour ce traitement. Choisissez une autre boîte.',
        method,
      );
    } else {
      setScanning(false);
      setChoosing(false);
      setPending({
        method,
        raw,
        verification,
        matchedCis,
        matchedSpecialtyName: matchedCis !== null ? box.specialtyName : null,
      });
    }
  }

  async function confirmGenericMatch(): Promise<void> {
    if (!pendingGenericMatch) return;
    setConfirmingGenericMatch(true);
    setError(null);
    try {
      await confirmGenericEquivalence(personalDatabase, {
        treatmentId: pendingGenericMatch.treatmentId,
        cis: pendingGenericMatch.box.specialtyCis,
        specialtyName: pendingGenericMatch.box.specialtyName,
        groupLabel: pendingGenericMatch.groupLabel,
      });
      const { box, method, raw } = pendingGenericMatch;
      setPendingGenericMatch(null);
      runVerification(box, method, raw, box.specialtyCis);
    } catch (reason: unknown) {
      setError(message(reason, 'Confirmation impossible.'));
    } finally {
      setConfirmingGenericMatch(false);
    }
  }

  function cancelGenericMatch(): void {
    if (!pendingGenericMatch) return;
    setPendingGenericMatch(null);
    rejectBox(
      `Produit différent détecté : ${pendingGenericMatch.box.specialtyName}. Boîte refusée.`,
      pendingGenericMatch.method,
    );
  }

  function handleScan(result: BarcodeScanningResult): void {
    if (current === null) return;
    if (!scanner.lockOnce()) return;
    const parsed = parseGs1DataMatrix(result.data);
    const cip13 = parsed.fields.gtin
      ? normalizeScannedGtinToCip13(parsed.fields.gtin)
      : null;
    const expirationDate = parsed.fields.expiration
      ? parseGs1Expiration(parsed.fields.expiration)
      : null;
    if (
      !cip13 ||
      !parsed.fields.lot ||
      !expirationDate ||
      parsed.errors.length > 0
    ) {
      rejectBox(
        'Scan incomplet ou invalide : produit, lot et péremption sont requis.',
        'SCAN',
      );
      return;
    }
    const candidates = effectiveBoxes.filter(
      (box) =>
        box.presentationCip13 === cip13 &&
        box.lot === parsed.fields.lot &&
        box.expirationDate === expirationDate &&
        box.remainingQuantity > 0,
    );
    if (candidates.length > 1) {
      setScanning(false);
      setChoosing(true);
      setScanChoice({ boxes: candidates, raw: result.data });
      return;
    }
    const match = matchScannedBox(
      {
        presentationCip13: cip13,
        lot: parsed.fields.lot,
        expirationDate,
      },
      effectiveBoxes,
    );
    if (match.status !== 'MATCHED') {
      rejectBox(
        'Cette boîte ne correspond exactement à aucune boîte du stock local.',
        'SCAN',
      );
      return;
    }
    void verifyBox(match.box, 'SCAN', result.data);
  }

  /**
   * Une boîte refusée depuis la liste du stock y reste affichée : passer à
   * une seconde boîte se fait alors en un seul geste, sans devoir rouvrir la
   * liste. Un scan refusé referme la caméra, qui doit être relancée.
   */
  function rejectBox(reason: string, method: BoxVerificationMethod): void {
    setScanning(false);
    setChoosing(method === 'MANUAL');
    setError(reason);
  }

  async function validateMedication(
    acknowledgeNonFefo: boolean,
    quantityHalfUnits: number,
  ): Promise<void> {
    if (!pending || !current || preparationId === null || saving) return;
    const { verification } = pending;
    if (
      !Number.isSafeInteger(quantityHalfUnits) ||
      quantityHalfUnits <= 0 ||
      quantityHalfUnits > verification.quantityHalfUnits
    )
      return;
    if (
      verification.status === 'VALID' &&
      !verification.isFefo &&
      !acknowledgeNonFefo
    )
      return;
    setSaving(true);
    setError(null);
    try {
      const entry: SavedPreparationProgress = {
        specialtyCis: current.specialtyCis,
        boxId: verification.box.id,
        quantityHalfUnits:
          quantityHalfUnits +
          (progress.find(
            (item) =>
              item.specialtyCis === current.specialtyCis &&
              item.boxId === verification.box.id,
          )?.quantityHalfUnits ?? 0),
        verification: pending.method,
        scanRaw: pending.raw,
        nonFefoAcknowledged:
          verification.status === 'VALID' ? acknowledgeNonFefo : false,
        matchedCis: pending.matchedCis,
        matchedSpecialtyName: pending.matchedSpecialtyName,
      };
      await savePreparationProgress(personalDatabase, preparationId, entry);
      setProgress((previous) => {
        const exists = previous.some(
          (item) =>
            item.specialtyCis === entry.specialtyCis &&
            item.boxId === entry.boxId,
        );
        return exists
          ? previous.map((item) =>
              item.specialtyCis === entry.specialtyCis &&
              item.boxId === entry.boxId
                ? entry
                : item,
            )
          : [...previous, entry];
      });
      setPending(null);
      requestAnimationFrame(() =>
        scrollRef.current?.scrollTo({ y: 0, animated: true }),
      );
      // Une contribution partielle laisse le médicament ouvert : les boutons
      // scanner/choisir réapparaissent pour couvrir le reste, sans imposer la
      // liste manuelle alors qu'un second scan suffit le plus souvent.
    } catch (reason: unknown) {
      setError(message(reason, 'Sauvegarde de la progression impossible.'));
    } finally {
      setSaving(false);
    }
  }

  async function correctContribution(): Promise<void> {
    if (!contributionToCorrect || preparationId === null || saving) return;
    setSaving(true);
    setError(null);
    try {
      const entry = contributionToCorrect;
      await removePreparationContribution(
        personalDatabase,
        preparationId,
        entry.specialtyCis,
        entry.boxId,
      );
      setProgress((previous) =>
        previous.filter(
          (item) =>
            item.specialtyCis !== entry.specialtyCis ||
            item.boxId !== entry.boxId,
        ),
      );
      setSkippedCis((previous) => {
        const next = new Set(previous);
        next.delete(entry.specialtyCis);
        return next;
      });
      setPending(null);
      setChoosing(false);
      setFinalConfirmationVisible(false);
      setContributionToCorrect(null);
    } catch (reason: unknown) {
      setError(message(reason, 'Correction impossible.'));
    } finally {
      setSaving(false);
    }
  }

  async function validateFinalPreparation(): Promise<void> {
    if (preparationId === null || saving || finalized) return;
    setSaving(true);
    setError(null);
    try {
      const referenceDate = todayIso();
      const pendingSpecialtyCis = await completePreparation(
        personalDatabase,
        preparationId,
        referenceDate,
      );
      setPendingAfterValidation(pendingSpecialtyCis);
      setFinalized(true);
      setFinalConfirmationVisible(false);
      // Un rappel dédié par médicament laissé en attente (ticket 30b),
      // distinct du rappel hebdomadaire de préparation et des rappels
      // quotidiens de prise : jamais fondu avec eux.
      for (const specialtyCis of pendingSpecialtyCis) {
        await schedulePendingCompletionReminderFor(
          personalDatabase,
          preparationId,
          specialtyCis,
          theoreticalRenewalDateBySpecialtyCis.get(specialtyCis) ?? null,
          referenceDate,
        );
      }
      setBoxes(await listMedicationBoxes(personalDatabase));
    } catch (reason: unknown) {
      setError(message(reason, 'Validation finale impossible.'));
    } finally {
      setSaving(false);
    }
  }

  if (loading)
    return (
      <Centered text="Chargement de la préparation…">
        <LoadingState label="Chargement de la préparation…" />
      </Centered>
    );
  if (scanning) {
    if (scanner.permission === null)
      return <Centered text="Vérification de la caméra…" />;
    if (!scanner.permission.granted)
      return (
        <Centered text="La caméra est nécessaire pour vérifier la boîte.">
          <PillButton
            label="Autoriser la caméra"
            onPress={() => void scanner.requestPermission()}
          />
          <PillButton
            label="Annuler"
            onPress={() => setScanning(false)}
            tone="outline"
          />
        </Centered>
      );
    return (
      <View style={styles.cameraContainer}>
        <Stack.Screen options={{ headerShown: false }} />
        <View style={{ height: insets.top }} />
        <ScanHeader
          action={
            <WithoutScanLink
              accessibilityLabel="Choisir la boîte dans le stock"
              onPress={() => {
                setScanning(false);
                beginChoice();
              }}
            />
          }
          onBack={() => setScanning(false)}
          title="Vérifier la boîte"
        />
        <CameraView
          barcodeScannerSettings={{ barcodeTypes: ['datamatrix'] }}
          onBarcodeScanned={handleScan}
          style={styles.camera}
        >
          <Viewfinder
            caption={`Scannez la boîte réellement utilisée${
              snapshot
                ? ` · semaine ${formatFrenchCivilPeriod(snapshot.startDate, snapshot.endDate)}`
                : ''
            }`}
          />
        </CameraView>
      </View>
    );
  }

  const grid = snapshot
    ? buildWeeklyGrid({
        startDate: snapshot.startDate,
        items: snapshot.items,
        preparedContributions: progress,
        currentCis: current?.specialtyCis ?? null,
      })
    : null;
  const medicationIndex =
    snapshot === null || current === null
      ? 0
      : snapshot.requirements.findIndex(
          (requirement) => requirement.specialtyCis === current.specialtyCis,
        ) + 1;

  return (
    <AppScreen
      scrollRef={scrollRef}
      footer={
        current && !pending && !choosing ? (
          <View style={styles.footerActions}>
            {productSourceFromKey(current.specialtyCis) === 'BDPM' ? (
              <PillButton
                height={54}
                label="Scanner la boîte utilisée"
                onPress={beginScan}
                tone="accent"
              />
            ) : null}
            <PillButton
              height={46}
              label="Choisir la boîte dans le stock"
              onPress={beginChoice}
              tone="outline"
            />
            {controlledDispensingActiveCis.has(current.specialtyCis) ? (
              <PillButton
                accessibilityHint="Passe au médicament suivant sans couverture complète ; réservé aux traitements à délivrance encadrée"
                height={44}
                label="Aucun stock disponible : laisser en attente de complément"
                onPress={skipCurrentMedication}
                tone="outline"
              />
            ) : null}
            <Text style={styles.stockNotice}>
              Le stock ne sera décrémenté qu’à la validation finale.
            </Text>
          </View>
        ) : undefined
      }
      header={
        snapshot && grid ? (
          <View style={styles.darkHeader}>
            <Text accessibilityRole="header" style={styles.darkTitle}>
              Pilulier ·{' '}
              {formatFrenchCivilPeriod(snapshot.startDate, snapshot.endDate)}
            </Text>
            <Text style={styles.darkProgress}>
              {grid.preparedCases} sur {grid.totalCases} prises déposées ·{' '}
              {completedRequirementsCount}/{snapshot.requirements.length}{' '}
              {snapshot.requirements.some(
                (item) => productSourceFromKey(item.specialtyCis) !== 'BDPM',
              )
                ? 'produits'
                : 'médicaments'}
            </Text>
            <PreparationGrid
              grid={grid}
              currentMedication={
                current
                  ? {
                      name: current.specialtyName,
                      items: snapshot.items.filter(
                        (item) => item.specialtyCis === current.specialtyCis,
                      ),
                      contributions: current.contributions,
                    }
                  : undefined
              }
            />
          </View>
        ) : undefined
      }
    >
      <Stack.Screen options={{ headerShown: false }} />
      {snapshot === null ? (
        <Text style={styles.intro}>
          Préparation sur 7 jours. La progression est sauvegardée après chaque
          médicament. Aucun stock n’est encore décrémenté.
        </Text>
      ) : null}
      {current && snapshot ? (
        <Text style={styles.eyebrow}>
          {productSourceFromKey(current.specialtyCis) === 'BDPM'
            ? 'Médicament '
            : 'Produit '}
          {medicationIndex} sur {snapshot.requirements.length}
        </Text>
      ) : null}
      {preparationId === null ? (
        <WeekChoice
          week={upcomingWeek}
          selectedState={selectedWeekState}
          onStart={() => void generate()}
        />
      ) : null}
      {error ? (
        <Message tone="error" title="Action impossible">
          {error}
        </Message>
      ) : null}
      {snapshot && progress.length > 0 && current ? (
        <SeverityBadge label="Préparation reprise" level="ok" />
      ) : null}
      {snapshot?.hasShortages ? (
        <Banner
          level="warning"
          title="Stock total insuffisant signalé lors de la génération"
        >
          La validation reste bloquée si la boîte scannée ne couvre pas le
          besoin, sauf pour un traitement à délivrance encadrée (stupéfiants et
          assimilés) explicitement laissé en attente de complément.
        </Banner>
      ) : null}
      {snapshot && snapshot.requirements.length === 0 ? (
        <Text>Aucune prise prévue pour cette période.</Text>
      ) : null}
      {snapshot && snapshot.startDate === todayIso() ? (
        <Banner level="warning" title="Le pilulier inclut aujourd’hui">
          Les prises déjà marquées prises ou ignorées avant la génération sont
          exclues. Les créneaux passés mais non renseignés restent prévus :
          aucune prise n’est déduite de l’heure. Vérifiez les dates des cases.
        </Banner>
      ) : null}
      {current ? (
        <MedicationStep
          snapshot={snapshot!}
          current={current}
          boxes={boxes}
          theoreticalRenewalDate={
            theoreticalRenewalDateBySpecialtyCis.get(current.specialtyCis) ??
            null
          }
          pendingComplementEnabled={controlledDispensingActiveCis.has(
            current.specialtyCis,
          )}
        />
      ) : null}
      {choosing && current && !pending ? (
        <StockBoxChoice
          boxes={listBoxesForMedication(
            current.specialtyCis,
            current.remainingHalfUnits,
            scanChoice?.boxes ?? effectiveBoxes,
            todayIso(),
            productSourceFromKey(current.specialtyCis) === 'BDPM'
              ? [...genericCandidatesByCis.keys()]
              : [],
          )}
          expectedSpecialtyCis={current.specialtyCis}
          requiredHalfUnits={current.remainingHalfUnits}
          scannedIdentity={scanChoice !== null}
          onCancel={() => {
            setChoosing(false);
            setScanChoice(null);
          }}
          onSelect={(box) =>
            void verifyBox(
              box,
              scanChoice ? 'SCAN' : 'MANUAL',
              scanChoice?.raw ?? null,
            )
          }
        />
      ) : null}
      {current && snapshot && current.contributions.length > 0 && !pending ? (
        <UsageSummary
          snapshot={{ ...snapshot, requirements: [current] }}
          progress={progress}
          boxes={boxes}
          saving={saving}
          onRemove={setContributionToCorrect}
        />
      ) : null}
      {pending && current ? (
        <BoxConfirmation
          key={`${current.specialtyCis}:${pending.verification.box.id}`}
          pending={pending}
          saving={saving}
          onRestart={pending.method === 'SCAN' ? beginScan : beginChoice}
          onValidate={validateMedication}
        />
      ) : null}
      {pendingGenericMatch && current ? (
        <GenericMatchConfirmation
          visible
          expectedSpecialtyName={current.specialtyName}
          scannedSpecialtyName={pendingGenericMatch.box.specialtyName}
          groupLabel={pendingGenericMatch.groupLabel}
          busy={confirmingGenericMatch}
          onCancel={cancelGenericMatch}
          onConfirm={() => void confirmGenericMatch()}
        />
      ) : null}
      {snapshot && current === null && !finalized ? (
        <>
          <View style={styles.finalPanel}>
            <View accessibilityElementsHidden style={styles.finalMark}>
              <Text style={styles.finalMarkText}>✓</Text>
            </View>
            <Text accessibilityRole="header" style={styles.finalTitle}>
              {grid
                ? `${grid.totalCases} prises déposées`
                : 'Toutes les prises sont déposées'}
            </Text>
            <Text style={styles.finalBody}>
              {snapshot.requirements.length} médicament
              {snapshot.requirements.length > 1 ? 's' : ''} vérifié
              {snapshot.requirements.length > 1 ? 's' : ''},{' '}
              {new Set(progress.map((item) => item.boxId)).size} lot
              {new Set(progress.map((item) => item.boxId)).size > 1
                ? 's'
                : ''}{' '}
              utilisé
              {new Set(progress.map((item) => item.boxId)).size > 1 ? 's' : ''}.
              Rien n’est encore décompté du stock.
            </Text>
          </View>
          <AppCard>
            <Text style={typography.cardTitle}>
              Contrôle final jour par jour
            </Text>
            <Text style={typography.detail}>
              Vérifiez le contenu attendu de chaque case avant de décrémenter le
              stock.
            </Text>
            <DailyFinalCheck snapshot={snapshot} />
            <Text style={typography.cardTitle}>
              Lots retenus pour cette semaine
            </Text>
            <UsageSummary
              boxes={boxes}
              progress={progress}
              snapshot={snapshot}
              saving={saving}
              onRemove={setContributionToCorrect}
            />
            <Banner level="warning">
              Cette validation décrémentera le stock une seule fois. Contrôlez
              chaque case avant de continuer.
            </Banner>
            <PillButton
              disabled={saving}
              label="Valider la préparation"
              onPress={() => setFinalConfirmationVisible(true)}
            />
          </AppCard>
        </>
      ) : null}
      {finalized ? (
        <>
          <Banner level="ok" title="Préparation validée">
            Le stock et les lots utilisés ont été enregistrés dans l’historique.
          </Banner>
          {pendingAfterValidation.length > 0 ? (
            <Banner level="warning" title="Cases en attente de complément">
              {pendingAfterValidation.length} médicament
              {pendingAfterValidation.length > 1 ? 's' : ''} à délivrance
              encadrée n’ont pas pu être entièrement couvert
              {pendingAfterValidation.length > 1 ? 's' : ''}. Complétez-les dès
              que du stock est disponible, depuis l’historique. Un rappel dédié
              vous préviendra.
            </Banner>
          ) : null}
          <PillButton
            height={46}
            label="Voir l’historique"
            onPress={() => router.push('/preparations/history')}
            tone="outline"
          />
          <PillButton
            height={46}
            label="Retour à l’accueil"
            onPress={() => router.replace('/')}
            tone="outline"
          />
        </>
      ) : null}
      {preparationId !== null && !finalized ? (
        <View style={styles.cancelArea}>
          <PillButton
            accessibilityHint="Abandonne la préparation en cours sans modifier le stock"
            disabled={saving}
            height={44}
            label="Annuler la préparation"
            onPress={requestCancel}
            tone="destructive"
          />
          <Text style={typography.micro}>
            L’annulation n’enregistre rien : aucun stock n’est modifié et aucune
            préparation n’apparaît dans l’historique.
          </Text>
        </View>
      ) : null}
      <AppModal
        visible={contributionToCorrect !== null}
        title="Corriger ce prélèvement ?"
        primaryLabel="Retirer l’affectation et la ressaisir"
        busy={saving}
        onCancel={() => setContributionToCorrect(null)}
        onPrimary={() => void correctContribution()}
      >
        <Text style={styles.intro}>
          Seule l’affectation de cette boîte sera retirée. Les autres boîtes
          restent enregistrées. Indiquez ensuite la quantité réellement prélevée
          ; ne remplissez pas les cases une seconde fois. Le stock n’a pas
          encore été décrémenté.
        </Text>
      </AppModal>
      <AppModal
        visible={cancelConfirmationVisible}
        title="Annuler cette préparation ?"
        primaryLabel="Annuler la préparation"
        destructive
        busy={saving}
        onCancel={() => setCancelConfirmationVisible(false)}
        onPrimary={() => void cancelCurrentPreparation()}
      >
        <Text style={styles.intro}>
          {(() => {
            const touched = new Set(progress.map((item) => item.specialtyCis))
              .size;
            if (touched === 0)
              return 'La boîte désignée mais pas encore validée sera oubliée.';
            return touched > 1
              ? `Les ${touched} médicaments déjà touchés seront oubliés.`
              : 'Le médicament déjà touché sera oublié.';
          })()}{' '}
          Aucun stock n’est décrémenté et rien n’est ajouté à l’historique.
        </Text>
      </AppModal>
      <AppModal
        visible={finalConfirmationVisible}
        title="Valider la préparation ?"
        primaryLabel="Valider et décrémenter le stock"
        busy={saving}
        onCancel={() => setFinalConfirmationVisible(false)}
        onPrimary={() => void validateFinalPreparation()}
      >
        <Text style={styles.intro}>
          Cette action enregistre définitivement les lots utilisés et décrémente
          leur stock. Elle ne peut être effectuée qu’une fois.
        </Text>
      </AppModal>
    </AppScreen>
  );
}

function message(reason: unknown, fallback: string): string {
  return reason instanceof Error ? reason.message : fallback;
}
