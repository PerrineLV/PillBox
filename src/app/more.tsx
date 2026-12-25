import { useFocusEffect, type Href } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useRef, useState } from 'react';
import { StyleSheet, Text } from 'react-native';

import { UpdateNoticeCard } from '@/components/updates/update-notice-card';
import { useUpdateNoticeState } from '@/components/updates/update-notice-provider';
import { CONTACT_EMAIL, type FeedbackType } from '@/domain/contact/feedback';
import { usePrescriptionToday } from '@/components/prescriptions/use-prescription-today';
import {
  partitionPrescriptions,
  activePrescriptionCountLabel,
} from '@/domain/prescriptions/prescription';
import { INTAKE_SLOTS } from '@/domain/treatments/treatment';
import { openFeedbackMail } from '@/infrastructure/contact/feedback-mail';
import { listPreparationHistory } from '@/infrastructure/preparations/preparation-repository';
import { listPrescriptions } from '@/infrastructure/prescriptions/prescription-repository';
import { installedAppVersion } from '@/infrastructure/updates/installed-version';
import {
  AppScreen,
  Banner,
  CalendarIcon,
  ClockIcon,
  DenseList,
  DenseRow,
  LockIcon,
  Message,
  Section,
  ShieldIcon,
  TabHeader,
  ArrowIcon,
  BoxIcon,
  CapsuleIcon,
  colors,
  typography,
} from '@/ui';

type MenuEntry = Readonly<{
  href: Href;
  key: string;
  title: string;
  detail: string;
  icon: 'prescription' | 'calendar' | 'check' | 'clock' | 'lock' | 'backup';
}>;

const TRACKING: readonly MenuEntry[] = [
  {
    href: '/prescriptions',
    key: 'prescriptions',
    title: 'Ordonnances',
    detail: 'Créer, consulter et renouveler',
    icon: 'prescription',
  },
  {
    href: '/preparations/history',
    key: 'preparations',
    title: 'Préparations',
    detail: 'Piluliers terminés et lots utilisés',
    icon: 'calendar',
  },
  {
    href: '/intakes/history',
    key: 'intakes',
    title: 'Prises',
    detail: 'Statuts, reports et corrections',
    icon: 'check',
  },
];

const APPLICATION: readonly MenuEntry[] = [
  {
    href: '/settings/reminders',
    key: 'reminders',
    title: 'Rappels',
    detail: 'Heures de prise et rappel de préparation',
    icon: 'clock',
  },
  {
    href: '/settings/privacy',
    key: 'privacy',
    title: 'Confidentialité et verrou',
    detail: 'Verrou local et journal des erreurs',
    icon: 'lock',
  },
  {
    href: '/settings/backup',
    key: 'backup',
    title: 'Sauvegardes',
    detail: 'Exporter et restaurer vos données',
    icon: 'backup',
  },
];

export default function MoreScreen() {
  const database = useSQLiteContext();
  const today = usePrescriptionToday();
  const update = useUpdateNoticeState();
  const [counts, setCounts] = useState<Record<string, string>>({});

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void Promise.all([
        listPrescriptions(database, today),
        listPreparationHistory(database),
      ])
        .then(([prescriptions, preparations]) => {
          if (!active) return;
          const { active: current } = partitionPrescriptions(
            prescriptions,
            today,
          );
          setCounts({
            prescriptions: activePrescriptionCountLabel(current.length),
            preparations:
              preparations.length > 0
                ? `${preparations.length} validée${preparations.length > 1 ? 's' : ''}`
                : '',
            reminders: `${INTAKE_SLOTS.length} créneaux`,
          });
        })
        .catch(() => {
          // Les compteurs sont un confort : leur absence ne bloque pas l'accès
          // aux écrans, qui restent tous atteignables.
          if (active)
            setCounts({ reminders: `${INTAKE_SLOTS.length} créneaux` });
        });
      return () => {
        active = false;
      };
    }, [database, today]),
  );

  return (
    <AppScreen
      header={
        <TabHeader subtitle="Historique, suivi et réglages" title="Plus" />
      }
    >
      {update.notice !== null ? (
        <UpdateNoticeCard
          notice={update.notice}
          onDownload={update.download}
          onPostpone={update.postpone}
        />
      ) : null}

      <MenuGroup entries={TRACKING} counts={counts} title="Suivi" />
      <MenuGroup entries={APPLICATION} counts={counts} title="Application" />

      <ContactSection />

      <Banner
        icon={<ShieldIcon color={colors.brandPressed} size={18} />}
        level="ok"
      >
        Vos données restent enregistrées uniquement sur ce téléphone.
      </Banner>
      <InstalledVersion />
    </AppScreen>
  );
}

