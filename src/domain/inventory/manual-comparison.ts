import { parseGs1DataMatrix } from '../datamatrix/parse-gs1';
import { normalizeScannedGtinToCip13 } from '../medications/normalize-scanned-identifier';
import { assertIsoDate, parseGs1Expiration } from './inventory';

export type ManualIdentity = { cip13: string; lot: string; expiration: string };

export function validManualDate(value: string) {
  try {
    assertIsoDate(value);
    return true;
  } catch {
    return false;
  }
}

// Le CIP13 saisi provient de la présentation choisie dans la BDPM locale.
// Le résultat ne conserve ni le scan brut ni le numéro de série.
export function compareManualScan(input: ManualIdentity, raw: string) {
  const { fields, errors, isGs1 } = parseGs1DataMatrix(raw);
  const cip13 = normalizeScannedGtinToCip13(fields.gtin ?? '');
  const expiration = parseGs1Expiration(fields.expiration ?? '');
  const lot = fields.lot;
  if (!isGs1 || errors.length || !cip13 || !expiration || !lot?.trim())
    return { kind: 'unreadable' } as const;
  const differences: Partial<ManualIdentity> = {};
  if (input.cip13 !== cip13) differences.cip13 = cip13;
  if (input.lot.trim() !== lot) differences.lot = lot;
  if (input.expiration !== expiration) differences.expiration = expiration;
  return Object.keys(differences).length
    ? ({ kind: 'different', differences } as const)
    : ({ kind: 'same' } as const);
}
