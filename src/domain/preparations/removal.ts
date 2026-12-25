import type { IntakeSlot } from '../treatments/treatment';

export type RemovalCase = {
  id: number;
  treatmentId: number;
  date: string;
  slot: IntakeSlot;
  halfUnits: number;
  active: number;
  origins?: Record<number, number>;
  status: 'UNSET' | 'SKIPPED';
};
export type OriginBox = {
  id: number;
  lot: string | null;
  name: string;
  expiry: string;
  availableHalfUnits: number;
  traceable: number;
};
export type RemovalPlan = {
  preparationId: number;
  cis: string;
  cases: RemovalCase[];
  boxes: OriginBox[];
};
export type RemovalChoice = {
  ids: number[];
  returns: Record<number, number>;
  continuation: 'continue' | 'archive' | null;
  confirmedStorage: boolean;
};

export function checkRemoval(plan: RemovalPlan, choice: RemovalChoice) {
  const selected = plan.cases.filter((item) => choice.ids.includes(item.id));
  if (
    !selected.length ||
    selected.length !== choice.ids.length ||
    new Set(selected.map((item) => item.treatmentId)).size !== 1
  )
    throw new Error(
      'Sélectionnez les cases encore remplies d’un seul traitement.',
    );
  if (
    selected[0].active &&
    choice.continuation !== 'continue' &&
    choice.continuation !== 'archive'
  )
    throw new Error('Précisez si le traitement continue.');
  if (!selected[0].active && choice.continuation === 'archive')
    throw new Error('Traitement déjà arrêté.');
  const total = selected.reduce((sum, item) => sum + item.halfUnits, 0);
  let returned = 0;
  for (const [key, amount] of Object.entries(choice.returns)) {
    const box = plan.boxes.find((item) => String(item.id) === key);
    if (
      !box ||
      !Number.isSafeInteger(amount) ||
      amount < 0 ||
      amount > returnLimit(selected, box) ||
      (amount > 0 && !box.traceable)
    )
      throw new Error('Quantité ou boîte de retour invalide.');
    returned += amount;
  }
  if (returned > total)
    throw new Error('Le retour dépasse les unités retirées.');
  if (returned && !choice.confirmedStorage)
    throw new Error('Confirmez l’origine et les conditions de conservation.');
  return { selected, total, returned, discarded: total - returned };
}

export function returnLimit(selected: RemovalCase[], box: OriginBox) {
  if (selected.some((item) => !item.origins)) return 0;
  return Math.min(
    box.availableHalfUnits,
    selected.reduce((sum, item) => sum + (item.origins?.[box.id] ?? 0), 0),
  );
}
