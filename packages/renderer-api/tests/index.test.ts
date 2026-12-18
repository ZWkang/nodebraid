import { expect, test } from 'bun:test';

import { NodeBraidError } from '@nodebraid/diagnostics';
import { edgeId, nodeId } from '@nodebraid/kernel';

import {
  RendererError,
  type ContextMenuInput,
  type DecorationLayerInput,
  type DecorationLayerSnapshot,
  type DecorationSnapshot,
  type DoubleClickInput,
  type EdgeDecoration,
  type KeyboardInput,
  type NodeDecoration,
  type OverlayAnchorTarget,
  type OverlayGeometry,
  type PointerLeaveInput,
  type RendererCursor,
  type RendererInput,
  type RendererProjectionSnapshot,
  type ScreenRect,
  type WorldDecoration,
} from '../src';

test('publishes backend-neutral Renderer Input values', () => {
  const pointerDown: RendererInput = {
    type: 'pointer.down',
    pointerId: 1,
    pointerType: 'mouse',
    screenPoint: { x: 10, y: 20 },
    worldPoint: { x: 5, y: 10 },
    button: 'primary',
    pressedButtons: ['primary'],
    modifiers: { alt: false, control: false, meta: false, shift: true },
  };
  const pointerLeave: PointerLeaveInput = {
    type: 'pointer.leave',
    pointerId: 1,
    pointerType: 'mouse',
  };
  const doubleClick: DoubleClickInput = {
    type: 'double-click',
    screenPoint: { x: 10, y: 20 },
    worldPoint: { x: 5, y: 10 },
    button: 'primary',
    modifiers: { alt: false, control: false, meta: false, shift: false },
  };
  const contextMenu: ContextMenuInput = {
    type: 'context-menu',
    screenPoint: { x: 10, y: 20 },
    worldPoint: { x: 5, y: 10 },
    modifiers: { alt: false, control: false, meta: false, shift: false },
  };
  const composingKey: KeyboardInput = {
    type: 'key.down',
    key: 'Process',
    code: 'KeyA',
    repeat: false,
    isComposing: true,
    modifiers: { alt: false, control: false, meta: false, shift: false },
  };
  const legacyKey: KeyboardInput = {
    type: 'key.up',
    key: 'a',
    code: 'KeyA',
    repeat: false,
    modifiers: { alt: false, control: false, meta: false, shift: false },
  };
  const inputs: readonly RendererInput[] = [
    pointerDown,
    pointerLeave,
    doubleClick,
    contextMenu,
    composingKey,
    legacyKey,
  ];
  const cursors: readonly RendererCursor[] = [
    'default',
    'pointer',
    'grab',
    'grabbing',
    'crosshair',
    'move',
    'not-allowed',
  ];

  expect(inputs.map((entry) => entry.type)).toEqual([
    'pointer.down',
    'pointer.leave',
    'double-click',
    'context-menu',
    'key.down',
    'key.up',
  ]);
  expect(composingKey.isComposing).toBeTrue();
  expect(legacyKey.isComposing).toBeUndefined();
  expect(cursors).toHaveLength(7);
});

test('publishes backend-neutral Renderer Projection and Overlay Geometry value contracts', () => {
  const snapshot: RendererProjectionSnapshot = {
    viewport: { x: 24, y: -16, zoom: 1.5 },
    targetSize: { width: 960, height: 640 },
    visibleWorldRect: { x: -16, y: 10, width: 640, height: 426 },
    documentRevision: 3,
    interactive: true,
  };
  const targets: readonly OverlayAnchorTarget[] = [
    { type: 'node', nodeId: nodeId('n1') },
    { type: 'edge-label', edgeId: edgeId('e1') },
    { type: 'port', nodeId: nodeId('n1'), portId: 'output' },
  ];
  const screenRect: ScreenRect = { x: 40, y: 60, width: 160, height: 88 };
  const geometry: OverlayGeometry = {
    worldRect: { x: 10, y: 20, width: 160, height: 88 },
    screenRect,
    worldPoint: { x: 90, y: 64 },
    screenPoint: { x: 120, y: 104 },
    visible: true,
  };

  expect(snapshot.interactive).toBe(true);
  expect(targets.map((target) => target.type)).toEqual(['node', 'edge-label', 'port']);
  expect(geometry.visible).toBe(true);
});

test('identifies Renderer contract failures structurally', () => {
  const error = new RendererError('DOCUMENT_OUT_OF_SYNC', 'Renderer Commit is not contiguous.', {
    expectedRevision: 2,
    receivedRevision: 4,
  });
  const cursorError = new RendererError('INVALID_CURSOR', 'Unsupported Renderer cursor.', {
    cursor: 'wait',
  });
  const subscriberError = new RendererError('INVALID_PROJECTION_SUBSCRIBER', 'Projection listener must be a function.');
  const targetError = new RendererError('INVALID_OVERLAY_TARGET', 'Overlay Anchor Target is invalid.');
  const decorationError = new RendererError('INVALID_DECORATION_SNAPSHOT', 'Decoration Snapshot is invalid.');

  expect(error).toBeInstanceOf(NodeBraidError);
  expect(error).toMatchObject({
    domain: 'renderer',
    code: 'DOCUMENT_OUT_OF_SYNC',
    details: { expectedRevision: 2, receivedRevision: 4 },
  });
  expect(Object.isFrozen(error.details)).toBeTrue();
  expect(cursorError).toMatchObject({
    domain: 'renderer',
    code: 'INVALID_CURSOR',
    details: { cursor: 'wait' },
  });
  expect(subscriberError.code).toBe('INVALID_PROJECTION_SUBSCRIBER');
  expect(targetError.code).toBe('INVALID_OVERLAY_TARGET');
  expect(decorationError.code).toBe('INVALID_DECORATION_SNAPSHOT');
});

test('publishes backend-neutral runtime Decoration value contracts', () => {
  const nodeDecoration: NodeDecoration = {
    nodeId: nodeId('n1'),
    status: 'running',
    className: 'exec-active',
    highlightColor: '#22c55e',
    badge: '2',
  };
  const edgeDecoration: EdgeDecoration = {
    edgeId: edgeId('e1'),
    status: 'active',
    className: 'edge-flow',
    highlightColor: '#3b82f6',
    animated: true,
  };
  const worldDecorations: readonly WorldDecoration[] = [
    { id: 'cursor-alice', position: { x: 120, y: 80 }, kind: 'cursor', label: 'Alice', color: '#f97316' },
    { id: 'badge-warn', position: { x: 240, y: 160 }, kind: 'badge', label: 'Warning', color: '#eab308' },
  ];
  const input: DecorationLayerInput = {
    nodes: [nodeDecoration],
    edges: [edgeDecoration],
    world: worldDecorations,
  };
  const layer: DecorationLayerSnapshot = {
    layerId: 'execution',
    nodes: input.nodes ?? [],
    edges: input.edges ?? [],
    world: input.world ?? [],
  };
  const snapshot: DecorationSnapshot = {
    revision: 1,
    layers: [layer],
  };

  expect(snapshot.revision).toBe(1);
  expect(snapshot.layers[0]?.layerId).toBe('execution');
  expect(snapshot.layers[0]?.nodes[0]?.badge).toBe('2');
  expect(snapshot.layers[0]?.edges[0]?.animated).toBe(true);
  expect(snapshot.layers[0]?.world.map((entry) => entry.kind)).toEqual(['cursor', 'badge']);
});
