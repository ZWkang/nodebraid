import { expect, test } from 'bun:test';

import { NodeBraidError } from '@nodebraid/diagnostics';

import {
  RendererError,
  type ContextMenuInput,
  type DoubleClickInput,
  type KeyboardInput,
  type PointerLeaveInput,
  type RendererCursor,
  type RendererInput,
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

test('identifies Renderer contract failures structurally', () => {
  const error = new RendererError('DOCUMENT_OUT_OF_SYNC', 'Renderer Commit is not contiguous.', {
    expectedRevision: 2,
    receivedRevision: 4,
  });
  const cursorError = new RendererError('INVALID_CURSOR', 'Unsupported Renderer cursor.', {
    cursor: 'wait',
  });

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
});
