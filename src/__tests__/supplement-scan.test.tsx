import { CameraView } from 'expo-camera';
import { router } from 'expo-router';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import MedicationSearchScreen from '@/app/medications/search';
import { PillButton } from '@/ui';

jest.mock('expo-camera', () => ({
  useCameraPermissions: () => [{ granted: true }, jest.fn()],
  CameraView: () => null,
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  usePathname: () => '/medications/search',
  useLocalSearchParams: () => ({ returnTo: '/prescriptions/new' }),
}));
jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => null }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/infrastructure/supplements/supplement-reference-provider', () => ({
  useSupplementReferenceDatabase: () => null,
}));
jest.mock('@/infrastructure/medications/medication-reference-provider', () => ({
  useMedicationReferenceDatabase: () => null,
}));
jest.mock('@/infrastructure/treatments/treatment-repository', () => ({
  listTreatments: async () => [
    {
      id: 7,
      productType: 'SUPPLEMENT',
      barcode: '96385074',
      specialtyName: 'Produit connu',
    },
  ],
}));

it('permet de réessayer puis de consulter un traitement ou de saisir un code inconnu sans création automatique', async () => {
  let screen: ReactTestRenderer;
  act(() => {
    screen = create(<MedicationSearchScreen />);
  });
  function press(label: string) {
    act(() =>
      screen.root
        .findAllByType(PillButton)
        .find((button) => button.props.label === label)!
        .props.onPress(),
    );
  }
  async function scan(data: string) {
    const callback = screen.root.findByType(CameraView).props.onBarcodeScanned;
    await act(async () => {
      callback({ type: 'ean8', data });
      callback({ type: 'ean8', data: '96385074' });
    });
  }
  press('Scanner un complément');
  await scan('96385075');
  press('Réessayer');
  await scan('96385074');
  expect(router.push).not.toHaveBeenCalled();
  press('Voir le traitement');
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/treatments/[id]',
    params: { id: '7' },
  });
  press('Scanner un autre code');
  await scan('12345670');
  expect(JSON.stringify(screen!.toJSON())).toContain('Code inconnu');
  press('Ajouter manuellement');
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/treatments/new',
    params: {
      source: 'MANUAL',
      barcode: '12345670',
      returnTo: '/prescriptions/new',
    },
  });
  act(() => screen.unmount());
});
