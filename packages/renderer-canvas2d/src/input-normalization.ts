import { describeNonFiniteNumber, type DiagnosticAttributes } from '@nodebraid/diagnostics';
import {
  RendererError,
  type ContextMenuInput,
  type DoubleClickInput,
  type InputModifiers,
  type KeyboardInput,
  type PointerButton,
  type PointerInput,
  type PointerLeaveInput,
  type PointerType,
  type RendererCursor,
  type WheelInput,
} from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';

import type { Canvas2dDomEventPolicy } from './contracts';
import { screenToWorldAxis } from './hit-test';

/** @internal */
export function applyDomEventPolicy(event: Event, policy: Required<Canvas2dDomEventPolicy>): void {
  if (policy.preventDefault) event.preventDefault();
  if (policy.stopPropagation) event.stopPropagation();
}

function normalizePointPair(event: MouseEvent, target: HTMLElement, session: SessionSnapshot) {
  const bounds = target.getBoundingClientRect();
  const screenPoint = Object.freeze({
    x: event.clientX - bounds.left,
    y: event.clientY - bounds.top,
  });
  const viewport = session.viewport;
  const worldPoint = Object.freeze({
    x: screenToWorldAxis(screenPoint.x, viewport.x, viewport.zoom),
    y: screenToWorldAxis(screenPoint.y, viewport.y, viewport.zoom),
  });
  return { bounds, screenPoint, worldPoint };
}

/** @internal */
export function normalizePointerInput(
  event: PointerEvent,
  target: HTMLElement,
  session: SessionSnapshot,
  type = normalizePointerInputType(event.type),
): PointerInput {
  const { screenPoint, worldPoint } = normalizePointPair(event, target, session);
  return Object.freeze({
    type,
    pointerId: event.pointerId,
    pointerType: normalizePointerType(event.pointerType),
    screenPoint,
    worldPoint,
    button: type === 'pointer.move' || type === 'pointer.cancel' ? null : normalizePointerButton(event.button),
    pressedButtons: Object.freeze(normalizePressedButtons(event.buttons)),
    modifiers: normalizeInputModifiers(event),
  });
}

/** @internal */
export function normalizePointerLeaveInput(event: PointerEvent): PointerLeaveInput {
  return Object.freeze({
    type: 'pointer.leave',
    pointerId: event.pointerId,
    pointerType: normalizePointerType(event.pointerType),
  });
}

/** @internal */
export function normalizeDoubleClickInput(
  event: MouseEvent,
  target: HTMLElement,
  session: SessionSnapshot,
): DoubleClickInput | null {
  const button = normalizePointerButton(event.button);
  if (button === null) return null;
  const { screenPoint, worldPoint } = normalizePointPair(event, target, session);
  return Object.freeze({
    type: 'double-click',
    screenPoint,
    worldPoint,
    button,
    modifiers: normalizeInputModifiers(event),
  });
}

/** @internal */
export function normalizeContextMenuInput(
  event: MouseEvent,
  target: HTMLElement,
  session: SessionSnapshot,
): ContextMenuInput {
  const { screenPoint, worldPoint } = normalizePointPair(event, target, session);
  return Object.freeze({
    type: 'context-menu',
    screenPoint,
    worldPoint,
    modifiers: normalizeInputModifiers(event),
  });
}

const WHEEL_DOM_DELTA_LINE = 1;
const WHEEL_DOM_DELTA_PAGE = 2;

/** @internal */
export function normalizeWheelInput(event: WheelEvent, target: HTMLElement, session: SessionSnapshot): WheelInput {
  const { bounds, screenPoint, worldPoint } = normalizePointPair(event, target, session);
  const wheelEventCtor = target.ownerDocument?.defaultView?.WheelEvent;
  const deltaLine = wheelEventCtor?.DOM_DELTA_LINE ?? WHEEL_DOM_DELTA_LINE;
  const deltaPage = wheelEventCtor?.DOM_DELTA_PAGE ?? WHEEL_DOM_DELTA_PAGE;
  const factor = event.deltaMode === deltaLine ? 16 : event.deltaMode === deltaPage ? bounds.height : 1;
  return Object.freeze({
    type: 'wheel',
    screenPoint,
    worldPoint,
    deltaX: event.deltaX * factor,
    deltaY: event.deltaY * factor,
    modifiers: normalizeInputModifiers(event),
  });
}

