import type { Point, Size } from '@nodebraid/kernel';

import type { AutoPanConfig } from './contracts';

/** @internal */
export interface AutoPanVelocity {
  readonly vx: number;
  readonly vy: number;
}

/** @internal */
export interface AutoPanController {
  start(): void;
  stop(): void;
}

const MAX_FRAME_DELTA_MS = 50;
const FALLBACK_FRAME_INTERVAL_MS = 16;

interface FrameGlobal {
  readonly requestAnimationFrame?: (callback: () => void) => number;
  readonly cancelAnimationFrame?: (handle: number) => void;
}

/** @internal */
export function computeAutoPanVelocity(
  screenPoint: Point,
  targetSize: Size,
  config: Required<AutoPanConfig>,
): AutoPanVelocity {
  if (
    !config.enabled ||
    !Number.isFinite(targetSize.width) ||
    !Number.isFinite(targetSize.height) ||
    targetSize.width <= 0 ||
    targetSize.height <= 0 ||
    !Number.isFinite(screenPoint.x) ||
    !Number.isFinite(screenPoint.y)
  ) {
    return { vx: 0, vy: 0 };
  }
  return {
    vx: axisVelocity(screenPoint.x, targetSize.width, config.edgeMargin, config.maxSpeed),
    vy: axisVelocity(screenPoint.y, targetSize.height, config.edgeMargin, config.maxSpeed),
  };
}

/** @internal */
export function createAutoPanController(onTick: (dtMs: number) => boolean): AutoPanController {
  let running = false;
  let frameToken = 0;
  let lastTimestamp = 0;
  let cancelFrame: (() => void) | undefined;

  const stop = (): void => {
    if (!running && !cancelFrame) return;
    running = false;
    frameToken += 1;
    const cancel = cancelFrame;
    cancelFrame = undefined;
    cancel?.();
  };

  const scheduleNext = (): void => {
    if (!running) return;
    const token = ++frameToken;
    let fired = false;
    let cancel: () => void;
    try {
      cancel = scheduleFrame(() => {
        if (fired || !running || token !== frameToken) return;
        fired = true;
        cancelFrame = undefined;
        const nowMs = readNow();
        const rawDelta = nowMs - lastTimestamp;
        lastTimestamp = nowMs;
        const dtMs = Number.isFinite(rawDelta) && rawDelta > 0 ? Math.min(MAX_FRAME_DELTA_MS, rawDelta) : 0;
        let keepGoing = false;
        try {
          keepGoing = onTick(dtMs);
        } catch (error) {
          stop();
          throw error;
        }
        if (keepGoing && running && token === frameToken) {
          scheduleNext();
        } else if (!keepGoing && running && token === frameToken) {
          stop();
        }
      });
    } catch (error) {
      running = false;
      throw error;
    }
    if (!fired && running && token === frameToken) {
      cancelFrame = cancel;
    } else if (!fired) {
      cancel();
    }
  };

  return {
    start(): void {
      if (running) return;
      running = true;
      lastTimestamp = readNow();
      scheduleNext();
    },
    stop,
  };
}

function axisVelocity(coord: number, extent: number, margin: number, maxSpeed: number): number {
  const effectiveMargin = Math.min(margin, extent / 2);
  if (effectiveMargin <= 0) return 0;
  if (coord < effectiveMargin) {
    const ratio = Math.min(1, (effectiveMargin - coord) / effectiveMargin);
    return ratio * maxSpeed;
  }
  const farStart = extent - effectiveMargin;
  if (coord > farStart) {
    const ratio = Math.min(1, (coord - farStart) / effectiveMargin);
    const speed = -ratio * maxSpeed;
    return speed === 0 ? 0 : speed;
  }
  return 0;
}

function readNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
}

function scheduleFrame(callback: () => void): () => void {
  const frameGlobal = globalThis as FrameGlobal;
  if (
    typeof frameGlobal.requestAnimationFrame === 'function' &&
    typeof frameGlobal.cancelAnimationFrame === 'function'
  ) {
    const requestFrame = frameGlobal.requestAnimationFrame.bind(globalThis);
    const cancelFrame = frameGlobal.cancelAnimationFrame.bind(globalThis);
    const frameId = requestFrame(() => callback());
    return () => cancelFrame(frameId);
  }
  const timerId = setTimeout(callback, FALLBACK_FRAME_INTERVAL_MS);
  return () => clearTimeout(timerId);
}
