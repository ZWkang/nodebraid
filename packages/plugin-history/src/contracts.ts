import type { ChangeSet } from '@nodebraid/kernel';

export interface HistorySnapshot {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

export interface HistoryService {
  getSnapshot(): HistorySnapshot;
  subscribe(listener: () => void): () => void;
}

export interface HistoryCoalesceContext {
  readonly previous: ChangeSet;
  readonly next: ChangeSet;
  readonly previousTimestamp: number;
  readonly nextTimestamp: number;
  readonly elapsedMs: number;
}

export interface HistoryConfig {
  readonly maxEntries?: number;
  readonly shouldCoalesce?: (context: HistoryCoalesceContext) => boolean;
  readonly now?: () => number;
}

export interface HistoryGroup {
  close(): void;
}

export interface HistoryGroupService {
  begin(): HistoryGroup;
  seal(): void;
}
