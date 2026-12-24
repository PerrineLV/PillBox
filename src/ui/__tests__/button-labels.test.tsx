import { ScrollView, StyleSheet, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AppModal } from '../components';
import { PillButton } from '../kit';

const stock = 'Ajouter au stock';
const confirmation = 'Valider et décrémenter le stock';

it.each([false, true])(
  'laisse les deux libellés grandir et revenir à la ligne (désactivé : %s)',
  async (disabled) => {
    const onPress = jest.fn();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <>
          <PillButton label={stock} disabled={disabled} onPress={onPress} />
          <AppModal
            visible
            title="Valider la préparation ?"
            primaryLabel={confirmation}
            busy={disabled}
            onPrimary={onPress}
            onCancel={jest.fn()}
          >
            <Text>Confirmation</Text>
          </AppModal>
        </>,
      );
    });
    const sheet = renderer.root.findByType(ScrollView);
    for (const [container, label] of [
      [renderer.root, stock],
      [sheet, confirmation],
    ] as const) {
      const button = container.findByProps({ accessibilityLabel: label });
      expect(button.props.disabled).toBe(disabled);
      const style = StyleSheet.flatten(button.props.style({ pressed: false }));
      expect(style.minHeight).toBeGreaterThanOrEqual(44);
      expect(style.height).toBeUndefined();
      const text = button.findByType(Text);
      expect(text.props.children).toBe(label);
      expect(text.props.numberOfLines).toBeUndefined();
      expect(text.props.allowFontScaling).not.toBe(false);
      const textStyle = StyleSheet.flatten(text.props.style);
      expect(textStyle.flexShrink).toBe(1);
      expect(textStyle.lineHeight).toBeUndefined();
      if (!disabled) button.props.onPress();
    }
    expect(onPress).toHaveBeenCalledTimes(disabled ? 0 : 2);
    await act(async () => renderer.unmount());
  },
);
