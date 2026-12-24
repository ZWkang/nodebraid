import { expect, test } from 'bun:test';
import {
  gridSnapService,
  InteractionError,
  interactionModeService,
  type AutoPanConfig,
  type BoxSelectionConfig,
  type GridSnap,
  type GridSnapService,
  type InteractionConfig,
  type InteractionMode,
  type InteractionModeService,
  type KeyboardActivationTarget,
  type KeyboardNavigationConfig,
  type ZoomShortcutsConfig,
} from '@nodebraid/plugin-interaction';
import { edgeId, nodeId } from '@nodebraid/kernel';
import { kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { sessionService, type SessionService, type SessionSnapshot } from '@nodebraid/plugin-session';
import type { RendererInput, RendererInputListener } from '@nodebraid/renderer-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';
import { createBasicCanvasPlugin } from '../src';
import { TestCanvasRenderer } from './test-renderer';

const fields = [
  ['dragThreshold', -1],
  ['wheelZoomSensitivity', 0],
  ['minZoom', 0],
  ['maxZoom', 0],
] as const;
const propertyKinds = ['enumerable', 'inherited', 'non-enumerable'] as const;

for (const [field, invalid] of fields) {
  test.each([...propertyKinds])(`Composition preserves invalid ${field} from %s policy fields`, async (kind) => {
    const properties = { [field]: { get: () => invalid, enumerable: kind === 'enumerable' } };
    const interaction: InteractionConfig =
      kind === 'inherited'
        ? Object.create(Object.defineProperties({}, properties))
        : Object.defineProperties({}, properties);
    const plugin = createBasicCanvasPlugin(() => new TestCanvasRenderer(), { interaction });
    const host = createPluginHost();
    const composition = host.install(plugin);
    try {
      const error = await composition.whenActive().catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(InteractionError);
      expect(error).toMatchObject({ domain: 'interaction', code: 'INVALID_CONFIG' });
      expect(composition.getSnapshot()).toEqual({ status: 'failed', error });
    } finally {
      await host.dispose();
    }
  });
}

test.each([...propertyKinds])('Composition retains valid %s policies across mutation and fresh Hosts', async (kind) => {
  const values = { dragThreshold: 12, wheelZoomSensitivity: 0.01, minZoom: 0.8, maxZoom: 1.5 };
  const reads = { dragThreshold: 0, wheelZoomSensitivity: 0, minZoom: 0, maxZoom: 0 };
  const properties = Object.fromEntries(
    fields.map(([field]) => [
      field,
      {
        enumerable: kind === 'enumerable',
        get() {
          reads[field] += 1;
          return values[field];
        },
      },
    ]),
  );
  const interaction: InteractionConfig =
    kind === 'inherited'
      ? Object.create(Object.defineProperties({}, properties))
      : Object.defineProperties({}, properties);
  let renderer: PolicyRenderer;
  const plugin = createBasicCanvasPlugin(() => (renderer = new PolicyRenderer()), { interaction });
  expect(reads).toEqual({ dragThreshold: 1, wheelZoomSensitivity: 1, minZoom: 1, maxZoom: 1 });
  for (const [field] of fields) values[field] = -1;

  for (let generation = 0; generation < 2; generation += 1) {
    const host = createPluginHost();
    const composition = host.install(plugin);
    try {
      await composition.whenActive();
      const current = renderer!;
      current.wheel(-10);
      expect(current.snapshot!.viewport.zoom).toBeCloseTo(1.1051709180756477, 12);
      current.wheel(-1000);
      expect(current.snapshot!.viewport.zoom).toBe(1.5);
      current.wheel(1000);
      expect(current.snapshot!.viewport.zoom).toBe(0.8);
      const beforePan = current.snapshot;
      current.pan(6);
      expect(current.snapshot).toBe(beforePan);
      current.pan(20);
      expect(current.snapshot!.viewport).toEqual({ x: 20, y: 0, zoom: 0.8 });
    } finally {
      await host.dispose();
    }
    expect(renderer!.disposed).toBeTrue();
  }
  expect(reads).toEqual({ dragThreshold: 1, wheelZoomSensitivity: 1, minZoom: 1, maxZoom: 1 });
});

for (const [field] of fields) {
  test.each([...propertyKinds])(`Composition preserves the original %s ${field} getter failure`, (kind) => {
    const original = new Error(`${field} read failed`);
    const properties = {
      [field]: {
        enumerable: kind === 'enumerable',
        get(): never {
          throw original;
        },
      },
    };
    const interaction: InteractionConfig =
      kind === 'inherited'
        ? Object.create(Object.defineProperties({}, properties))
        : Object.defineProperties({}, properties);
    let actual: unknown;
    try {
      createBasicCanvasPlugin(() => new TestCanvasRenderer(), { interaction });
    } catch (error) {
      actual = error;
    }
    expect(actual).toBe(original);
  });
}

test.each([...propertyKinds])('Composition captures %s gridSnap once across mutation and fresh Hosts', async (kind) => {
  const values = { enabled: true, step: 16 };
  const reads = { enabled: 0, step: 0 };
  const properties = {
    enabled: {
      enumerable: kind === 'enumerable',
      get() {
        reads.enabled += 1;
        return values.enabled;
      },
    },
    step: {
      enumerable: kind === 'enumerable',
      get() {
        reads.step += 1;
        return values.step;
      },
    },
  };
  const gridSnap: GridSnap =
    kind === 'inherited'
      ? Object.create(Object.defineProperties({}, properties))
      : Object.defineProperties({}, properties);
  const plugin = createBasicCanvasPlugin(() => new TestCanvasRenderer(), { interaction: { gridSnap } });
  expect(reads).toEqual({ enabled: 1, step: 1 });
  values.step = -1;

  for (let generation = 0; generation < 2; generation += 1) {
    const host = createPluginHost();
    let service: GridSnapService | undefined;
    const composition = host.install(plugin);
    const consumer = host.install(
      definePlugin({
        requires: { gridSnap: gridSnapService },
        setup(context) {
          service = context.services.gridSnap;
        },
      }),
    );
    try {
      await Promise.all([composition.whenActive(), consumer.whenActive()]);
      expect(service?.getSnapshot()).toEqual({ enabled: true, step: 16 });
    } finally {
      await host.dispose();
    }
  }
  expect(reads).toEqual({ enabled: 1, step: 1 });
});

test('Composition preserves unknown gridSnap fields for Interaction validation', async () => {
  const host = createPluginHost();
  const composition = host.install(
    createBasicCanvasPlugin(() => new TestCanvasRenderer(), {
      interaction: { gridSnap: { enabled: false, step: 16 } as never },
    }),
  );
  try {
    await expect(composition.whenActive()).rejects.toMatchObject({
      domain: 'interaction',
      code: 'INVALID_CONFIG',
    });
  } finally {
    await host.dispose();
  }
});

test('Composition preserves non-enumerable unknown gridSnap keys without invoking getters', async () => {
  const unknownCases = [
    Object.defineProperty({ enabled: false }, 'unexpected', { value: true, enumerable: false }),
    Object.defineProperty(
      {
        get enabled(): never {
          throw new Error('Unknown gridSnap field must be rejected before reading enabled.');
        },
      },
      'unexpected',
      { value: true, enumerable: false },
    ),
    {
      get enabled(): never {
        throw new Error('Unknown gridSnap field must be rejected before reading enabled.');
      },
      unexpected: true,
    },
    {
      enabled: false,
      get step(): never {
        throw new Error('Disabled gridSnap must be rejected without reading step.');
      },
    },
  ];

  for (const gridSnap of unknownCases) {
    const plugin = createBasicCanvasPlugin(() => new TestCanvasRenderer(), {
      interaction: { gridSnap: gridSnap as never },
    });
    const host = createPluginHost();
    const composition = host.install(plugin);
    try {
      await expect(composition.whenActive()).rejects.toMatchObject({
        domain: 'interaction',
        code: 'INVALID_CONFIG',
      });
    } finally {
      await host.dispose();
    }
  }
});

test('Composition preserves unknown enumerable Interaction fields without invoking getters', async () => {
  const unknownCases: unknown[] = [
    {
      get unexpected(): never {
        throw new Error('Unknown Interaction field getter must not be invoked.');
      },
    },
    {
      unexpected: true,
      get dragThreshold(): never {
        throw new Error('Unknown Interaction field must be rejected before reading dragThreshold.');
      },
      get connection(): never {
        throw new Error('Unknown Interaction field must be rejected before reading connection.');
      },
      get gridSnap(): never {
        throw new Error('Unknown Interaction field must be rejected before reading gridSnap.');
      },
    },
  ];

  for (const interaction of unknownCases) {
    const plugin = createBasicCanvasPlugin(() => new TestCanvasRenderer(), {
      interaction: interaction as InteractionConfig,
    });
    const host = createPluginHost();
    const composition = host.install(plugin);
    try {
      const error = await composition.whenActive().catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(InteractionError);
      expect(error).toMatchObject({
        domain: 'interaction',
        code: 'INVALID_CONFIG',
        message: 'Unknown Interaction config field: unexpected.',
      });
      expect(composition.getSnapshot()).toEqual({ status: 'failed', error });
    } finally {
      await host.dispose();
    }
  }
});

test('Composition preserves non-enumerable string and symbol unknown Interaction keys without invoking getters', async () => {
  const cases: { readonly interaction: InteractionConfig; readonly message: string }[] = [
    {
      interaction: Object.defineProperty({ dragThreshold: 12 }, 'hiddenUnknown', {
        value: true,
        enumerable: false,
      }) as InteractionConfig,
      message: 'Unknown Interaction config field: hiddenUnknown.',
    },
    {
      interaction: Object.defineProperty({ dragThreshold: 12 }, Symbol('unknown'), {
        value: true,
        enumerable: true,
      }) as InteractionConfig,
      message: 'Interaction config contains an unknown field.',
    },
    {
      interaction: Object.defineProperty({ dragThreshold: 12 }, Symbol('hiddenUnknown'), {
        value: true,
        enumerable: false,
      }) as InteractionConfig,
      message: 'Interaction config contains an unknown field.',
    },
    {
      interaction: Object.defineProperty(
        {
          get dragThreshold(): never {
            throw new Error('Unknown non-enumerable field must be rejected before reading dragThreshold.');
          },
        },
        'hiddenUnknown',
        { value: true, enumerable: false },
      ) as InteractionConfig,
      message: 'Unknown Interaction config field: hiddenUnknown.',
    },
    {
      interaction: {
        [Symbol('unknown')]: true,
        get dragThreshold(): never {
          throw new Error('Unknown symbol field must be rejected before reading dragThreshold.');
        },
      } as InteractionConfig,
      message: 'Interaction config contains an unknown field.',
    },
  ];

  for (const { interaction, message } of cases) {
    const plugin = createBasicCanvasPlugin(() => new TestCanvasRenderer(), { interaction });
    const host = createPluginHost();
    const composition = host.install(plugin);
    try {
      const error = await composition.whenActive().catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(InteractionError);
      expect(error).toMatchObject({
        domain: 'interaction',
        code: 'INVALID_CONFIG',
        message,
      });
      expect(composition.getSnapshot()).toEqual({ status: 'failed', error });
    } finally {
      await host.dispose();
    }
  }
});

test.each([...propertyKinds])(
  'Composition retains valid %s wheelMode and touchGestures across mutation and fresh Hosts',
  async (kind) => {
    const values: { wheelMode: 'zoom' | 'pan-and-pinch'; touchGestures: boolean } = {
      wheelMode: 'pan-and-pinch',
      touchGestures: true,
    };
    const reads = { wheelMode: 0, touchGestures: 0 };
    const properties = {
      wheelMode: {
        enumerable: kind === 'enumerable',
        get() {
          reads.wheelMode += 1;
          return values.wheelMode;
        },
      },
      touchGestures: {
        enumerable: kind === 'enumerable',
        get() {
          reads.touchGestures += 1;
          return values.touchGestures;
        },
      },
    };
    const interaction: InteractionConfig =
      kind === 'inherited'
        ? Object.create(Object.defineProperties({}, properties))
        : Object.defineProperties({}, properties);
    let renderer: PolicyRenderer;
    const plugin = createBasicCanvasPlugin(() => (renderer = new PolicyRenderer()), { interaction });
    expect(reads).toEqual({ wheelMode: 1, touchGestures: 1 });
    values.wheelMode = 'zoom';
    values.touchGestures = false;

    for (let generation = 0; generation < 2; generation += 1) {
      const host = createPluginHost();
      const composition = host.install(plugin);
      try {
        await composition.whenActive();
        renderer!.wheel(20);
        // pan-and-pinch pans instead of zooming on plain wheel
        expect(renderer!.snapshot!.viewport).toEqual({ x: 0, y: -20, zoom: 1 });
        // touchGestures: true remains active across caller mutation and fresh Hosts
        renderer!.touchPinchZoom2x();
        expect(renderer!.snapshot!.viewport.zoom).toBe(2);
      } finally {
        await host.dispose();
      }
    }
    expect(reads).toEqual({ wheelMode: 1, touchGestures: 1 });
  },
);

test.each([...propertyKinds])('Composition preserves invalid %s wheelMode, touchGestures, and mode', async (kind) => {
  for (const [field, invalid] of [
    ['wheelMode', 'invalid-mode'],
    ['touchGestures', 'yes'],
    ['mode', 'readonly'],
  ] as const) {
    const properties = { [field]: { get: () => invalid, enumerable: kind === 'enumerable' } };
    const interaction: InteractionConfig =
      kind === 'inherited'
        ? Object.create(Object.defineProperties({}, properties))
        : Object.defineProperties({}, properties);
    const plugin = createBasicCanvasPlugin(() => new TestCanvasRenderer(), { interaction });
    const host = createPluginHost();
    const composition = host.install(plugin);
    try {
      const error = await composition.whenActive().catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(InteractionError);
      expect(error).toMatchObject({ domain: 'interaction', code: 'INVALID_CONFIG' });
    } finally {
      await host.dispose();
    }
  }
});

test.each([...propertyKinds])(
  'Composition captures %s interaction mode once across mutation and exposes interactionModeService snapshot',
  async (kind) => {
    let currentMode: InteractionMode = 'read-only';
    let reads = 0;
    const descriptor = {
      enumerable: kind === 'enumerable',
      get() {
        reads += 1;
        return currentMode;
      },
    };
    const interaction: InteractionConfig =
      kind === 'inherited'
        ? Object.create(Object.defineProperty({}, 'mode', descriptor))
        : Object.defineProperty({}, 'mode', descriptor);

    const plugin = createBasicCanvasPlugin(() => new TestCanvasRenderer(), { interaction });
    expect(reads).toBe(1);
    currentMode = 'edit';

    for (let generation = 0; generation < 2; generation += 1) {
      const host = createPluginHost();
      let modeService!: InteractionModeService;
      const composition = host.install(plugin);
      const consumer = host.install(
        definePlugin({
          requires: { mode: interactionModeService },
          setup(context) {
            modeService = context.services.mode;
          },
        }),
      );
      try {
        await Promise.all([composition.whenActive(), consumer.whenActive()]);
        expect(modeService.getSnapshot()).toBe('read-only');
        modeService.set('edit');
        expect(modeService.getSnapshot()).toBe('edit');
      } finally {
        await host.dispose();
      }
    }
    expect(reads).toBe(1);
  },
);

test.each([...propertyKinds])(
  'Composition captures %s autoPan and boxSelection once across mutation and forwards them to Interaction',
  async (kind) => {
    let currentAutoPan: AutoPanConfig = { enabled: true, edgeMargin: 48, maxSpeed: 800 };
    let currentBoxSelection: BoxSelectionConfig = { mode: 'directional', includeEdges: true };
    const reads = { autoPan: 0, boxSelection: 0 };
    const properties: PropertyDescriptorMap = {
      autoPan: {
        enumerable: kind === 'enumerable',
        get() {
          reads.autoPan += 1;
          return currentAutoPan;
        },
      },
      boxSelection: {
        enumerable: kind === 'enumerable',
        get() {
          reads.boxSelection += 1;
          return currentBoxSelection;
        },
      },
    };
    const interactionInput: InteractionConfig =
      kind === 'inherited'
        ? Object.create(Object.defineProperties({}, properties))
        : Object.defineProperties({}, properties);

    let renderer: PolicyRenderer;
    const plugin = createBasicCanvasPlugin(() => (renderer = new PolicyRenderer()), { interaction: interactionInput });
    expect(reads).toEqual({ autoPan: 1, boxSelection: 1 });
    currentAutoPan = { enabled: false, edgeMargin: -1 } as never;
    currentBoxSelection = { mode: 'invalid' as never };

    for (let generation = 0; generation < 2; generation += 1) {
      const host = createPluginHost();
      let kernel!: KernelService;
      let session!: SessionService;
      const composition = host.install(plugin);
      const consumer = host.install(
        definePlugin({
          requires: { kernel: kernelService, session: sessionService },
          setup(context) {
            kernel = context.services.kernel;
            session = context.services.session;
          },
        }),
      );
      try {
        await Promise.all([composition.whenActive(), consumer.whenActive()]);
        const n1 = nodeId('n1');
        const n2 = nodeId('n2');
        const e1 = edgeId('e1');
        kernel.transact((tx) => {
          tx.nodes.add({
            id: n1,
            type: 'task',
            position: { x: 10, y: 10 },
            size: { width: 80, height: 40 },
            data: null,
          });
          tx.nodes.add({
            id: n2,
            type: 'task',
            position: { x: 200, y: 10 },
            size: { width: 80, height: 40 },
            data: null,
          });
          tx.edges.add({ id: e1, type: 'flow', source: { nodeId: n1 }, target: { nodeId: n2 }, data: null });
        });
        // Right-to-left drag crossing edge e1 only -> directional intersect + includeEdges selects e1!
        renderer!.boxSelect({ x: 160, y: 0 }, { x: 120, y: 60 });
        expect(session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [e1] });
        // Left-to-right drag partially overlapping n1 -> directional contain selects nothing!
        renderer!.boxSelect({ x: 0, y: 0 }, { x: 50, y: 60 });
        expect(session.getSnapshot().selection).toEqual({ nodeIds: [], edgeIds: [] });
      } finally {
        await host.dispose();
      }
    }
    expect(reads).toEqual({ autoPan: 1, boxSelection: 1 });
  },
);

