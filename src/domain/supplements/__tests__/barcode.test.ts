import { matchesSupplementCode, readSupplementCode } from '../barcode';

it.each([
  ['ean8', '96385074'],
  ['ean13', '3017620422003'],
  ['upc_a', '036000291452'],
  ['itf14', '03017620422003'],
])('conserve le code %s', (type, data) => {
  expect(readSupplementCode(type, data)).toBe(data);
});
it.each([
  ['ean8', '96385075'],
  ['ean8', '00000000'],
  ['ean13', '96385074'],
  ['ean8', '96385O74'],
  ['datamatrix', '3017620422003'],
])('ignore %s %s', (type, data) => {
  expect(readSupplementCode(type, data)).toBeNull();
});
it('compare uniquement les GTIN valides de compléments en conservant l’indicateur de conditionnement', () => {
  const barcode = '3017620422003';
  expect(
    matchesSupplementCode(
      { barcode, productType: 'SUPPLEMENT' },
      '03017620422003',
    ),
  ).toBe(true);
  expect(
    matchesSupplementCode(
      { barcode, productType: 'SUPPLEMENT' },
      '13017620422000',
    ),
  ).toBe(false);
  expect(
    matchesSupplementCode({ barcode, productType: 'MEDICATION' }, barcode),
  ).toBe(false);
  expect(
    matchesSupplementCode(
      { barcode: null, productType: 'SUPPLEMENT' },
      barcode,
    ),
  ).toBe(false);
});
