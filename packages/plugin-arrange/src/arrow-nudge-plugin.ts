import { commandService, defineCommand, type Command } from '@nodebraid/plugin-command';
import { historyGroupService, type HistoryGroup, type HistoryGroupService } from '@nodebraid/plugin-history';
import {
  defineInteractionShortcut,
  gridSnapService,
  interactionModeService,
  interactionShortcutService,
  moveNodesCommand,
  type GridSnapService,
  type InteractionKeyboardShortcut,
  type InteractionModeService,
  type MoveNodesResult,
} from '@nodebraid/plugin-interaction';
import { kernelService } from '@nodebraid/plugin-kernel';
import { sessionService } from '@nodebraid/plugin-session';
import { definePlugin } from '@nodebraid/runtime-cordis';

import { ArrangeError } from './arrange-error';
import { planNodeNudge } from './arrange-planner';
import type { ArrowNudgeConfig } from './contracts';

const DEFAULT_STEP = 8;
const DEFAULT_SHIFT_STEP = 16;

interface NormalizedArrowNudgeConfig {
  readonly step: number;
  readonly shiftStep: number;
  readonly followGridSnap: boolean;
  readonly mergeWindowMs: number | undefined;
}

interface ArrowNudgeBinding {
  readonly command: Command<void, MoveNodesResult>;
  readonly shortcut: InteractionKeyboardShortcut;
  readonly shift: boolean;
  readonly axisX: -1 | 0 | 1;
  readonly axisY: -1 | 0 | 1;
}

const arrowNudgeBindings: readonly ArrowNudgeBinding[] = Object.freeze([
  createBinding('up', 'ArrowUp', false, 0, -1),
  createBinding('down', 'ArrowDown', false, 0, 1),
  createBinding('left', 'ArrowLeft', false, -1, 0),
  createBinding('right', 'ArrowRight', false, 1, 0),
  createBinding('shift-up', 'ArrowUp', true, 0, -1),
  createBinding('shift-down', 'ArrowDown', true, 0, 1),
  createBinding('shift-left', 'ArrowLeft', true, -1, 0),
  createBinding('shift-right', 'ArrowRight', true, 1, 0),
]);