test('Composition preserves invalid and unknown autoPan and boxSelection fields for Interaction validation', async () => {
  const invalidConfigs: readonly InteractionConfig[] = [
    { autoPan: { enabled: true, edgeMargin: -5 } },
    { autoPan: { enabled: true, maxSpeed: 0 } },
    {
      autoPan: {
        get enabled(): never {
          throw new Error('Unknown autoPan fields must be rejected before reading enabled.');
        },
        unexpected: true,
      } as never,
    },
    { boxSelection: { mode: 'invalid' as never } },
    { boxSelection: { includeEdges: 'yes' as never } },
    {
      boxSelection: {
        get mode(): never {
          throw new Error('Unknown boxSelection fields must be rejected before reading mode.');
        },
        unexpected: true,
      } as never,
    },
    { keyboardNavigation: { enabled: 'yes' as never } },
    { keyboardNavigation: { onActivate: 'nope' as never } },
    {
      keyboardNavigation: {
        get enabled(): never {
          throw new Error('Unknown keyboardNavigation fields must be rejected before reading enabled.');
        },
        unexpected: true,
      } as never,
    },
    { zoomShortcuts: { enabled: 'yes' as never } },
    { zoomShortcuts: { zoomStep: 1 } },
    { zoomShortcuts: { fitPadding: -4 } },
    {
      zoomShortcuts: {
        get enabled(): never {
          throw new Error('Unknown zoomShortcuts fields must be rejected before reading enabled.');
        },
        unexpected: true,
      } as never,
    },
  ];
  for (const interaction of invalidConfigs) {
    const plugin = createBasicCanvasPlugin(() => new TestCanvasRenderer(), { interaction });
    const host = createPluginHost();
    const composition = host.install(plugin);
    try {
      const error = await composition.whenActive().catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(InteractionError);
      expect(error).toMatchObject({ domain: 'interaction', code: 'INVALID_CONFIG' });
    } finally {
      await host.dispose();
    }
  }
});

