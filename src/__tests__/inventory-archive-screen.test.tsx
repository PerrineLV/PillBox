import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import InventoryScreen from '@/app/inventory';
import {
  listMedicationBoxes,
  setMedicationBoxArchived,
} from '@/infrastructure/inventory/inventory-repository';

const mockShowToast = jest.fn();
jest.mock('@/ui/toast-provider', () => ({
  useToast: () => ({ showToast: mockShowToast }),
}));
jest.mock('expo-sqlite', () => {
  const database = {};
  return { useSQLiteContext: () => database };
});
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({}),
  usePathname: () => '/inventory',
  useFocusEffect: (effect: () => void) => {
    const React = jest.requireActual<typeof import('react')>('react');
    React.useEffect(effect, [effect]);
  },
}));
jest.mock('@/infrastructure/inventory/inventory-repository', () => ({
  listMedicationBoxes: jest.fn(),
  setMedicationBoxArchived: jest.fn(async () => true),
}));
jest.mock('@/infrastructure/treatments/treatment-repository', () => ({
  listTreatments: async () => [],
}));
jest.mock('@/infrastructure/preparations/preparation-repository', () => ({
  listPreparationWeeks: async () => [],
}));
jest.mock('@/infrastructure/prescriptions/prescription-repository', () => ({
  listPrescriptionItems: async () => [],
}));
jest.mock('@/infrastructure/treatments/generic-equivalence-repository', () => ({
  listAllGenericEquivalenceConfirmations: async () => [],
}));

it('archive en un geste depuis le stock et propose l’annulation sur la même boîte', async () => {
  const box = {
    id: 7,
    specialtyCis: '60000001',
    specialtyName: 'Alpha',
    lot: 'A',
    pharmaceuticalForm: null,
    presentationCip13: '3400000000001',
    presentationLabel: 'Boîte',
    origin: 'MANUAL' as const,
    scanRaw: null,
    expirationDate: '2099-12-31',
    remainingQuantity: 12.5,
    initialQuantity: 30,
  };
  jest
    .mocked(listMedicationBoxes)
    .mockResolvedValueOnce([box])
    .mockResolvedValueOnce([])
    .mockResolvedValue([box]);
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<InventoryScreen />);
  });
  const label = { accessibilityLabel: 'Archiver la boîte numéro 7, lot A' };
  await act(async () => {
    renderer.root.findByProps(label).props.onPress();
  });
  expect(setMedicationBoxArchived).toHaveBeenCalledWith(
    expect.anything(),
    7,
    true,
  );
  expect(renderer.root.findAllByProps(label)).toHaveLength(0);
  expect(mockShowToast).toHaveBeenCalledWith('Boîte archivée', 'success', {
    label: 'Annuler',
    onPress: expect.any(Function),
  });
  await act(async () => {
    mockShowToast.mock.calls[0][2].onPress();
  });
  expect(setMedicationBoxArchived).toHaveBeenLastCalledWith(
    expect.anything(),
    7,
    false,
  );
  expect(renderer.root.findByProps(label)).toBeDefined();
  expect(JSON.stringify(renderer.toJSON())).toContain('12.5/30');
  jest
    .mocked(setMedicationBoxArchived)
    .mockRejectedValueOnce(new Error('Corrigez le prélèvement.'));
  await act(async () => {
    renderer.root.findByProps(label).props.onPress();
  });
  expect(JSON.stringify(renderer.toJSON())).toContain(
    'Corrigez le prélèvement.',
  );
  expect(renderer.root.findByProps(label)).toBeDefined();
  expect(mockShowToast).toHaveBeenCalledTimes(1);
  await act(async () => renderer.unmount());
});
