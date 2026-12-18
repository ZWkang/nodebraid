import { test } from 'bun:test';

import type { InteractionProjection } from '@nodebraid/interaction-api';
import type { ScreenPoint as SessionScreenPoint, SessionSnapshot } from '@nodebraid/session-api';

import type {
  CanvasRenderer,
  ContextMenuInput,
  DoubleClickInput,
  HitResult,
  InputDisposition,
  KeyboardInput,
  PointerLeaveInput,
  RendererCursor,
  RendererDocumentUpdate,
  RendererFactory,
  RendererInput,
  ScreenPoint,
} from '../src';

test('keeps Renderer construction and updates strongly typed', () => {
  const verifyTypes = (
    renderer: CanvasRenderer,
    update: RendererDocumentUpdate,
    snapshot: SessionSnapshot,
    factory: RendererFactory<{ target: string }>,
    input: RendererInput,
    cursor: RendererCursor,
  ) => {
    renderer.updateDocument(update);
    renderer.updateSession(snapshot);
    const interaction: InteractionProjection = { type: 'node-drag', nodes: [] };
    renderer.updateInteraction(interaction);
    renderer.updateInteraction(null);
    const screenPoint: ScreenPoint = { x: 0, y: 0 };
    const sessionScreenPoint: SessionScreenPoint = screenPoint;
    const hit: HitResult | null = renderer.hitTest(sessionScreenPoint);
    if (hit?.type === 'edge-endpoint') {
      const endpoint: 'source' | 'target' = hit.endpoint;
      void endpoint;
    }
    renderer.setCursor?.(cursor);
    const minimalRenderer: CanvasRenderer = {
      updateDocument() {},
      updateSession() {},
      updateInteraction() {},
      subscribeInput: () => () => {},
      hitTest: () => null,
      capturePointer() {},
      releasePointer() {},
      focus() {},
      dispose: async () => {},
    };
    void minimalRenderer;
    if (input.type === 'pointer.leave') {
      const leave: PointerLeaveInput = input;
      void leave.pointerId;
    } else if (input.type === 'double-click') {
      const dbl: DoubleClickInput = input;
      void dbl.button;
    } else if (input.type === 'context-menu') {
      const menu: ContextMenuInput = input;
      void menu.screenPoint;
    } else if (input.type === 'key.down' || input.type === 'key.up') {
      const keyboard: KeyboardInput = input;
      const composing: boolean | undefined = keyboard.isComposing;
      void composing;
    }
    const created: CanvasRenderer | PromiseLike<CanvasRenderer> = factory({ target: 'surface' });
    renderer.subscribeInput(
      (received): InputDisposition | void => {
        void received;
        return input === received ? { defaultAction: 'prevent' } : undefined;
      },
      (received): InputDisposition | void => (input === received ? { defaultAction: 'prevent' } : undefined),
    );
    // @ts-expect-error Renderer has no universal mount target.
    renderer.mount(document.body);
    // @ts-expect-error Session updates require the shared Session Snapshot contract.
    renderer.updateSession({ selection: { nodeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
    // @ts-expect-error Cursor values are restricted to the narrow RendererCursor union.
    renderer.setCursor?.('wait');
    return created;
  };
  void verifyTypes;
});
