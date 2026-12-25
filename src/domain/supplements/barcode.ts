import { hasValidGtinCheckDigit } from '../medications/normalize-scanned-identifier';
import type { Treatment } from '../treatments/treatment';

export const supplementFormats = { ean8: 8, upc_a: 12, ean13: 13, itf14: 14 };

export function validSupplementCode(code: unknown): code is string {
  return (
    typeof code === 'string' &&
    /^(?:\d{8}|\d{12,14})$/.test(code) &&
    !/^0+$/.test(code) &&
    hasValidGtinCheckDigit(code)
  );
}

export function readSupplementCode(type: string, data: string) {
  return Object.entries(supplementFormats).some(
    ([format, length]) => format === type && data.length === length,
  ) && validSupplementCode(data)
    ? data
    : null;
}

export function matchesSupplementCode(
  treatment: Pick<Treatment, 'productType' | 'barcode'>,
  code: string,
) {
  return (
    treatment.productType === 'SUPPLEMENT' &&
    validSupplementCode(code) &&
    validSupplementCode(treatment.barcode) &&
    treatment.barcode.padStart(14, '0') === code.padStart(14, '0')
  );
}