test.each([...propertyKinds])(
  'Composition snapshots %s keyboardNavigation and zoomShortcuts once and isolates subsequent mutation',
  async (kind) => {
    const activated: KeyboardActivationTarget[] = [];
    let currentKeyboardNav: KeyboardNavigationConfig = {
      enabled: true,
      onActivate: (target) => {
        activated.push(target);
      },
    };
    let currentZoomShortcuts: ZoomShortcutsConfig = { enabled: true, zoomStep: 2, fitPadding: 20 };
    const reads = { keyboardNavigation: 0, zoomShortcuts: 0 };
    const properties = {
      keyboardNavigation: {
        enumerable: kind === 'enumerable',
        get() {
          reads.keyboardNavigation += 1;
          return currentKeyboardNav;
        },
      },
      zoomShortcuts: {
        enumerable: kind === 'enumerable',
        get() {
          reads.zoomShortcuts += 1;
          return currentZoomShortcuts;
        },
      },
    };
    const interactionInput: InteractionConfig =
      kind === 'inherited'
        ? Object.create(Object.defineProperties({}, properties))
        : Object.defineProperties({}, properties);

    let renderer: PolicyRenderer;
    const plugin = createBasicCanvasPlugin(() => (renderer = new PolicyRenderer()), { interaction: interactionInput });
    expect(reads).toEqual({ keyboardNavigation: 1, zoomShortcuts: 1 });
    currentKeyboardNav = { enabled: 'bad' as never };
    currentZoomShortcuts = { enabled: true, zoomStep: 0.5 };

    for (let generation = 0; generation < 2; generation += 1) {
      const host = createPluginHost();
      let kernel!: KernelService;
      let session!: SessionService;
      const composition = host.install(plugin);
      const consumer = host.install(
        definePlugin({
          requires: { kernel: kernelService, session: sessionService },
          setup(context) {
            kernel = context.services.kernel;
            session = context.services.session;
          },
        }),
      );
      try {
        await Promise.all([composition.whenActive(), consumer.whenActive()]);
        const n1 = nodeId('n1');
        kernel.transact((tx) => {
          tx.nodes.add({
            id: n1,
            type: 'task',
            position: { x: 10, y: 10 },
            size: { width: 80, height: 40 },
            data: null,
          });
        });
        renderer!.keyDown('Tab', 'Tab');
        expect(session.getSnapshot().selection).toEqual({ nodeIds: [n1], edgeIds: [] });
        renderer!.keyDown('Enter', 'Enter');
        renderer!.keyDown('=', 'Equal', { control: true });
        expect(session.getSnapshot().viewport.zoom).toBe(2);
      } finally {
        await host.dispose();
      }
    }
    expect(activated).toEqual([
      { kind: 'node', id: nodeId('n1') },
      { kind: 'node', id: nodeId('n1') },
    ]);
    expect(reads).toEqual({ keyboardNavigation: 1, zoomShortcuts: 1 });
  },
);

