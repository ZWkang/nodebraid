import { useEffect, useLayoutEffect, type DependencyList, type EffectCallback } from 'react';

export function useIsomorphicLayoutEffect(effect: EffectCallback, deps?: DependencyList): void {
  const useClientOrServerEffect =
    typeof window !== 'undefined' && typeof window.document?.createElement === 'function' ? useLayoutEffect : useEffect;
  useClientOrServerEffect(effect, deps);
}
