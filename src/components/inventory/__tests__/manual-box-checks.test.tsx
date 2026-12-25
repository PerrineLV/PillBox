import { CameraView } from 'expo-camera';
import type { SQLiteDatabase } from 'expo-sqlite';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { PillButton, Toggle } from '@/ui';
import { ManualBoxChecks } from '../manual-box-checks';

let mockGranted = true;
jest.mock('expo-camera', () => ({
  CameraView: () => null,
  useCameraPermissions: () => [
    { granted: mockGranted, canAskAgain: false },
    jest.fn(),
  ],
}));
jest.mock('expo-router', () => ({ usePathname: () => '/inventory/new' }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, right: 0, left: 0 }),
}));
const query = jest.fn();
const props = {
  database: { getAllAsync: query } as unknown as SQLiteDatabase,
  lot: 'AB',
  cip13: '3400930227886',
  expiration: '2027-12-31',
  disabled: false,
  onSave: jest.fn(),
};
let screen: ReactTestRenderer;
function button(label: string) {
  return screen.root
    .findAllByType(PillButton)
    .find((b) => b.props.label === label)!.props;
}
function save() {
  return button('Ajouter au stock');
}
function content() {
  return JSON.stringify(screen.toJSON());
}
async function mount() {
  await act(async () => {
    screen = create(<ManualBoxChecks {...props} />);
  });
}
beforeEach(() => {
  mockGranted = true;
  query.mockResolvedValue([]);
});
afterEach(() =>
  act(() => {
    screen.unmount();
  }),
);
it('signale toutes les dates du lot et attend une relecture même si une date concorde', async () => {
  query.mockResolvedValue([
    { expiration_date: props.expiration },
    { expiration_date: '2028-01-02' },
  ]);
  await mount();
  expect(content()).toContain('02/01/2028');
  expect(save().disabled).toBe(true);
  act(() => screen.root.findByType(Toggle).props.onChange(true));
  expect(save().disabled).toBe(false);
});
it('compare hors ligne et oublie le résultat dès une modification', async () => {
  await mount();
  act(() => button('Comparer au DataMatrix').onPress());
  act(() =>
    screen.root.findByType(CameraView).props.onBarcodeScanned({
      type: 'datamatrix',
      data: '01034009302278861727123110AB',
    }),
  );
  expect(content()).toContain('Concorde avec le DataMatrix');
  await act(async () => screen.update(<ManualBoxChecks {...props} lot="AC" />));
  expect(content()).not.toContain('Concorde avec le DataMatrix');
  expect(save().disabled).toBe(false);
});
it('laisse saisir un lot inconnu sans caméra et signale une boîte périmée', async () => {
  mockGranted = false;
  await mount();
  act(() => button('Comparer au DataMatrix').onPress());
  expect(content()).toContain('Accès caméra refusé');
  act(() => button('Revenir à la saisie').onPress());
  expect(save().disabled).toBe(false);
  await act(async () =>
    screen.update(<ManualBoxChecks {...props} expiration="2001-01-01" />),
  );
  expect(content()).toContain('Boîte périmée');
  await act(async () =>
    screen.update(<ManualBoxChecks {...props} expiration="2027-02-31" />),
  );
  expect(save().disabled).toBe(true);
});
it('conserve les écarts après annulation du second scan et impose une relecture', async () => {
  await mount();
  act(() => button('Comparer au DataMatrix').onPress());
  act(() =>
    screen.root.findByType(CameraView).props.onBarcodeScanned({
      type: 'datamatrix',
      data: '01034009302193931728010110AC',
    }),
  );
  expect(content()).toContain(
    'CIP13 · saisie 3400930227886 · scan 3400930219393',
  );
  expect(content()).toContain('Lot · saisie AB · scan AC');
  expect(content()).toContain(
    'Péremption · saisie 31/12/2027 · scan 01/01/2028',
  );
  act(() => button('Comparer au DataMatrix').onPress());
  act(() => button('Revenir à la saisie').onPress());
  expect(save().disabled).toBe(true);
  expect(props.onSave).not.toHaveBeenCalled();
});
