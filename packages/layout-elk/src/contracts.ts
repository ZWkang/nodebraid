export type ElkLayoutAlgorithm = 'layered' | 'stress';
export type ElkLayoutDirection = 'UP' | 'DOWN' | 'LEFT' | 'RIGHT';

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
}
