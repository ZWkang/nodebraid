import { test } from 'bun:test';

import type { CanvasCommit, TransactionContext } from '@nodebraid/kernel';
import type { Command } from '@nodebraid/plugin-command';
import { createPluginHost } from '@nodebraid/runtime-cordis';

import {
  establishHistoryBaselineCommand,
  historyGroupService,
  historyPlugin,
  redoCommand,
  undoCommand,
  type HistoryCoalesceContext,
  type HistoryConfig,
  type HistoryGroup,
  type HistoryGroupService,
  type HistoryService,
  type HistorySnapshot,
} from '../src';

test('keeps the public History seam narrow and type-safe', () => {
  const verifyServiceTypes = (service: HistoryService, groupService: HistoryGroupService) => {
    const snapshot: HistorySnapshot = service.getSnapshot();
    service.subscribe(() => {});
    // @ts-expect-error History Snapshot is immutable.
    snapshot.canUndo = false;
    // @ts-expect-error Undo remains a Command rather than a Service method.
    service.undo();
    // @ts-expect-error Grouping stays on historyGroupService rather than HistoryService.
    service.begin();
    // @ts-expect-error Sealing stays on historyGroupService rather than HistoryService.
    service.seal();
    const group: HistoryGroup = groupService.begin();
    group.close();
    groupService.seal();
    const undo: Command<void, CanvasCommit> = undoCommand;
    const redo: Command<void, CanvasCommit> = redoCommand;
    const baseline: Command<(transaction: TransactionContext) => void, CanvasCommit | null> =
      establishHistoryBaselineCommand;
    // @ts-expect-error Establishing a baseline remains a Command rather than a Service method.
    service.establishBaseline();
    // @ts-expect-error Command input remains void.
    const wrongInput: Command<string, CanvasCommit> = undoCommand;
    void group;
    void historyGroupService;
    void undo;
    void redo;
    void baseline;
    void wrongInput;
  };
  const verifyPluginTypes = () => {
    const host = createPluginHost();
    const config: HistoryConfig = {
      maxEntries: 50,
      now: () => 0,
      shouldCoalesce: (context: HistoryCoalesceContext) => {
        // @ts-expect-error HistoryCoalesceContext is immutable.
        context.elapsedMs = 0;
        return context.elapsedMs <= 500;
      },
    };
    host.install(historyPlugin);
    host.install(historyPlugin, undefined);
    host.install(historyPlugin, {});
    host.install(historyPlugin, config);
    // @ts-expect-error Unknown HistoryConfig fields are rejected.
    host.install(historyPlugin, { unexpected: true });
    // @ts-expect-error maxEntries must be a number.
    host.install(historyPlugin, { maxEntries: '10' });
  };
  void verifyServiceTypes;
  void verifyPluginTypes;
});
