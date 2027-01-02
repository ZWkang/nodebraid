import type { CanvasCommit, ChangeSet, GraphChange } from '@nodebraid/kernel';

export interface HistorySnapshot {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly undoCount: number;
  readonly redoCount: number;
  readonly isDirty: boolean;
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
  /** FIFO budget for net changes. The newest entry is always retained intact. */
  readonly maxChanges?: number;
  /** Positive safe integer cost per net change, evaluated only with maxChanges. */
  readonly changeWeight?: (change: GraphChange) => number;
  readonly shouldCoalesce?: (context: HistoryCoalesceContext) => boolean;
  readonly shouldRecord?: (commit: CanvasCommit) => boolean;
  readonly now?: () => number;
}

export interface HistoryGroup {
  close(): void;
}

export interface HistoryGroupOptions {
  /**
   * When set, attempts to fold commits in this group into the current top unsealed
   * History Entry only if that entry last recorded this exact Kernel revision and no
   * intervening commit occurred.
   */
  readonly mergeRevision?: number;
}

export interface HistoryGroupService {
  begin(options?: HistoryGroupOptions): HistoryGroup;
  seal(): void;
}

export interface HistorySavepointService {
  markSaved(): void;
}
