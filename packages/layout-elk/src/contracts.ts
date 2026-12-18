export type ElkLayoutAlgorithm = 'layered' | 'stress';
export type ElkLayoutDirection = 'UP' | 'DOWN' | 'LEFT' | 'RIGHT';
export type ElkHierarchyHandling = 'INCLUDE_CHILDREN' | 'SEPARATE_CHILDREN' | 'INHERIT';
export type ElkPortConstraints = 'UNDEFINED' | 'FREE' | 'FIXED_SIDE' | 'FIXED_ORDER' | 'FIXED_RATIO' | 'FIXED_POS';
export type ElkEdgeRouting = 'UNDEFINED' | 'POLYLINE' | 'ORTHOGONAL' | 'SPLINES';

export interface ElkContainerPadding {
  readonly top?: number;
  readonly right?: number;
  readonly bottom?: number;
  readonly left?: number;
}

export interface ElkLayoutConfig {
  readonly algorithm?: ElkLayoutAlgorithm;
  readonly direction?: ElkLayoutDirection;
  readonly nodeSpacing?: number;
  readonly layerSpacing?: number;
  readonly padding?: number;
  /**
   * Safe integer seed; omitted values and zero use the fixed default seed 1.
   * Nonzero signed 32-bit integers are passed through unchanged, and safe integers
   * outside signed 32-bit range are deterministically folded into a nonzero signed 32-bit integer.
   */
  readonly randomSeed?: number;
  readonly hierarchyHandling?: ElkHierarchyHandling;
  readonly portConstraints?: ElkPortConstraints;
  readonly edgeRouting?: ElkEdgeRouting;
  readonly containerPadding?: number | ElkContainerPadding;
  readonly emitWaypoints?: boolean;
}

export interface ElkWorkerLike {
  get onmessage(): unknown;
  set onmessage(handler: ((event: { readonly data: unknown }) => void) | null);
  postMessage(message: unknown): void;
  terminate(): void;
  addEventListener?(type: 'error', listener: (event: unknown) => void): void;
  removeEventListener?(type: 'error', listener: (event: unknown) => void): void;
}

export interface ElkPortLike {
  readonly id: string;
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
  readonly layoutOptions?: Readonly<Record<string, string>>;
}

export interface ElkEdgeSectionLike {
  readonly id?: string;
  readonly startPoint: { readonly x: number; readonly y: number };
  readonly endPoint: { readonly x: number; readonly y: number };
  readonly bendPoints?: readonly { readonly x: number; readonly y: number }[];
}

export interface ElkEdgeLike {
  readonly id: string;
  readonly sources: readonly string[];
  readonly targets: readonly string[];
  readonly container?: string;
  readonly sections?: readonly ElkEdgeSectionLike[];
}

export interface ElkGraphLike {
  readonly id: string;
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
  readonly layoutOptions?: Readonly<Record<string, string>>;
  readonly children?: readonly ElkGraphLike[];
  readonly ports?: readonly ElkPortLike[];
  readonly edges?: readonly ElkEdgeLike[];
}

export interface ElkInstanceLike {
  layout(graph: ElkGraphLike): Promise<ElkGraphLike>;
  terminateWorker?(): void;
}

export interface ElkLayoutEngineOptions {
  readonly id?: string;
  readonly workerFactory?: () => ElkWorkerLike;
  readonly elkFactory?: () => ElkInstanceLike | PromiseLike<ElkInstanceLike>;
}
