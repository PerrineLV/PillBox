import { CameraView } from 'expo-camera';
import type { SQLiteDatabase } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { Modal } from 'react-native';
import { useBarcodeScanner } from '@/components/scanning/use-barcode-scanner';
import { formatFrenchCivilDate as date } from '@/components/treatments/civil-date';
import { isExpired, todayIso } from '@/domain/inventory/inventory';
import {
  compareManualScan,
  validManualDate,
  type ManualIdentity,
} from '@/domain/inventory/manual-comparison';
import { listLotExpirations } from '@/infrastructure/inventory/inventory-repository';
import { AppScreen, Message, PillButton, StackHeader, Toggle } from '@/ui';

type Result = ReturnType<typeof compareManualScan>;
type Props = ManualIdentity & {
  database: SQLiteDatabase;
  disabled: boolean;
  onSave: () => void;
};

export function ManualBoxChecks(props: Props) {
  const { lot, cip13, expiration } = props;
  if (!lot.trim() || !validManualDate(expiration))
    return (
      <>
        {expiration && !validManualDate(expiration) ? (
          <Message tone="error">Date de péremption invalide.</Message>
        ) : null}
        <PillButton label="Ajouter au stock" disabled onPress={props.onSave} />
      </>
    );
  // Chaque nouvelle saisie abandonne la comparaison et la confirmation précédentes.
  return (
    <Comparison key={JSON.stringify([cip13, lot, expiration])} {...props} />
  );
}

function Comparison(props: Props) {
  const { database, cip13, lot, expiration, disabled, onSave } = props;
  const [known, setKnown] = useState<string[] | null>();
  const [scan, setScan] = useState<Result>();
  const [open, setOpen] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  useEffect(() => {
    let active = true;
    listLotExpirations(database, cip13, lot)
      .then((dates) => {
        if (active) setKnown(dates);
      })
      .catch(() => {
        if (active) setKnown(null);
      });
    return () => {
      active = false;
    };
  }, [database, cip13, lot]);
  const conflict = known?.some((value) => value !== expiration);
  const differences = scan?.kind === 'different' ? scan.differences : null;
  const review = conflict || !!differences;
  return (
    <>
      {isExpired(expiration, todayIso()) ? (
        <Message tone="warning">
          Boîte périmée · exclue du stock utilisable.
        </Message>
      ) : null}
      {known === null ? (
        <Message tone="warning">
          Comparaison avec le stock indisponible.
        </Message>
      ) : conflict ? (
        <Message
          tone="warning"
          title="Péremption différente pour ce lot"
        >{`Péremption saisie · ${date(expiration)}\nLot ${lot.trim()} · dates connues · ${known?.map(date).join(', ')}`}</Message>
      ) : known?.length ? (
        <Message tone="info">Même lot et même date déjà enregistrés.</Message>
      ) : null}
      {scan?.kind === 'same' ? (
        <Message tone="info">Concorde avec le DataMatrix</Message>
      ) : null}
      {scan?.kind === 'unreadable' ? (
        <Message tone="warning">
          Comparaison impossible. Relisez la boîte.
        </Message>
      ) : null}
      {differences ? (
        <Message tone="warning" title="Écart avec le DataMatrix">
          {[
            differences.cip13 &&
              `CIP13 · saisie ${cip13} · scan ${differences.cip13}`,
            differences.lot && `Lot · saisie ${lot} · scan ${differences.lot}`,
            differences.expiration &&
              `Péremption · saisie ${date(expiration)} · scan ${date(differences.expiration)}`,
          ]
            .filter(Boolean)
            .join('\n')}
        </Message>
      ) : null}
      <PillButton
        label="Comparer au DataMatrix"
        tone="outline"
        onPress={() => {
          setReviewed(false);
          setOpen(true);
        }}
      />
      {open ? (
        <ComparisonCamera
          close={() => setOpen(false)}
          onData={(raw) => {
            setScan(compareManualScan(props, raw));
            setOpen(false);
          }}
        />
      ) : null}
      {review ? (
        <Toggle
          label="J’ai relu la boîte et je confirme ma saisie"
          value={reviewed}
          onChange={setReviewed}
        />
      ) : null}
      <PillButton
        label="Ajouter au stock"
        disabled={
          disabled || known === undefined || (review && !reviewed) || open
        }
        onPress={onSave}
      />
    </>
  );
}

function ComparisonCamera({
  close,
  onData,
}: {
  close: () => void;
  onData: (raw: string) => void;
}) {
  const scanner = useBarcodeScanner();
  const [failed, setFailed] = useState(false);
  return (
    <Modal visible onRequestClose={close}>
      <AppScreen
        header={<StackHeader title="Comparer le DataMatrix" onBack={close} />}
      >
        {failed ? (
          <Message tone="warning">Caméra indisponible.</Message>
        ) : scanner.permission?.granted ? (
          <CameraView
            style={{ height: 320 }}
            barcodeScannerSettings={{ barcodeTypes: ['datamatrix'] }}
            onMountError={() => setFailed(true)}
            onBarcodeScanned={({ type, data }) => {
              if (type === 'datamatrix' && scanner.lockOnce()) onData(data);
            }}
          />
        ) : scanner.permission?.canAskAgain ? (
          <PillButton
            label="Autoriser la caméra"
            onPress={() => {
              scanner.requestPermission().catch(() => setFailed(true));
            }}
          />
        ) : scanner.permission ? (
          <Message tone="warning">Accès caméra refusé.</Message>
        ) : null}
        <PillButton
          tone="outline"
          label="Revenir à la saisie"
          onPress={close}
        />
      </AppScreen>
    </Modal>
  );
}