/** @internal */
export function normalizeKeyboardInput(event: KeyboardEvent): KeyboardInput {
  return Object.freeze({
    type: event.type === 'keydown' ? 'key.down' : 'key.up',
    key: event.key,
    code: event.code,
    repeat: event.repeat,
    isComposing: Boolean(event.isComposing),
    modifiers: normalizeInputModifiers(event),
  });
}

function normalizePointerInputType(type: string): PointerInput['type'] {
  switch (type) {
    case 'pointerdown':
      return 'pointer.down';
    case 'pointermove':
      return 'pointer.move';
    case 'pointerup':
      return 'pointer.up';
    case 'pointercancel':
      return 'pointer.cancel';
    default:
      throw new Error(`Unsupported Pointer event type: ${type}`);
  }
}

function normalizePointerType(type: string): PointerType {
  return type === 'mouse' || type === 'pen' || type === 'touch' ? type : 'unknown';
}

function normalizePointerButton(button: number): PointerButton | null {
  return (
    (
      {
        0: 'primary',
        1: 'auxiliary',
        2: 'secondary',
        3: 'back',
        4: 'forward',
      } as const
    )[button as 0 | 1 | 2 | 3 | 4] ?? null
  );
}

function normalizePressedButtons(buttons: number): readonly PointerButton[] {
  const pressed: PointerButton[] = [];
  if ((buttons & 1) !== 0) pressed.push('primary');
  if ((buttons & 4) !== 0) pressed.push('auxiliary');
  if ((buttons & 2) !== 0) pressed.push('secondary');
  if ((buttons & 8) !== 0) pressed.push('back');
  if ((buttons & 16) !== 0) pressed.push('forward');
  return pressed;
}

function normalizeInputModifiers(event: MouseEvent | KeyboardEvent): InputModifiers {
  return Object.freeze({
    alt: event.altKey,
    control: event.ctrlKey,
    meta: event.metaKey,
    shift: event.shiftKey,
  });
}

/** @internal */
export function assertActivePointer(pointerId: number, activePointerIds: ReadonlySet<number>): void {
  if (Number.isSafeInteger(pointerId) && pointerId >= 0 && activePointerIds.has(pointerId)) return;
  const details: DiagnosticAttributes =
    typeof pointerId === 'number'
      ? Number.isFinite(pointerId)
        ? { pointerId }
        : { receivedNumber: describeNonFiniteNumber(pointerId) }
      : { receivedType: pointerId === null ? 'null' : typeof pointerId };
  throw new RendererError('INVALID_POINTER', 'Canvas 2D Renderer Pointer must be active.', details);
}

const VALID_RENDERER_CURSORS: Readonly<Record<RendererCursor, true>> = {
  default: true,
  pointer: true,
  grab: true,
  grabbing: true,
  crosshair: true,
  move: true,
  'not-allowed': true,
};

/** @internal */
export function assertValidRendererCursor(cursor: unknown): asserts cursor is RendererCursor {
  if (typeof cursor === 'string' && Object.hasOwn(VALID_RENDERER_CURSORS, cursor)) return;
  throw new RendererError('INVALID_CURSOR', 'Canvas 2D Renderer cursor must be a supported RendererCursor.', {
    receivedType: cursor === null ? 'null' : typeof cursor,
    ...(typeof cursor === 'string' ? { cursor } : {}),
  });
}

/** @internal */
export function releaseNativePointerCapture(
  target: HTMLElement,
  pointerId: number,
  capturedPointerIds: Set<number>,
): void {
  if (!capturedPointerIds.has(pointerId)) return;
  capturedPointerIds.delete(pointerId);
  try {
    if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
  } catch (error) {
    capturedPointerIds.add(pointerId);
    throw error;
  }
}
