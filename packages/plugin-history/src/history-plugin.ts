import type { CanvasCommit, ChangeSet, GraphChange, TransactionContext } from '@nodebraid/kernel';
import { commandService, type CommandRegistration } from '@nodebraid/plugin-command';
import { kernelService } from '@nodebraid/plugin-kernel';
import { definePlugin, defineService } from '@nodebraid/runtime-cordis';

import type {
  HistoryCoalesceContext,
  HistoryConfig,
  HistoryGroup,
  HistoryGroupOptions,
  HistoryGroupService,
  HistorySavepointService,
  HistoryService,
  HistorySnapshot,
} from './contracts';
import { historyDiagnosticEvents } from './diagnostic-events';
import { establishHistoryBaselineCommand, redoCommand, undoCommand } from './history-commands';
import { captureHistoryConfig, resolveHistoryConfig } from './history-config';
import {
  createHistoryEntry,
  foldIntoHistoryEntry,
  getReplayChangeSet,
  measureHistoryEntry,
  sealHistoryEntry,
  type HistoryEntry,
} from './history-entry';
import { HistoryError } from './history-error';

interface SubscriptionRegistration {
  readonly listener: () => void;
  active: boolean;
  notifiedSnapshot: HistorySnapshot | undefined;
}

interface HistoryGroupSpan {
  readonly startRevision: number;
  readonly mergeRevision: number | undefined;
  readonly keepMergeableOnClose: boolean;
  endRevision: number | undefined;
  entry: HistoryEntry | undefined;
}

interface PendingReplay extends PendingCommit<CanvasCommit> {
  readonly kind: 'replay';
  readonly direction: 'undo' | 'redo';
  readonly entry: HistoryEntry;
}

interface PendingBaseline extends PendingCommit<CanvasCommit | null> {
  readonly kind: 'baseline';
}

interface PendingCommit<Result> {
  readonly commandId: string;
  readonly completion: Promise<Result>;
  readonly complete: (commit: Result) => void;
  readonly fail: (error: unknown) => void;
  state: PendingCommitState;
}

type PendingCommitState =
  | { readonly phase: 'transacting' }
  | { readonly phase: 'unchanged' }
  | { readonly phase: 'abandoned' }
  | { readonly phase: 'observed-before-return'; readonly observedCommit: CanvasCommit }
  | { readonly phase: 'committed'; readonly expectedCommit: CanvasCommit }
  | { readonly phase: 'observed'; readonly expectedCommit: CanvasCommit; readonly observedCommit: CanvasCommit };

export const historyService = defineService<HistoryService>('history');
export const historyGroupService = defineService<HistoryGroupService>('history.group');
export const historySavepointService = defineService<HistorySavepointService>('history.savepoint');