class PolicyRenderer extends TestCanvasRenderer {
  snapshot?: SessionSnapshot;
  #listener?: RendererInputListener;

  override updateSession(snapshot: SessionSnapshot): void {
    this.snapshot = snapshot;
  }
  override subscribeInput(listener: RendererInputListener): () => void {
    this.#listener = listener;
    return () => {
      this.#listener = undefined;
    };
  }
  wheel(deltaY: number): void {
    this.#send({
      type: 'wheel',
      deltaX: 0,
      deltaY,
      screenPoint: { x: 0, y: 0 },
      worldPoint: { x: 0, y: 0 },
      modifiers,
    });
  }
  pan(distance: number): void {
    for (const [type, x] of [
      ['pointer.down', 0],
      ['pointer.move', distance],
      ['pointer.up', distance],
    ] as const) {
      this.#send({
        type,
        pointerId: 1,
        pointerType: 'mouse',
        button: 'auxiliary',
        pressedButtons: type === 'pointer.up' ? [] : ['auxiliary'],
        screenPoint: { x, y: 0 },
        worldPoint: { x: x / this.snapshot!.viewport.zoom, y: 0 },
        modifiers,
      });
    }
  }
  touchPinchZoom2x(): void {
    const emitTouch = (
      type: 'pointer.down' | 'pointer.move' | 'pointer.up',
      pointerId: number,
      x: number,
      y: number,
    ) => {
      const viewport = this.snapshot!.viewport;
      this.#send({
        type,
        pointerId,
        pointerType: 'touch',
        button: type === 'pointer.move' ? null : 'primary',
        pressedButtons: type === 'pointer.up' ? [] : ['primary'],
        screenPoint: { x, y },
        worldPoint: { x: (x - viewport.x) / viewport.zoom, y: (y - viewport.y) / viewport.zoom },
        modifiers,
      });
    };
    emitTouch('pointer.down', 1, 100, 100);
    emitTouch('pointer.down', 2, 200, 100);
    emitTouch('pointer.move', 2, 300, 100);
    emitTouch('pointer.up', 1, 100, 100);
  }
  override hitTest(point: { readonly x: number; readonly y: number }) {
    return {
      type: 'canvas' as const,
      worldPoint: {
        x: (point.x - (this.snapshot?.viewport.x ?? 0)) / (this.snapshot?.viewport.zoom ?? 1),
        y: (point.y - (this.snapshot?.viewport.y ?? 0)) / (this.snapshot?.viewport.zoom ?? 1),
      },
    };
  }
  boxSelect(start: { x: number; y: number }, end: { x: number; y: number }): void {
    const viewport = this.snapshot!.viewport;
    for (const [type, point] of [
      ['pointer.down', start],
      ['pointer.move', end],
      ['pointer.up', end],
    ] as const) {
      this.#send({
        type,
        pointerId: 1,
        pointerType: 'mouse',
        button: type === 'pointer.move' ? null : 'primary',
        pressedButtons: type === 'pointer.up' ? [] : ['primary'],
        screenPoint: point,
        worldPoint: { x: (point.x - viewport.x) / viewport.zoom, y: (point.y - viewport.y) / viewport.zoom },
        modifiers,
      });
    }
  }
  keyDown(
    key: string,
    code: string,
    overrides: Partial<{ alt: boolean; control: boolean; meta: boolean; shift: boolean }> = {},
  ): void {
    this.#send({
      type: 'key.down',
      key,
      code,
      repeat: false,
      isComposing: false,
      modifiers: Object.freeze({ ...modifiers, ...overrides }),
    });
  }
  #send(input: RendererInput): void {
    if (!this.#listener) throw new Error('Interaction must subscribe before the policy input probe.');
    this.#listener(input);
  }
}

const modifiers = Object.freeze({ alt: false, control: false, meta: false, shift: false });
