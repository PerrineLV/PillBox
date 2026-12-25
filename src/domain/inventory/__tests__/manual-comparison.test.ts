import { compareManualScan } from '../manual-comparison';
const input = { cip13: '3400930227886', lot: '00Ab', expiration: '2027-12-31' };
const raw = '0103400930227886172712311000Ab';
it('compare trois champs interprétables sans conserver le scan', () => {
  expect(compareManualScan(input, raw)).toEqual({ kind: 'same' });
  expect(compareManualScan(input, raw.replace('271231', '271200'))).toEqual({
    kind: 'same',
  });
  expect(
    compareManualScan(
      {
        ...input,
        cip13: '3400930219393',
        lot: '00AB',
        expiration: '2028-01-01',
      },
      raw,
    ),
  ).toEqual({ kind: 'different', differences: input });
});
it.each([
  '',
  raw.replace('271231', '270231'),
  raw.replace('7886', '7887'),
  raw.slice(0, -6),
  raw.slice(16),
  raw + '\u001d17271231',
  raw + '\u001dZZ',
])('refuse une concordance incomplète ou ambiguë (%s)', (data) => {
  expect(compareManualScan(input, data)).toEqual({ kind: 'unreadable' });
});