function MenuGroup({
  title,
  entries,
  counts,
}: Readonly<{
  title: string;
  entries: readonly MenuEntry[];
  counts: Record<string, string>;
}>) {
  return (
    <Section label={title}>
      <DenseList>
        {entries.map((entry, index) => {
          const count = counts[entry.key];
          return (
            <DenseRow
              accessibilityLabel={`${entry.title}. ${entry.detail}`}
              chevron
              detail={entry.detail}
              first={index === 0}
              href={entry.href}
              key={entry.key}
              leading={<MenuIcon icon={entry.icon} />}
              title={<Text style={styles.title}>{entry.title}</Text>}
              trailing={
                count ? <Text style={styles.count}>{count}</Text> : undefined
              }
            />
          );
        })}
      </DenseList>
    </Section>
  );
}

function MenuIcon({ icon }: Readonly<{ icon: MenuEntry['icon'] }>) {
  const color = colors.brand;
  if (icon === 'calendar') return <CalendarIcon color={color} />;
  if (icon === 'clock') return <ClockIcon color={color} />;
  if (icon === 'lock') return <LockIcon color={color} />;
  if (icon === 'backup') return <ArrowIcon color={color} direction="up" />;
  if (icon === 'check') return <CapsuleIcon color={color} />;
  return <BoxIcon color={color} />;
}

const CONTACT_ENTRIES: readonly Readonly<{
  type: FeedbackType;
  title: string;
}>[] = [
  { type: 'problem', title: 'Signaler un problème' },
  { type: 'suggestion', title: 'Proposer une idée' },
];

/**
 * Ouvre directement la messagerie : la personne rédige, relit et envoie
 * elle-même. PillBox ne transmet rien et ne confirme jamais l'envoi.
 */
function ContactSection() {
  const openingRef = useRef(false);
  const [unavailable, setUnavailable] = useState(false);

  async function contact(type: FeedbackType) {
    if (openingRef.current) return;
    openingRef.current = true;
    try {
      setUnavailable((await openFeedbackMail(type)) === 'unavailable');
    } finally {
      openingRef.current = false;
    }
  }

  return (
    <Section label="Aide et contact">
      <DenseList>
        {CONTACT_ENTRIES.map((entry, index) => (
          <DenseRow
            accessibilityLabel={`${entry.title}. Ouvre votre messagerie`}
            chevron
            detail="Ouvre votre messagerie"
            first={index === 0}
            key={entry.type}
            onPress={() => void contact(entry.type)}
            title={entry.title}
          />
        ))}
      </DenseList>
      <Text style={typography.detail}>
        Ce canal concerne l’application et ne fournit pas de conseil médical.
        N’incluez pas de données de santé. L’envoi communique votre adresse
        e-mail au destinataire.
      </Text>
      <Text
        accessibilityLabel={`Adresse de contact : ${CONTACT_EMAIL}`}
        selectable
        style={typography.detail}
      >
        {CONTACT_EMAIL}
      </Text>
      {unavailable ? (
        <Message tone="error">
          Impossible d’ouvrir une messagerie. Faites un appui long sur l’adresse
          ci-dessus pour la copier.
        </Message>
      ) : null}
    </Section>
  );
}

/** Version réellement installée, utile pour vérifier une mise à jour. */
function InstalledVersion() {
  const version = installedAppVersion();
  return (
    <Text style={styles.version}>
      {version === null
        ? 'Version installée indisponible'
        : `PillBox version ${version}`}
    </Text>
  );
}

const styles = StyleSheet.create({
  title: { ...typography.itemTitle, fontSize: 15, lineHeight: 20 },
  count: {
    ...typography.numeric,
    color: colors.textTertiary,
    fontSize: 11.5,
    fontWeight: '700',
    lineHeight: 14,
  },
  version: {
    color: colors.textTertiary,
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 15,
    textAlign: 'center',
  },
});
