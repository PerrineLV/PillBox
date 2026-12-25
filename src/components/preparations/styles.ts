import { StyleSheet } from 'react-native';

import { colors, layout, sizes, typography } from '@/ui';

export const styles = StyleSheet.create({
  darkHeader: {
    backgroundColor: colors.headerDark,
    borderBottomLeftRadius: 26,
    borderBottomRightRadius: 26,
    gap: 6,
    paddingBottom: 12,
    paddingHorizontal: layout.screenPadding,
    paddingTop: 10,
  },
  darkTitle: {
    color: colors.onDark,
    fontSize: 18,
    fontWeight: '800',
    lineHeight: 21,
  },
  darkProgress: {
    color: colors.onDarkMuted,
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
  },
  inlineHeader: { marginHorizontal: -layout.screenPadding, marginTop: -16 },
  step: { gap: 8 },
  caseToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: sizes.minTouch,
    gap: 8,
  },
  caseToggleText: {
    ...typography.itemTitle,
    color: colors.brand,
    flexShrink: 1,
  },
  quantity: { color: colors.accentOnDark, fontSize: 17, fontWeight: '800' },
  stockNotice: {
    ...typography.micro,
    textAlign: 'center',
  },
  camera: { flex: 1 },
  cameraContainer: { flex: 1 },
  case: { ...typography.detail, marginTop: 5 },
  centered: {
    alignItems: 'center',
    flex: 1,
    gap: 14,
    justifyContent: 'center',
    padding: 24,
  },
  finalCheck: { gap: 12, marginVertical: 12 },
  footerActions: { gap: 9 },
  day: {
    borderTopColor: colors.hairline,
    borderTopWidth: 1,
    gap: 5,
    paddingTop: 11,
  },
  dayWeekday: {
    color: colors.text,
    fontSize: 14.5,
    fontWeight: '800',
    lineHeight: 18,
  },
  dayDate: {
    color: colors.textTertiary,
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 15,
  },
  intro: typography.detail,
  cancelArea: { gap: 6, marginTop: 6 },
  dayTitle: {
    color: colors.text,
    fontSize: 13.5,
    fontWeight: '800',
    lineHeight: 18,
  },
  weekOptions: { gap: 7 },
  weekOptionPeriod: {
    ...typography.numeric,
    fontSize: 15.5,
    lineHeight: 19,
  },
  slotTotal: {
    ...typography.numeric,
    color: colors.brandPressed,
    fontSize: 14,
    lineHeight: 18,
  },
  total: {
    ...typography.numeric,
    fontSize: 15,
    lineHeight: 19,
  },
});
