import type { PluginDiagnostics } from '@nodebraid/diagnostics';
import type { CanvasNode, Size } from '@nodebraid/kernel';
import type { KernelService } from '@nodebraid/plugin-kernel';
import type { RendererService } from '@nodebraid/plugin-renderer';
import type { SessionService, Viewport } from '@nodebraid/plugin-session';
import type { InputDisposition, RendererInput } from '@nodebraid/renderer-api';

import type { EffectiveInteractionConfig } from './contracts';
import { interactionDiagnosticEvents } from './diagnostic-events';

const preventDefaultDisposition: InputDisposition = Object.freeze({ defaultAction: 'prevent' });

/** @internal */
export type ZoomShortcutAction = 'zoom-in' | 'zoom-out' | 'zoom-reset' | 'fit-view';

/** @internal Matches standard viewport zoom shortcuts (`Mod+=`/`+`, `Mod+-`, `Mod+0`, `Mod+1`). */
export function matchZoomShortcutAction(input: RendererInput): ZoomShortcutAction | undefined {
  if (input.type !== 'key.down' || input.isComposing === true) return undefined;
  const { alt, control, meta, shift } = input.modifiers;
  if (alt || control === meta) return undefined;
  if (input.code === 'Equal' || (input.code === 'NumpadAdd' && !shift) || input.key === '+' || input.key === '=') {
    return 'zoom-in';
  }
  if (!shift && (input.code === 'Minus' || input.code === 'NumpadSubtract' || input.key === '-')) {
    return 'zoom-out';
  }
  if (!shift && (input.code === 'Digit0' || input.code === 'Numpad0')) {
    return 'zoom-reset';
  }
  if (!shift && (input.code === 'Digit1' || input.code === 'Numpad1')) {
    return 'fit-view';
  }
  return undefined;
}

/** @internal Computes a viewport zoomed around the target center while preserving the centered world point. */
export function computeCenterZoomViewport(
  current: Viewport,
  targetSize: Size,
  requestedZoom: number,
  minZoom: number,
  maxZoom: number,
): Viewport {
  const zoom = Math.max(minZoom, Math.min(maxZoom, requestedZoom));
  const hasSize =
    Number.isFinite(targetSize.width) &&
    Number.isFinite(targetSize.height) &&
    targetSize.width > 0 &&
    targetSize.height > 0;
  const anchorX = hasSize ? targetSize.width / 2 : 0;
  const anchorY = hasSize ? targetSize.height / 2 : 0;
  const worldX = (anchorX - current.x) / current.zoom;
  const worldY = (anchorY - current.y) / current.zoom;
  const x = normalizeZero(anchorX - worldX * zoom);
  const y = normalizeZero(anchorY - worldY * zoom);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(zoom) || zoom <= 0) {
    return current;
  }
  return { x, y, zoom };
}

/** @internal Computes a viewport that frames all committed Nodes within `targetSize` with `fitPadding`. */
export function computeFitViewViewport(
  nodes: readonly CanvasNode[],
  targetSize: Size,
  minZoom: number,
  maxZoom: number,
  fitPadding: number,
): Viewport | null {
  if (
    nodes.length === 0 ||
    !Number.isFinite(targetSize.width) ||
    !Number.isFinite(targetSize.height) ||
    targetSize.width <= 0 ||
    targetSize.height <= 0
  ) {
    return null;
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const node of nodes) {
    const x = node.position.x;
    const y = node.position.y;
    const right = x + (node.size?.width ?? 0);
    const bottom = y + (node.size?.height ?? 0);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(right) || !Number.isFinite(bottom)) {
      return null;
    }
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (right > maxX) maxX = right;
    if (bottom > maxY) maxY = bottom;
  }
  const width = maxX - minX;
  const height = maxY - minY;
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;

  const minDimension = Math.min(targetSize.width, targetSize.height);
  const padding = fitPadding * 2 < minDimension ? fitPadding : Math.max(0, Math.floor((minDimension - 1) / 2));
  const availableWidth = targetSize.width - padding * 2;
  const availableHeight = targetSize.height - padding * 2;
  if (availableWidth <= 0 || availableHeight <= 0) return null;

  const rawZoom =
    width === 0 && height === 0
      ? Math.min(1, maxZoom)
      : Math.min(
          width > 0 ? availableWidth / width : Number.POSITIVE_INFINITY,
          height > 0 ? availableHeight / height : Number.POSITIVE_INFINITY,
        );
  const zoom = Math.max(minZoom, Math.min(maxZoom, rawZoom));
  const x = normalizeZero((targetSize.width - width * zoom) / 2 - minX * zoom);
  const y = normalizeZero((targetSize.height - height * zoom) / 2 - minY * zoom);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(zoom) || zoom <= 0) return null;
  return { x, y, zoom };
}

/** @internal */
export function decideZoomShortcutDisposition(options: {
  readonly config: EffectiveInteractionConfig['zoomShortcuts'];
  readonly input: RendererInput;
}): InputDisposition | undefined {
  if (!options.config.enabled) return undefined;
  return matchZoomShortcutAction(options.input) !== undefined ? preventDefaultDisposition : undefined;
}

/** @internal */
export function handleZoomShortcutInput(options: {
  readonly config: EffectiveInteractionConfig['zoomShortcuts'];
  readonly minZoom: number;
  readonly maxZoom: number;
  readonly kernel: KernelService;
  readonly renderer: RendererService;
  readonly session: SessionService;
  readonly diagnostics: PluginDiagnostics;
  readonly activeGestureType: string | undefined;
  readonly input: RendererInput;
}): InputDisposition | undefined {
  const { config, minZoom, maxZoom, kernel, renderer, session, diagnostics, activeGestureType, input } = options;
  if (!config.enabled) return undefined;
  const action = matchZoomShortcutAction(input);
  if (action === undefined) return undefined;

  if (activeGestureType !== undefined) {
    diagnostics.emit({
      name: interactionDiagnosticEvents.inputRejected,
      level: 'info',
      attributes: {
        inputType: 'key.down',
        gestureType: activeGestureType,
        reason: 'active-gesture',
      },
    });
    return preventDefaultDisposition;
  }
  if (input.type === 'key.down' && input.repeat && (action === 'zoom-reset' || action === 'fit-view')) {
    diagnostics.emit({
      name: interactionDiagnosticEvents.inputRejected,
      level: 'info',
      attributes: {
        inputType: 'key.down',
        reason: 'repeat',
      },
    });
    return preventDefaultDisposition;
  }

  const current = session.getSnapshot().viewport;
  const targetSize = renderer.getProjectionSnapshot().targetSize;
  let next: Viewport | null;
  switch (action) {
    case 'zoom-in':
      next = computeCenterZoomViewport(current, targetSize, current.zoom * config.zoomStep, minZoom, maxZoom);
      break;
    case 'zoom-out':
      next = computeCenterZoomViewport(current, targetSize, current.zoom / config.zoomStep, minZoom, maxZoom);
      break;
    case 'zoom-reset':
      next = computeCenterZoomViewport(current, targetSize, 1, minZoom, maxZoom);
      break;
    case 'fit-view':
      next = computeFitViewViewport(kernel.read().snapshot.nodes, targetSize, minZoom, maxZoom, config.fitPadding);
      break;
  }
  if (next !== null && (next.x !== current.x || next.y !== current.y || next.zoom !== current.zoom)) {
    session.setViewport(next);
  }
  return preventDefaultDisposition;
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}