export function createArrowNudgePlugin(config?: ArrowNudgeConfig) {
  const accepted = acceptArrowNudgeConfig(config);
  const shiftRatio = accepted.shiftStep / accepted.step;

  return definePlugin({
    name: '@nodebraid/plugin-arrange:arrow-nudge',
    requires: {
      commands: commandService,
      kernel: kernelService,
      session: sessionService,
      shortcuts: interactionShortcutService,
    },
    setup(context) {
      const { commands, kernel, session, shortcuts } = context.services;
      let activeGridSnap: GridSnapService | undefined;
      let activeMode: InteractionModeService | undefined;
      let activeHistoryGroupService: HistoryGroupService | undefined;

      let lastNudgeRevision: number | undefined;
      let lastNudgeTimestamp: number | undefined;
      let lastNudgeSelectionKey: string | undefined;
      let mergeWindowGeneration = 0;
      let disposed = false;

      const resetMergeWindow = (): void => {
        mergeWindowGeneration += 1;
        lastNudgeRevision = undefined;
        lastNudgeTimestamp = undefined;
        lastNudgeSelectionKey = undefined;
      };

      const onAbort = (): void => {
        disposed = true;
        resetMergeWindow();
      };
      context.signal.addEventListener('abort', onAbort, { once: true });
      context.own(() => {
        disposed = true;
        context.signal.removeEventListener('abort', onAbort);
        resetMergeWindow();
      });

      if (accepted.followGridSnap) {
        context.install(
          definePlugin({
            name: '@nodebraid/plugin-arrange:grid-snap-observer',
            requires: { gridSnap: gridSnapService },
            setup(childContext) {
              activeGridSnap = childContext.services.gridSnap;
              childContext.own(() => {
                if (activeGridSnap === childContext.services.gridSnap) activeGridSnap = undefined;
              });
            },
          }),
        );
      }

      context.install(
        definePlugin({
          name: '@nodebraid/plugin-arrange:nudge-mode-observer',
          requires: { mode: interactionModeService },
          setup(childContext) {
            const mode = childContext.services.mode;
            activeMode = mode;
            const unsubscribe = mode.subscribe(() => {
              if (mode.getSnapshot() === 'read-only') resetMergeWindow();
            });
            childContext.own(() => {
              unsubscribe();
              if (activeMode === mode) activeMode = undefined;
            });
          },
        }),
      );

      if (accepted.mergeWindowMs !== undefined) {
        context.install(
          definePlugin({
            name: '@nodebraid/plugin-arrange:history-group-observer',
            requires: { historyGroup: historyGroupService },
            setup(childContext) {
              activeHistoryGroupService = childContext.services.historyGroup;
              childContext.own(() => {
                resetMergeWindow();
                if (activeHistoryGroupService === childContext.services.historyGroup) {
                  activeHistoryGroupService = undefined;
                }
              });
            },
          }),
        );

        let trackedSelectionKey = selectionKeyOf(session.getSnapshot().selection.nodeIds);
        const unsubscribeSession = session.subscribe(() => {
          const nextKey = selectionKeyOf(session.getSnapshot().selection.nodeIds);
          if (nextKey !== trackedSelectionKey) {
            trackedSelectionKey = nextKey;
            resetMergeWindow();
          }
        });
        context.own(unsubscribeSession);
      }

      const resolveStep = (shift: boolean): number => {
        if (accepted.followGridSnap && activeGridSnap !== undefined) {
          const gridSnap = activeGridSnap.getSnapshot();
          if (gridSnap.enabled) {
            const distance = shift ? gridSnap.step * shiftRatio : gridSnap.step;
            if (!Number.isFinite(distance) || distance <= 0) {
              throw new ArrangeError(
                'INVALID_INPUT',
                'Computed grid-snap arrow nudge step must be finite and positive.',
              );
            }
            return distance;
          }
        }
        return shift ? accepted.shiftStep : accepted.step;
      };

      for (const binding of arrowNudgeBindings) {
        const registration = commands.register(binding.command, async (_input, execution) => {
          execution.signal.throwIfAborted();
          if (activeMode !== undefined && activeMode.getSnapshot() === 'read-only') {
            resetMergeWindow();
            throw new ArrangeError('READ_ONLY', 'Cannot nudge Nodes while interaction mode is read-only.');
          }

          const selectedNodeIds = session.getSnapshot().selection.nodeIds;
          if (selectedNodeIds.length === 0) return null;

          const distance = resolveStep(binding.shift);
          const dx = binding.axisX * distance;
          const dy = binding.axisY * distance;
          const view = kernel.read();
          const moves = planNodeNudge(view, selectedNodeIds, dx, dy);
          if (moves.length === 0) return null;

          const selectionKey = selectionKeyOf(selectedNodeIds);
          const beforeRevision = view.snapshot.revision;
          const now = Date.now();
          const shouldMerge =
            accepted.mergeWindowMs !== undefined &&
            activeHistoryGroupService !== undefined &&
            !disposed &&
            lastNudgeRevision !== undefined &&
            lastNudgeTimestamp !== undefined &&
            lastNudgeSelectionKey === selectionKey &&
            beforeRevision === lastNudgeRevision &&
            now - lastNudgeTimestamp <= accepted.mergeWindowMs;

          const startGeneration = mergeWindowGeneration;
          let group: HistoryGroup | undefined;
          if (shouldMerge && activeHistoryGroupService !== undefined) {
            group = activeHistoryGroupService.begin({ mergeRevision: lastNudgeRevision });
          } else if (accepted.mergeWindowMs !== undefined && activeHistoryGroupService !== undefined && !disposed) {
            activeHistoryGroupService.seal();
          }

          let pending: Promise<MoveNodesResult>;
          try {
            pending = commands.execute(moveNodesCommand, { moves }, { signal: execution.signal });
          } catch (error) {
            resetMergeWindow();
            throw error;
          } finally {
            group?.close();
          }

          let recordedSync = false;
          if (accepted.mergeWindowMs !== undefined && !disposed && !execution.signal.aborted) {
            const afterRevision = kernel.read().snapshot.revision;
            if (afterRevision === beforeRevision + 1) {
              if (mergeWindowGeneration === startGeneration) {
                lastNudgeRevision = afterRevision;
                lastNudgeTimestamp = Date.now();
                lastNudgeSelectionKey = selectionKey;
                recordedSync = true;
              }
            } else if (afterRevision > beforeRevision + 1) {
              // Synchronous observer follow-up transactions produced a later external revision.
              resetMergeWindow();
              recordedSync = true;
            }
          }

          try {
            const commit = await pending;
            if (
              !recordedSync &&
              accepted.mergeWindowMs !== undefined &&
              !disposed &&
              !execution.signal.aborted &&
              mergeWindowGeneration === startGeneration &&
              commit !== null &&
              commit.changeSet.revision === beforeRevision + 1 &&
              commit.changeSet.revision === kernel.read().snapshot.revision
            ) {
              lastNudgeRevision = commit.changeSet.revision;
              lastNudgeTimestamp = Date.now();
              lastNudgeSelectionKey = selectionKey;
            }
            return commit;
          } catch (error) {
            resetMergeWindow();
            throw error;
          }
        });
        context.own(() => registration.dispose());
      }

      for (const binding of arrowNudgeBindings) {
        const registration = shortcuts.register({
          shortcut: binding.shortcut,
          command: binding.command,
          allowRepeat: true,
        });
        context.own(() => registration.dispose());
      }
    },
  });
}