export const historyPlugin = definePlugin({
  name: '@nodebraid/plugin-history',
  requires: { commands: commandService, kernel: kernelService },
  provides: { history: historyService, group: historyGroupService, savepoint: historySavepointService },
  captureConfig(config: HistoryConfig | undefined): HistoryConfig | undefined {
    return captureHistoryConfig(config);
  },
  setup(context, providedConfig: HistoryConfig | undefined) {
    const config = resolveHistoryConfig(providedConfig);
    const commands = context.services.commands;
    const kernel = context.services.kernel;
    const undoEntries: HistoryEntry[] = [];
    const redoEntries: HistoryEntry[] = [];
    const subscriptions = new Set<SubscriptionRegistration>();
    // Only the undo prefix needs accounting. Replay transfers existing weights
    // unchanged, and a recorded edit drops the redo suffix before eviction.
    let undoWeight = 0;
    let cleanDepth: number | null = 0;
    let pendingSavepointRevision: number | undefined;
    let snapshot = createSnapshot(0, 0, false);
    let pendingOperation: PendingReplay | PendingBaseline | undefined;
    let observedRevision = 0;
    const pendingSealRevisions = new Set<number>();
    let activeGroupDepth = 0;
    let activeGroupSpan: HistoryGroupSpan | undefined;
    const groupSpans: HistoryGroupSpan[] = [];
    let evaluatingCallbackRevision: number | undefined;
    let notifying = false;
    let notifyPending = false;
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    let undoRegistration: CommandRegistration | undefined;
    let redoRegistration: CommandRegistration | undefined;
    let baselineRegistration: CommandRegistration | undefined;

    const completeCommittedOperationAfterClose = (): void => {
      const operation = pendingOperation;
      if (!disposed || operation?.state.phase !== 'committed') return;
      pendingOperation = undefined;
      operation.complete(operation.state.expectedCommit);
    };
    const close = (): void => {
      if (disposed) return;
      disposed = true;
      activeGroupDepth = 0;
      activeGroupSpan = undefined;
      groupSpans.length = 0;
      pendingSealRevisions.clear();
      pendingSavepointRevision = undefined;
      evaluatingCallbackRevision = undefined;
      for (const subscription of subscriptions) subscription.active = false;
      subscriptions.clear();
      notifyPending = false;
      completeCommittedOperationAfterClose();
    };
    const clearEntries = (): void => {
      undoWeight = 0;
      undoEntries.length = 0;
      redoEntries.length = 0;
    };
    const releaseState = (): void => {
      clearEntries();
      pendingOperation = undefined;
      activeGroupDepth = 0;
      activeGroupSpan = undefined;
      groupSpans.length = 0;
      pendingSealRevisions.clear();
      pendingSavepointRevision = undefined;
      cleanDepth = 0;
      evaluatingCallbackRevision = undefined;
    };
    if (context.signal.aborted) {
      close();
    } else {
      context.signal.addEventListener('abort', close, { once: true });
    }
    context.own(async () => {
      context.signal.removeEventListener('abort', close);
      close();
      const errors: unknown[] = [];
      try {
        unsubscribe?.();
      } catch (error) {
        errors.push(error);
      }
      for (const registration of [baselineRegistration, redoRegistration, undoRegistration]) {
        try {
          await registration?.dispose();
        } catch (error) {
          errors.push(error);
        }
      }
      releaseState();
      if (errors.length > 0) {
        throw new AggregateError(errors, 'History resource cleanup failed.');
      }
    });
    if (!disposed) {
      observedRevision = kernel.read().snapshot.revision;
    }

    const assertActive = (): void => {
      if (disposed) {
        throw new HistoryError('SERVICE_DISPOSED', 'History Service Activation has been disposed.');
      }
    };

    const publishSnapshot = (): void => {
      if (disposed) return;
      const undoCount = undoEntries.length;
      const redoCount = redoEntries.length;
      const isDirty = cleanDepth !== undoCount;
      if (snapshot.undoCount === undoCount && snapshot.redoCount === redoCount && snapshot.isDirty === isDirty) {
        return;
      }
      snapshot = createSnapshot(undoCount, redoCount, isDirty);
      if (notifying) {
        notifyPending = true;
        return;
      }
      notifying = true;
      try {
        do {
          notifyPending = false;
          for (const subscription of Array.from(subscriptions)) {
            if (disposed) return;
            const deliveredSnapshot = snapshot;
            if (subscription.notifiedSnapshot === deliveredSnapshot) continue;
            subscription.notifiedSnapshot = deliveredSnapshot;
            try {
              subscription.listener();
            } catch (error) {
              context.diagnostics.reportFault(error, {
                name: historyDiagnosticEvents.subscriberFault,
                attributes: { canUndo: deliveredSnapshot.canUndo, canRedo: deliveredSnapshot.canRedo },
              });
            }
          }
        } while (notifyPending && !disposed);
      } finally {
        notifyPending = false;
        notifying = false;
      }
    };

    const clearRedoEntries = (): void => {
      if (cleanDepth !== null && cleanDepth > undoEntries.length) {
        cleanDepth = null;
      }
      redoEntries.length = 0;
    };

    const applySavepointAtCurrentTop = (): void => {
      cleanDepth = undoEntries.length;
      const top = undoEntries.at(-1);
      if (top) sealHistoryEntry(top);
    };

    const applyPendingSavepoint = (revision: number): void => {
      if (pendingSavepointRevision !== undefined && pendingSavepointRevision <= revision) {
        pendingSavepointRevision = undefined;
        applySavepointAtCurrentTop();
      }
    };

    const { changeWeight, maxChanges } = config;
    const weigh =
      changeWeight &&
      ((change: GraphChange): number => {
        try {
          const weight = changeWeight(change);
          if (!Number.isSafeInteger(weight) || weight < 1) {
            throw new TypeError('History changeWeight must return a positive safe integer.');
          }
          return weight;
        } catch (error) {
          context.diagnostics.reportFault(error, { name: historyDiagnosticEvents.changeWeightFault });
          return 1;
        }
      });

    const popUndoEntry = (): void => {
      undoWeight -= undoEntries.pop()!.weight;
    };

    const accountTop = (entry: HistoryEntry): void => {
      undoWeight -= entry.weight;
      if (maxChanges !== undefined) {
        entry.weight = measureHistoryEntry(entry, maxChanges, weigh);
      }
      // Compare before adding, including when the newest entry alone exceeds the budget.
      let evictedCount = 0;
      while (
        evictedCount < undoEntries.length - 1 &&
        ((config.maxEntries !== undefined && undoEntries.length - evictedCount > config.maxEntries) ||
          (maxChanges !== undefined && undoWeight > maxChanges - entry.weight))
      ) {
        undoWeight -= undoEntries[evictedCount++]!.weight;
      }
      undoWeight += entry.weight;
      if (evictedCount > 0) {
        undoEntries.splice(0, evictedCount);
        if (cleanDepth !== null) {
          cleanDepth = cleanDepth >= evictedCount ? cleanDepth - evictedCount : null;
        }
      }
    };

    const pushUndoEntry = (entry: HistoryEntry): void => {
      undoEntries.push(entry);
      accountTop(entry);
    };

    const readTimestamp = (changeSet: ChangeSet): number | undefined => {
      if (!config.shouldCoalesce) return undefined;
      const clock = config.now;
      try {
        const timestamp = clock();
        if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
          throw new TypeError('History now() clock must return a finite number.');
        }
        return timestamp;
      } catch (error) {
        context.diagnostics.reportFault(error, {
          name: historyDiagnosticEvents.coalesceFault,
          attributes: {
            beforeRevision: changeSet.beforeRevision,
            revision: changeSet.revision,
          },
        });
        return undefined;
      }
    };

    const evaluateShouldCoalesce = (
      predicate: NonNullable<HistoryConfig['shouldCoalesce']>,
      coalesceContext: HistoryCoalesceContext,
    ): boolean => {
      try {
        const decision = predicate(coalesceContext);
        if (typeof decision !== 'boolean') {
          throw new TypeError('History shouldCoalesce must return a boolean.');
        }
        return decision;
      } catch (error) {
        context.diagnostics.reportFault(error, {
          name: historyDiagnosticEvents.coalesceFault,
          attributes: {
            beforeRevision: coalesceContext.next.beforeRevision,
            revision: coalesceContext.next.revision,
          },
        });
        return false;
      }
    };

    const evaluateShouldRecord = (
      predicate: NonNullable<HistoryConfig['shouldRecord']>,
      commit: CanvasCommit,
    ): boolean => {
      try {
        const decision = predicate(commit);
        if (typeof decision !== 'boolean') {
          throw new TypeError('History shouldRecord must return a boolean.');
        }
        return decision;
      } catch (error) {
        context.diagnostics.reportFault(error, {
          name: historyDiagnosticEvents.recordFilterFault,
          attributes: {
            beforeRevision: commit.changeSet.beforeRevision,
            revision: commit.changeSet.revision,
          },
        });
        return true;
      }
    };

    const removeGroupSpan = (span: HistoryGroupSpan): void => {
      const index = groupSpans.indexOf(span);
      if (index !== -1) groupSpans.splice(index, 1);
    };

    const pruneEndedGroupSpans = (revision: number): void => {
      while (groupSpans.length > 0) {
        const front = groupSpans[0]!;
        if (front.endRevision !== undefined && front.endRevision <= revision) {
          groupSpans.shift();
          continue;
        }
        break;
      }
    };

    const findGroupSpanForRevision = (revision: number): HistoryGroupSpan | undefined => {
      while (groupSpans.length > 0) {
        const front = groupSpans[0]!;
        if (front.endRevision !== undefined && revision > front.endRevision) {
          groupSpans.shift();
          continue;
        }
        return revision > front.startRevision ? front : undefined;
      }
      return undefined;
    };

    const recordCommit = (commit: CanvasCommit): void => {
      const changeSet = commit.changeSet;
      const groupDepthBefore = activeGroupDepth;
      if (config.shouldRecord !== undefined) {
        let shouldRecord = true;
        evaluatingCallbackRevision = changeSet.revision;
        try {
          shouldRecord = evaluateShouldRecord(config.shouldRecord, commit);
        } finally {
          evaluatingCallbackRevision = undefined;
        }
        if (disposed) return;
        if (!shouldRecord) {
          pendingSealRevisions.delete(changeSet.revision);
          pruneEndedGroupSpans(changeSet.revision);
          const top = undoEntries.at(-1);
          if (top) sealHistoryEntry(top);
          return;
        }
      }
      const foldOrPushIntoGroup = (
        span: HistoryGroupSpan,
        targetEntry: HistoryEntry,
        nextChangeSet: ChangeSet,
      ): void => {
        const foldResult = foldIntoHistoryEntry(targetEntry, nextChangeSet, undefined);
        if (foldResult === 'non-adjacent') {
          sealHistoryEntry(targetEntry);
          const entry = createHistoryEntry(nextChangeSet, undefined);
          pushUndoEntry(entry);
          span.entry = entry;
          return;
        }
        if (cleanDepth === undoEntries.length) cleanDepth = null;
        if (foldResult === 'net-zero') {
          popUndoEntry();
          span.entry = undefined;
          return;
        }
        accountTop(targetEntry);
        span.entry = targetEntry;
      };

      const groupSpan = findGroupSpanForRevision(changeSet.revision);
      if (groupSpan !== undefined) {
        const sealedAtRevision = pendingSealRevisions.delete(changeSet.revision);
        clearRedoEntries();
        if (groupSpan.entry !== undefined) {
          foldOrPushIntoGroup(groupSpan, groupSpan.entry, changeSet);
        } else {
          const previousTop = undoEntries.at(-1);
          const canMergePrevious =
            groupSpan.mergeRevision !== undefined &&
            previousTop !== undefined &&
            previousTop.mergeableRevision === groupSpan.mergeRevision &&
            changeSet.beforeRevision === groupSpan.mergeRevision &&
            !pendingSealRevisions.has(groupSpan.mergeRevision);
          if (canMergePrevious) {
            foldOrPushIntoGroup(groupSpan, previousTop, changeSet);
          } else {
            if (previousTop) sealHistoryEntry(previousTop);
            const entry = createHistoryEntry(changeSet, undefined);
            pushUndoEntry(entry);
            groupSpan.entry = entry;
          }
        }
        if (sealedAtRevision && groupSpan.entry !== undefined) {
          sealHistoryEntry(groupSpan.entry);
        }
        if (groupSpan.endRevision === changeSet.revision) {
          if (groupSpan.entry !== undefined && !groupSpan.keepMergeableOnClose) {
            sealHistoryEntry(groupSpan.entry);
          }
          removeGroupSpan(groupSpan);
        }
        return;
      }

      let nextTimestamp: number | undefined;
      let previousTop: HistoryEntry | undefined;
      let coalesce = false;
      evaluatingCallbackRevision = changeSet.revision;
      try {
        nextTimestamp = readTimestamp(changeSet);
        if (disposed) return;
        previousTop = undoEntries.at(-1);
        const previousCoalesce = previousTop?.coalesce;
        if (
          activeGroupDepth === groupDepthBefore &&
          config.shouldCoalesce !== undefined &&
          previousTop !== undefined &&
          previousCoalesce !== undefined &&
          nextTimestamp !== undefined
        ) {
          const coalesceContext: HistoryCoalesceContext = Object.freeze({
            previous: previousCoalesce.lastChangeSet,
            next: changeSet,
            previousTimestamp: previousCoalesce.lastTimestamp,
            nextTimestamp,
            elapsedMs: nextTimestamp - previousCoalesce.lastTimestamp,
          });
          coalesce = evaluateShouldCoalesce(config.shouldCoalesce, coalesceContext);
          if (disposed) return;
        }
      } finally {
        evaluatingCallbackRevision = undefined;
      }

      const sealedAtRevision = pendingSealRevisions.delete(changeSet.revision);
      const groupOpenedDuringEval = activeGroupDepth > groupDepthBefore;
      const nextCoalesce =
        nextTimestamp !== undefined && !groupOpenedDuringEval && !sealedAtRevision
          ? Object.freeze({ lastChangeSet: changeSet, lastTimestamp: nextTimestamp })
          : undefined;

      clearRedoEntries();
      if (
        coalesce &&
        !groupOpenedDuringEval &&
        previousTop !== undefined &&
        previousTop.coalesce !== undefined &&
        undoEntries.at(-1) === previousTop
      ) {
        const foldResult = foldIntoHistoryEntry(previousTop, changeSet, nextCoalesce);
        if (foldResult !== 'non-adjacent') {
          if (foldResult === 'net-zero') popUndoEntry();
          else {
            accountTop(previousTop);
            if (sealedAtRevision) sealHistoryEntry(previousTop);
          }
          return;
        }
      }

      const entry = createHistoryEntry(changeSet, nextCoalesce);
      if (sealedAtRevision) sealHistoryEntry(entry);
      if (previousTop) sealHistoryEntry(previousTop);
      pushUndoEntry(entry);
    };

    if (!disposed) {
      unsubscribe = kernel.observeCommits((commit) => {
        if (disposed) return;
        if (commit.changeSet.beforeRevision !== observedRevision) {
          throw new HistoryError(
            'CONTRACT_VIOLATION',
            `History expected Commit after revision ${observedRevision}, received ${commit.changeSet.beforeRevision}.`,
            Object.freeze({
              expectedBeforeRevision: observedRevision,
              actualBeforeRevision: commit.changeSet.beforeRevision,
            }),
          );
        }
        const operation = pendingOperation;
        const operationState = operation?.state;
        const matchesOperation =
          operation !== undefined &&
          operationState !== undefined &&
          (operationState.phase === 'transacting' ||
            (operationState.phase === 'committed' && operationState.expectedCommit === commit));
        if (matchesOperation) {
          observedRevision = commit.changeSet.revision;
          pendingSealRevisions.delete(observedRevision);
          pruneEndedGroupSpans(observedRevision);
          operation.state =
            operationState.phase === 'committed'
              ? { phase: 'observed', expectedCommit: operationState.expectedCommit, observedCommit: commit }
              : { phase: 'observed-before-return', observedCommit: commit };
          if (operation.kind === 'baseline') {
            clearEntries();
            cleanDepth = 0;
            for (const span of groupSpans) span.entry = undefined;
          } else if (operation.direction === 'undo') {
            popUndoEntry();
            sealHistoryEntry(operation.entry);
            redoEntries.push(operation.entry);
            const nextTop = undoEntries.at(-1);
            if (nextTop) sealHistoryEntry(nextTop);
          } else {
            redoEntries.pop();
            sealHistoryEntry(operation.entry);
            undoEntries.push(operation.entry);
            undoWeight += operation.entry.weight;
          }
          applyPendingSavepoint(observedRevision);
          queueMicrotask(() => {
            if (pendingOperation === operation) pendingOperation = undefined;
            if (operation.state.phase === 'abandoned') return;
            if (
              operation.state.phase !== 'observed' ||
              operation.state.expectedCommit !== operation.state.observedCommit
            ) {
              operation.fail(
                new HistoryError(
                  'CONTRACT_VIOLATION',
                  'History observed a different Commit while executing its Command.',
                  Object.freeze({ commandId: operation.commandId }),
                ),
              );
              return;
            }
            operation.complete(commit);
          });
        } else {
          recordCommit(commit);
          // A weight callback can seal this revision after the merge decision.
          if (weigh && pendingSealRevisions.delete(commit.changeSet.revision)) {
            const top = undoEntries.at(-1);
            if (top) sealHistoryEntry(top);
          }
          if (disposed) return;
          observedRevision = commit.changeSet.revision;
          applyPendingSavepoint(observedRevision);
        }
        if (observedRevision === kernel.read().snapshot.revision) publishSnapshot();
      });
    }

    const assertCanExecute = (commandId: string, signal: AbortSignal): void => {
      assertActive();
      signal.throwIfAborted();
      if (pendingOperation) {
        throw new HistoryError(
          'HISTORY_BUSY',
          'Another History Command is still in progress.',
          Object.freeze({ activeCommandId: pendingOperation.commandId, requestedCommandId: commandId }),
        );
      }
      if (activeGroupDepth > 0) {
        throw new HistoryError(
          'HISTORY_GROUP_ACTIVE',
          'Cannot execute History Command while a History Group is active.',
          Object.freeze({ activeGroupDepth, requestedCommandId: commandId }),
        );
      }
      const kernelRevision = kernel.read().snapshot.revision;
      if (observedRevision !== kernelRevision) {
        throw new HistoryError(
          'HISTORY_NOT_CAUGHT_UP',
          'History has not observed the current Kernel revision.',
          Object.freeze({ observedRevision, kernelRevision }),
        );
      }
    };

    const acceptCommittedOperation = (pending: PendingReplay | PendingBaseline, commit: CanvasCommit): void => {
      if (pending.state.phase === 'transacting') {
        pending.state = { phase: 'committed', expectedCommit: commit };
      } else if (pending.state.phase === 'observed-before-return') {
        pending.state = {
          phase: 'observed',
          expectedCommit: commit,
          observedCommit: pending.state.observedCommit,
        };
      } else {
        throw new HistoryError(
          'CONTRACT_VIOLATION',
          `History Command entered unexpected phase "${pending.state.phase}" before Transaction return.`,
          Object.freeze({ commandId: pending.commandId, phase: pending.state.phase }),
        );
      }
      completeCommittedOperationAfterClose();
    };

    const replay = (direction: 'undo' | 'redo', commandId: string, signal: AbortSignal): Promise<CanvasCommit> => {
      assertCanExecute(commandId, signal);
      const entries = direction === 'undo' ? undoEntries : redoEntries;
      const entry = entries.at(-1);
      if (!entry) {
        if (direction === 'redo') {
          throw new HistoryError('REDO_EMPTY', 'No History Entry is available to redo.');
        }
        throw new HistoryError('UNDO_EMPTY', 'No History Entry is available to undo.');
      }
      const pending: PendingReplay = {
        ...createPendingCommit<CanvasCommit>(commandId),
        kind: 'replay',
        direction,
        entry,
      };
      pendingOperation = pending;
      try {
        const replayChangeSet = getReplayChangeSet(entry);
        const commit = kernel.transact(
          (transaction) => transaction.applyChangeSet(replayChangeSet, direction === 'undo' ? 'reverse' : 'forward'),
          { origin: 'history', commandId },
        );
        if (!commit) {
          throw new HistoryError(
            'CONTRACT_VIOLATION',
            `${direction} replay did not produce a Canvas Commit.`,
            Object.freeze({ commandId, direction }),
          );
        }
        acceptCommittedOperation(pending, commit);
        return pending.completion;
      } catch (error) {
        pending.state = { phase: 'abandoned' };
        if (pendingOperation === pending) pendingOperation = undefined;
        throw error;
      }
    };

    if (!disposed) {
      undoRegistration = commands.register(undoCommand, (_input, execution): Promise<CanvasCommit> => {
        return replay('undo', execution.commandId, execution.signal);
      });
    }
    if (!disposed) {
      redoRegistration = commands.register(redoCommand, (_input, execution): Promise<CanvasCommit> => {
        return replay('redo', execution.commandId, execution.signal);
      });
    }
    if (!disposed) {
      baselineRegistration = commands.register(
        establishHistoryBaselineCommand,
        (update: (transaction: TransactionContext) => void, execution): Promise<CanvasCommit | null> => {
          assertCanExecute(execution.commandId, execution.signal);
          const pending: PendingBaseline = {
            ...createPendingCommit<CanvasCommit | null>(execution.commandId),
            kind: 'baseline',
          };
          pendingOperation = pending;
          try {
            const commit = kernel.transact(update, { origin: 'history', commandId: execution.commandId });
            if (commit) {
              acceptCommittedOperation(pending, commit);
            } else {
              if (pending.state.phase !== 'transacting') {
                throw new HistoryError(
                  'CONTRACT_VIOLATION',
                  `History Command entered unexpected phase "${pending.state.phase}" before Transaction return.`,
                  Object.freeze({ commandId: execution.commandId, phase: pending.state.phase }),
                );
              }
              clearEntries();
              cleanDepth = 0;
              pendingSavepointRevision = undefined;
              for (const span of groupSpans) span.entry = undefined;
              pending.state = { phase: 'unchanged' };
              if (!disposed) publishSnapshot();
              queueMicrotask(() => {
                if (pendingOperation === pending) pendingOperation = undefined;
                pending.complete(null);
              });
            }
            return pending.completion;
          } catch (error) {
            pending.state = { phase: 'abandoned' };
            if (pendingOperation === pending) pendingOperation = undefined;
            throw error;
          }
        },
      );
    }

    const service: HistoryService = Object.freeze({
      getSnapshot() {
        assertActive();
        return snapshot;
      },
      subscribe(listener: () => void): () => void {
        assertActive();
        const subscription: SubscriptionRegistration = {
          listener,
          active: true,
          notifiedSnapshot: snapshot,
        };
        subscriptions.add(subscription);
        return () => {
          if (!subscription.active) return;
          subscription.active = false;
          subscriptions.delete(subscription);
        };
      },
    });
    const groupService: HistoryGroupService = Object.freeze({
      begin(options?: HistoryGroupOptions): HistoryGroup {
        assertActive();
        const mergeRevision = captureHistoryGroupMergeRevision(options);
        activeGroupDepth += 1;
        if (activeGroupDepth === 1) {
          const span: HistoryGroupSpan = {
            startRevision: kernel.read().snapshot.revision,
            mergeRevision,
            keepMergeableOnClose: mergeRevision !== undefined,
            endRevision: undefined,
            entry: undefined,
          };
          activeGroupSpan = span;
          groupSpans.push(span);
        }
        let handleClosed = false;
        return Object.freeze({
          close(): void {
            if (handleClosed) return;
            handleClosed = true;
            if (disposed) return;
            activeGroupDepth -= 1;
            if (activeGroupDepth === 0 && activeGroupSpan !== undefined) {
              const span = activeGroupSpan;
              activeGroupSpan = undefined;
              const endRevision = kernel.read().snapshot.revision;
              span.endRevision = endRevision;
              if (endRevision === span.startRevision || endRevision <= observedRevision) {
                if (span.entry && !span.keepMergeableOnClose) sealHistoryEntry(span.entry);
                removeGroupSpan(span);
              }
            }
          },
        });
      },
      seal(): void {
        assertActive();
        const currentRevision = kernel.read().snapshot.revision;
        if (observedRevision === currentRevision) {
          const top = undoEntries.at(-1);
          if (top) sealHistoryEntry(top);
          return;
        }
        if (evaluatingCallbackRevision === currentRevision) {
          const top = undoEntries.at(-1);
          if (top) sealHistoryEntry(top);
        }
        pendingSealRevisions.add(currentRevision);
      },
    });
    const savepointService: HistorySavepointService = Object.freeze({
      markSaved(): void {
        assertActive();
        const currentRevision = kernel.read().snapshot.revision;
        if (observedRevision === currentRevision) {
          applySavepointAtCurrentTop();
          publishSnapshot();
          return;
        }
        pendingSavepointRevision = currentRevision;
      },
    });
    return { history: service, group: groupService, savepoint: savepointService };
  },
});

