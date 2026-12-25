import { CameraView, type BarcodeType } from 'expo-camera';
import { useState } from 'react';
import { useBarcodeScanner } from '@/components/scanning/use-barcode-scanner';
import {
  readSupplementCode,
  supplementFormats,
} from '@/domain/supplements/barcode';
import { AppScreen, StackHeader, Message, PillButton } from '@/ui';

const barcodeTypes = Object.keys(supplementFormats) as BarcodeType[];

export function SupplementScanner({
  onCode,
  onCancel,
}: {
  onCode: (code: string) => void;
  onCancel: () => void;
}) {
  const scanner = useBarcodeScanner();
  const [error, setError] = useState('');
  return (
    <AppScreen
      header={<StackHeader onBack={onCancel} title="Scanner un complément" />}
    >
      {error ? (
        <>
          <Message tone="error">{error}</Message>
          <PillButton
            label="Réessayer"
            onPress={() => {
              scanner.unlock();
              setError('');
            }}
          />
        </>
      ) : scanner.permission?.granted ? (
        <CameraView
          style={{ height: 320 }}
          barcodeScannerSettings={{ barcodeTypes }}
          onMountError={() => setError('Caméra indisponible.')}
          onBarcodeScanned={({ type, data }) => {
            if (!scanner.lockOnce()) return;
            const code = readSupplementCode(type, data);
            if (code) onCode(code);
            else setError('Code-barres invalide.');
          }}
        />
      ) : scanner.permission?.canAskAgain ? (
        <PillButton
          label="Autoriser la caméra"
          onPress={() => {
            scanner
              .requestPermission()
              .catch(() => setError('Caméra indisponible.'));
          }}
        />
      ) : scanner.permission ? (
        <Message tone="error">
          Accès caméra refusé. Autorisez-le dans les réglages.
        </Message>
      ) : null}
      <PillButton
        label="Continuer sans scanner"
        tone="outline"
        onPress={onCancel}
      />
    </AppScreen>
  );
}
