import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useFocusEffect } from 'expo-router';
import { useCallback, useId, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

/** Seul le brouillon visible empêche la veille. Le verrou de PillBox reste indépendant. */
export function usePreparationKeepAwake(active: boolean): void {
  const tag = useId();
  const pending = useRef(Promise.resolve());

  useFocusEffect(
    useCallback(() => {
      if (!active) return;

      let requested = false;
      function update(awake: boolean) {
        if (requested === awake) return;
        requested = awake;
        // Une sortie rapide peut précéder la fin de l'activation native.
        pending.current = pending.current
          .then(() =>
            awake ? activateKeepAwakeAsync(tag) : deactivateKeepAwake(tag),
          )
          .catch(() => {
            // Si Android refuse, conserver la veille normale sans bloquer la préparation.
          });
      }

      const onChange = (state: AppStateStatus) => update(state === 'active');
      const subscription = AppState.addEventListener('change', onChange);
      update(AppState.currentState === 'active');
      return () => {
        subscription.remove();
        update(false);
      };
    }, [active, tag]),
  );
}