function captureHistoryGroupMergeRevision(options: HistoryGroupOptions | undefined): number | undefined {
  if (options === undefined) return undefined;
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    throw new HistoryError('INVALID_CONFIG', 'History Group options must be an object.');
  }
  for (const key of Reflect.ownKeys(options)) {
    if (key !== 'mergeRevision') {
      throw new HistoryError('INVALID_CONFIG', 'History Group options contains an unknown field.', {
        field: typeof key === 'string' ? key : '[symbol]',
      });
    }
  }
  const rawMergeRevision: unknown = Reflect.get(options, 'mergeRevision');
  if (rawMergeRevision === undefined) return undefined;
  if (typeof rawMergeRevision !== 'number' || !Number.isSafeInteger(rawMergeRevision) || rawMergeRevision < 0) {
    throw new HistoryError('INVALID_CONFIG', 'History Group mergeRevision must be a non-negative safe integer.', {
      field: 'mergeRevision',
    });
  }
  return rawMergeRevision;
}

function createSnapshot(undoCount: number, redoCount: number, isDirty: boolean): HistorySnapshot {
  return Object.freeze({
    canUndo: undoCount > 0,
    canRedo: redoCount > 0,
    undoCount,
    redoCount,
    isDirty,
  });
}

function createPendingCommit<Result>(commandId: string): PendingCommit<Result> {
  let complete!: (commit: Result) => void;
  let fail!: (error: unknown) => void;
  const completion = new Promise<Result>((resolve, reject) => {
    complete = resolve;
    fail = reject;
  });
  return { commandId, completion, complete, fail, state: { phase: 'transacting' } };
}
