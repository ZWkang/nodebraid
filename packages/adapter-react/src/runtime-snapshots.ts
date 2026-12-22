import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react';

import type { CanvasView } from '@nodebraid/kernel';
import type { HistoryService, HistorySnapshot } from '@nodebraid/plugin-history';
import type { KernelService } from '@nodebraid/plugin-kernel';
import type { SessionService, SessionSnapshot } from '@nodebraid/plugin-session';

import type { SubscribableSnapshotService } from './contracts';
import { useIsomorphicLayoutEffect } from './isomorphic-layout-effect';

type CommittedSelection<Selected> =
  Readonly<{ hasValue: false }> | Readonly<{ hasValue: true; getSnapshot: () => unknown; value: Selected }>;

const emptySelection: CommittedSelection<never> = Object.freeze({ hasValue: false });

function useSelectedSnapshot<Snapshot, Selected>(
  subscribe: (listener: () => void) => () => void,
  getSnapshot: () => Snapshot,
  selector: ((snapshot: Snapshot) => Selected) | undefined,
  isEqual: ((previous: Selected, next: Selected) => boolean) | undefined,
): Snapshot | Selected {
  const committedRef = useRef<CommittedSelection<Selected>>(emptySelection);

  const getSelection = useMemo<() => Snapshot | Selected>(() => {
    if (selector === undefined) return getSnapshot;
    const compare = isEqual ?? Object.is;
    let hasMemo = false;
    let memoizedSnapshot: Snapshot;
    let memoizedSelection: Selected;

    return (): Selected => {
      const nextSnapshot = getSnapshot();
      if (!hasMemo) {
        const nextSelection = selector(nextSnapshot);
        const committed = committedRef.current;
        const resolved =
          committed.hasValue && Object.is(committed.getSnapshot, getSnapshot) && compare(committed.value, nextSelection)
            ? committed.value
            : nextSelection;
        hasMemo = true;
        memoizedSnapshot = nextSnapshot;
        memoizedSelection = resolved;
        return resolved;
      }

      if (Object.is(memoizedSnapshot, nextSnapshot)) {
        return memoizedSelection;
      }

      const nextSelection = selector(nextSnapshot);
      if (compare(memoizedSelection, nextSelection)) {
        memoizedSnapshot = nextSnapshot;
        return memoizedSelection;
      }

      memoizedSnapshot = nextSnapshot;
      memoizedSelection = nextSelection;
      return nextSelection;
    };
  }, [getSnapshot, selector, isEqual]);

  const value = useSyncExternalStore(subscribe, getSelection, getSelection);

  useIsomorphicLayoutEffect(() => {
    committedRef.current =
      selector === undefined ? emptySelection : { hasValue: true, getSnapshot, value: value as unknown as Selected };
  }, [getSnapshot, selector, value]);

  return value;
}

function useSelectedServiceSnapshot<Snapshot, Selected>(
  service: SubscribableSnapshotService<Snapshot>,
  selector: ((snapshot: Snapshot) => Selected) | undefined,
  isEqual: ((previous: Selected, next: Selected) => boolean) | undefined,
): Snapshot | Selected {
  const subscribe = useCallback((listener: () => void) => service.subscribe(listener), [service]);
  const getSnapshot = useCallback(() => service.getSnapshot(), [service]);
  return useSelectedSnapshot(subscribe, getSnapshot, selector, isEqual);
}

export function useServiceSnapshot<Snapshot>(service: SubscribableSnapshotService<Snapshot>): Snapshot;
export function useServiceSnapshot<Snapshot, Selected>(
  service: SubscribableSnapshotService<Snapshot>,
  selector: (snapshot: Snapshot) => Selected,
  isEqual?: (previous: NoInfer<Selected>, next: NoInfer<Selected>) => boolean,
): Selected;
export function useServiceSnapshot<Snapshot, Selected = Snapshot>(
  service: SubscribableSnapshotService<Snapshot>,
  selector?: (snapshot: Snapshot) => Selected,
  isEqual?: (previous: NoInfer<Selected>, next: NoInfer<Selected>) => boolean,
): Snapshot | Selected {
  return useSelectedServiceSnapshot(service, selector, isEqual);
}

export function useKernelView(kernel: KernelService): CanvasView;
export function useKernelView<Selected>(
  kernel: KernelService,
  selector: (view: CanvasView) => Selected,
  isEqual?: (previous: NoInfer<Selected>, next: NoInfer<Selected>) => boolean,
): Selected;
export function useKernelView<Selected = CanvasView>(
  kernel: KernelService,
  selector?: (view: CanvasView) => Selected,
  isEqual?: (previous: NoInfer<Selected>, next: NoInfer<Selected>) => boolean,
): CanvasView | Selected {
  const subscribe = useCallback((listener: () => void) => kernel.observeCommits(() => listener()), [kernel]);
  const getSnapshot = useCallback(() => kernel.read(), [kernel]);
  return useSelectedSnapshot(subscribe, getSnapshot, selector, isEqual);
}

export function useSessionSnapshot(session: SessionService): SessionSnapshot;
export function useSessionSnapshot<Selected>(
  session: SessionService,
  selector: (snapshot: SessionSnapshot) => Selected,
  isEqual?: (previous: NoInfer<Selected>, next: NoInfer<Selected>) => boolean,
): Selected;
export function useSessionSnapshot<Selected = SessionSnapshot>(
  session: SessionService,
  selector?: (snapshot: SessionSnapshot) => Selected,
  isEqual?: (previous: NoInfer<Selected>, next: NoInfer<Selected>) => boolean,
): SessionSnapshot | Selected {
  return useSelectedServiceSnapshot(session, selector, isEqual);
}

export function useHistorySnapshot(history: HistoryService): HistorySnapshot;
export function useHistorySnapshot<Selected>(
  history: HistoryService,
  selector: (snapshot: HistorySnapshot) => Selected,
  isEqual?: (previous: NoInfer<Selected>, next: NoInfer<Selected>) => boolean,
): Selected;
export function useHistorySnapshot<Selected = HistorySnapshot>(
  history: HistoryService,
  selector?: (snapshot: HistorySnapshot) => Selected,
  isEqual?: (previous: NoInfer<Selected>, next: NoInfer<Selected>) => boolean,
): HistorySnapshot | Selected {
  return useSelectedServiceSnapshot(history, selector, isEqual);
}
