import { expect, test } from 'bun:test';

import { createCanvasKernel, nodeId } from '@nodebraid/kernel';

import {
  assertLayoutCapabilities,
  createLayoutInput,
  LayoutError,
  validateLayoutProposal,
  type LayoutInputOptions,
  type LayoutProposal,
} from '../src';

const alphaId = nodeId('alpha');
const secretObject = {
  privateValue: 'must-not-escape',
  toString() {
    return 'must-not-escape';
  },
};

function createFixture() {
  const kernel = createCanvasKernel();
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: alphaId,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  const view = kernel.read();
  const input = createLayoutInput(view, { mode: 'full', fixedNodeIds: [] });
  return { view, input };
}

function captureLayoutError(action: () => unknown): LayoutError {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(LayoutError);
    return error as LayoutError;
  }
  throw new Error('Expected LayoutError to be thrown.');
}

function assertBoundedError(error: LayoutError, code: LayoutError['code'], details: LayoutError['details']) {
  expect(error.domain).toBe('layout');
  expect(error.code).toBe(code);
  expect(error.details).toEqual(details);
  expect(error.message).not.toContain('must-not-escape');
  expect(JSON.stringify(error)).not.toContain('must-not-escape');
}

const sourceRevisionCases: ReadonlyArray<{ value: unknown; expected: LayoutError['details'] }> = [
  { value: Number.NaN, expected: { receivedNumber: 'nan' } },
  { value: Number.POSITIVE_INFINITY, expected: { receivedNumber: 'positive-infinity' } },
  { value: Number.NEGATIVE_INFINITY, expected: { receivedNumber: 'negative-infinity' } },
  { value: null, expected: { receivedType: 'null' } },
  { value: undefined, expected: { receivedType: 'undefined' } },
  { value: '1', expected: { receivedType: 'string' } },
  { value: 1n, expected: { receivedType: 'bigint' } },
  { value: Symbol('rev'), expected: { receivedType: 'symbol' } },
  { value: secretObject, expected: { receivedType: 'object' } },
  { value: () => 1, expected: { receivedType: 'function' } },
];

test.each([...sourceRevisionCases])(
  'validateLayoutProposal classifies unsafe sourceRevision without crashing or leaking: %p',
  ({ value, expected }) => {
    const { input } = createFixture();
    const error = captureLayoutError(() =>
      validateLayoutProposal(input, { sourceRevision: value as number, positions: [] } as LayoutProposal),
    );

    assertBoundedError(error, 'INVALID_PROPOSAL', {
      issue: 'SOURCE_REVISION_MISMATCH',
      expectedRevision: input.revision,
      ...expected,
    });
  },
);

for (const coordinate of ['x', 'y'] as const) {
  test.each([
    { value: '10', receivedType: 'string' },
    { value: undefined, receivedType: 'undefined' },
    { value: null, receivedType: 'null' },
    { value: 10n, receivedType: 'bigint' },
    { value: Symbol('coord'), receivedType: 'symbol' },
    { value: secretObject, receivedType: 'object' },
  ])(
    `validateLayoutProposal rejects non-number ${coordinate} coordinate as LayoutError: %p`,
    ({ value, receivedType }) => {
      const { input } = createFixture();
      const position = coordinate === 'x' ? { x: value as never, y: 20 } : { x: 10, y: value as never };
      const error = captureLayoutError(() =>
        validateLayoutProposal(input, {
          sourceRevision: input.revision,
          positions: [{ id: alphaId, position }],
        }),
      );

      assertBoundedError(error, 'INVALID_PROPOSAL', {
        issue: 'INVALID_POSITION',
        nodeId: alphaId,
        coordinate,
        receivedType,
      });
    },
  );
}

test.each([
  { value: Symbol('id'), receivedType: 'symbol' },
  { value: Number.NaN, receivedType: 'number' },
  { value: 1n, receivedType: 'bigint' },
  { value: null, receivedType: 'null' },
  { value: secretObject, receivedType: 'object' },
])(
  'validateLayoutProposal classifies non-string position IDs without crashing or leaking: %p',
  ({ value, receivedType }) => {
    const { input } = createFixture();
    const error = captureLayoutError(() =>
      validateLayoutProposal(input, {
        sourceRevision: input.revision,
        positions: [{ id: value as never, position: { x: 10, y: 20 } }],
      }),
    );

    assertBoundedError(error, 'INVALID_PROPOSAL', {
      issue: 'UNKNOWN_NODE',
      receivedType,
    });
  },
);

test.each([
  { value: Symbol('fixed'), receivedType: 'symbol' },
  { value: Number.NaN, receivedType: 'number' },
  { value: 1n, receivedType: 'bigint' },
  { value: null, receivedType: 'null' },
  { value: secretObject, receivedType: 'object' },
])(
  'createLayoutInput classifies non-string fixedNodeIds without crashing or leaking: %p',
  ({ value, receivedType }) => {
    const { view } = createFixture();
    const error = captureLayoutError(() =>
      createLayoutInput(view, {
        mode: 'full',
        fixedNodeIds: [value as never],
      } as LayoutInputOptions),
    );

    assertBoundedError(error, 'INVALID_REQUEST', {
      issue: 'UNKNOWN_FIXED_NODE',
      receivedType,
    });
  },
);

test.each([
  { value: Symbol('provider'), receivedType: 'symbol' },
  { value: Number.NaN, receivedType: 'number' },
  { value: 1n, receivedType: 'bigint' },
  { value: null, receivedType: 'null' },
  { value: secretObject, receivedType: 'object' },
])(
  'assertLayoutCapabilities classifies non-string providerId without crashing or leaking: %p',
  ({ value, receivedType }) => {
    const { view } = createFixture();
    const incrementalInput = createLayoutInput(view, { mode: 'incremental', fixedNodeIds: [] });
    const error = captureLayoutError(() =>
      assertLayoutCapabilities(
        value as never,
        { incremental: false, fixedNodes: false, selfLoops: false },
        incrementalInput,
      ),
    );

    assertBoundedError(error, 'UNSUPPORTED_FEATURE', {
      feature: 'incremental',
      receivedType,
    });
  },
);