function acceptArrowNudgeConfig(config: ArrowNudgeConfig | undefined): NormalizedArrowNudgeConfig {
  if (config === undefined) {
    return Object.freeze({
      step: DEFAULT_STEP,
      shiftStep: DEFAULT_SHIFT_STEP,
      followGridSnap: false,
      mergeWindowMs: undefined,
    });
  }
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    throw new ArrangeError('INVALID_CONFIG', 'Arrow Nudge config must be an object.');
  }
  for (const key of Reflect.ownKeys(config)) {
    if (key !== 'step' && key !== 'shiftStep' && key !== 'followGridSnap' && key !== 'mergeWindowMs') {
      throw new ArrangeError('INVALID_CONFIG', 'Arrow Nudge config contains an unknown field.', {
        field: typeof key === 'string' ? key : '[symbol]',
      });
    }
  }
  const rawStep: unknown = Reflect.get(config, 'step');
  if (rawStep !== undefined && (typeof rawStep !== 'number' || !Number.isFinite(rawStep) || rawStep <= 0)) {
    throw new ArrangeError('INVALID_CONFIG', 'Arrow Nudge step must be a finite positive number.', { field: 'step' });
  }
  const rawShiftStep: unknown = Reflect.get(config, 'shiftStep');
  if (
    rawShiftStep !== undefined &&
    (typeof rawShiftStep !== 'number' || !Number.isFinite(rawShiftStep) || rawShiftStep <= 0)
  ) {
    throw new ArrangeError('INVALID_CONFIG', 'Arrow Nudge shiftStep must be a finite positive number.', {
      field: 'shiftStep',
    });
  }
  const rawFollowGridSnap: unknown = Reflect.get(config, 'followGridSnap');
  if (rawFollowGridSnap !== undefined && typeof rawFollowGridSnap !== 'boolean') {
    throw new ArrangeError('INVALID_CONFIG', 'Arrow Nudge followGridSnap must be a boolean.', {
      field: 'followGridSnap',
    });
  }
  const rawMergeWindowMs: unknown = Reflect.get(config, 'mergeWindowMs');
  if (
    rawMergeWindowMs !== undefined &&
    (typeof rawMergeWindowMs !== 'number' || !Number.isFinite(rawMergeWindowMs) || rawMergeWindowMs <= 0)
  ) {
    throw new ArrangeError('INVALID_CONFIG', 'Arrow Nudge mergeWindowMs must be a finite positive number.', {
      field: 'mergeWindowMs',
    });
  }
  const step = rawStep ?? DEFAULT_STEP;
  const shiftStep = rawShiftStep ?? DEFAULT_SHIFT_STEP;
  if (!Number.isFinite(shiftStep / step) || shiftStep / step <= 0) {
    throw new ArrangeError('INVALID_CONFIG', 'Arrow Nudge shiftStep/step ratio must be finite and positive.');
  }
  return Object.freeze({
    step,
    shiftStep,
    followGridSnap: rawFollowGridSnap ?? false,
    mergeWindowMs: rawMergeWindowMs,
  });
}

function createBinding(
  name: string,
  code: string,
  shift: boolean,
  axisX: -1 | 0 | 1,
  axisY: -1 | 0 | 1,
): ArrowNudgeBinding {
  return Object.freeze({
    command: defineCommand<void, MoveNodesResult>(`arrange.nudge.${name}`),
    shortcut: defineInteractionShortcut({
      code,
      modifierAlternatives: [{ alt: false, control: false, meta: false, shift }],
    }),
    shift,
    axisX,
    axisY,
  });
}

function selectionKeyOf(nodeIds: readonly string[]): string {
  return JSON.stringify(nodeIds);
}
