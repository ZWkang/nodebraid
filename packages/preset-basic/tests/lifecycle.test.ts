import { expect, test } from 'bun:test';

import type { DiagnosticEvent } from '@nodebraid/diagnostics';
import type { InteractionProjection } from '@nodebraid/interaction-api';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import { undoCommand } from '@nodebraid/plugin-history';
import { moveNodesCommand } from '@nodebraid/plugin-interaction';
import { kernelPlugin } from '@nodebraid/plugin-kernel';
import { rendererService, type RendererService } from '@nodebraid/plugin-renderer';
import { sessionPlugin, type SessionSnapshot } from '@nodebraid/plugin-session';
import type { CanvasRenderer, RendererDocumentUpdate, RendererInputListener } from '@nodebraid/renderer-api';
import { createPluginHost, definePlugin, PluginHostError } from '@nodebraid/runtime-cordis';

import { createBasicCanvasPlugin } from '../src';
import { TestCanvasRenderer } from './test-renderer';

test('existing standard Provider makes Basic Canvas Composition fail explicitly', async () => {
  const host = createPluginHost();
  const existingKernel = host.install(kernelPlugin);
  await existingKernel.whenActive();
  const composition = host.install(
    createBasicCanvasPlugin((_config: Readonly<{ readonly targetId: string }>) => new TestCanvasRenderer()),
    { targetId: 'provider-conflict' },
  );

  try {
    const error = await composition.whenActive().catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(PluginHostError);
    expect(error).toMatchObject({
      code: 'PROVIDER_CONFLICT',
      details: { type: 'provider-conflict', serviceName: 'kernel' },
    });
  } finally {
    await host.dispose();
  }
});

test('second Basic Canvas Composition conflicts without disturbing the active one', async () => {
  const host = createPluginHost();
  const plugin = createBasicCanvasPlugin(
    (_config: Readonly<{ readonly targetId: string }>) => new TestCanvasRenderer(),
  );
  const first = host.install(plugin, { targetId: 'first-composition' });
  await first.whenActive();
  const second = host.install(plugin, { targetId: 'second-composition' });

  try {
    const error = await second.whenActive().catch((reason: unknown) => reason);
    expect(error).toMatchObject({ code: 'PROVIDER_CONFLICT', details: { serviceName: 'kernel' } });
    expect(first.getSnapshot()).toEqual({ status: 'active' });
  } finally {
    await host.dispose();
  }
});

test('a later Renderer Provider conflict rolls back earlier Child reservations', async () => {
  const host = createPluginHost();
  const occupiedRenderer = host.install(
    definePlugin({
      name: 'test.occupied-renderer',
      provides: { renderer: rendererService },
      setup() {
        return { renderer: createOccupiedRendererService() };
      },
    }),
  );
  await occupiedRenderer.whenActive();
  const composition = host.install(
    createBasicCanvasPlugin((_config: Readonly<{ readonly targetId: string }>) => new TestCanvasRenderer()),
    { targetId: 'later-provider-conflict' },
  );

  const error = await composition.whenActive().catch((reason: unknown) => reason);
  expect(error).toMatchObject({ code: 'PROVIDER_CONFLICT', details: { serviceName: 'renderer' } });

  const kernel = host.install(kernelPlugin);
  const commands = host.install(commandPlugin);
  const session = host.install(sessionPlugin);
  await Promise.all([kernel.whenActive(), commands.whenActive(), session.whenActive()]);
  await Promise.all([session.dispose(), commands.dispose(), kernel.dispose(), occupiedRenderer.dispose()]);
  await composition.dispose();

  const replacement = host.install(
    createBasicCanvasPlugin((_config: Readonly<{ readonly targetId: string }>) => new TestCanvasRenderer()),
    { targetId: 'replacement-after-conflict' },
  );
  try {
    await expect(replacement.whenActive()).resolves.toBeUndefined();
  } finally {
    await host.dispose();
  }
});

test('Composition disposes consumers before Renderer and awaits asynchronous Renderer cleanup', async () => {
  const renderer = new DeferredDisposalRenderer();
  const plugin = createBasicCanvasPlugin((_config: Readonly<{ readonly targetId: string }>) => renderer);
  const host = createPluginHost();
  let commands: CommandService | undefined;
  const consumer = definePlugin({
    requires: { commands: commandService },
    setup(context) {
      commands = context.services.commands;
    },
  });
  const composition = host.install(plugin, { targetId: 'deferred-disposal' });
  const consumerInstallation = host.install(consumer);
  await Promise.all([composition.whenActive(), consumerInstallation.whenActive()]);

  const disposal = composition.dispose();
  await renderer.disposeStarted;
  let disposalSettled = false;
  void disposal.then(() => {
    disposalSettled = true;
  });
  const undoError = await commands!.execute(undoCommand, undefined).catch((error: unknown) => error);
  const moveError = await commands!.execute(moveNodesCommand, { moves: [] }).catch((error: unknown) => error);

  expect(undoError).toMatchObject({ code: 'COMMAND_NOT_FOUND' });
  expect(moveError).toMatchObject({ code: 'COMMAND_NOT_FOUND' });
  expect(disposalSettled).toBeFalse();

  renderer.finishDisposal();
  await disposal;

  expect(disposalSettled).toBeTrue();
  expect(renderer.disposed).toBeTrue();
  await host.dispose();
});

test('Composition cleanup attempts every Renderer resource and preserves all failures', async () => {
  const renderer = new FailingCleanupRenderer();
  const host = createPluginHost();
  const composition = host.install(
    createBasicCanvasPlugin((_config: Readonly<{ readonly targetId: string }>) => renderer),
    { targetId: 'failing-cleanup' },
  );
  await composition.whenActive();

  const disposalError = await composition.dispose().catch((error: unknown) => error);
  const leaves = collectAggregateLeaves(disposalError);

  expect(disposalError).toBeInstanceOf(AggregateError);
  expect(leaves).toHaveLength(3);
  expect(leaves).toContain(renderer.projectionCleanupError);
  expect(leaves).toContain(renderer.inputCleanupError);
  expect(leaves).toContain(renderer.rendererCleanupError);
  expect(renderer.disposed).toBeTrue();

  await host.dispose();
});

test('Composition diagnostics expose the complete reverse Child cleanup order', async () => {
  const events: DiagnosticEvent[] = [];
  const host = createPluginHost({ diagnostics: { sink: (event) => events.push(event) } });
  const composition = host.install(
    createBasicCanvasPlugin((_config: Readonly<{ readonly targetId: string }>) => new TestCanvasRenderer()),
    { targetId: 'cleanup-order' },
  );
  await composition.whenActive();
  events.length = 0;

  await composition.dispose();

  expect(
    events
      .filter(
        (event) =>
          event.name === 'nodebraid.runtime.activation.ended' && event.scope.pluginName !== '@nodebraid/preset-basic',
      )
      .map((event) => event.scope.pluginName),
  ).toEqual([
    '@nodebraid/plugin-history',
    '@nodebraid/plugin-interaction',
    '@nodebraid/plugin-renderer',
    '@nodebraid/plugin-session',
    '@nodebraid/plugin-node-editing',
    '@nodebraid/plugin-command',
    '@nodebraid/plugin-port',
    '@nodebraid/plugin-kernel',
  ]);

  await host.dispose();
});

test('disposing Composition while an asynchronous Renderer is pending cancels without mounting the late Renderer', async () => {
  const { events, host, waitForInteractionDisposed } = createCancellationTrackerHost();
  const calls: string[] = [];
  let resolveFactory: ((renderer: CanvasRenderer) => void) | undefined;
  let factorySettled = false;
  let renderer: RecordingDeferredDisposalRenderer | undefined;
  let markFactoryStarted!: () => void;
  const factoryStarted = new Promise<void>((resolve) => {
    markFactoryStarted = resolve;
  });

  const composition = host.install(
    createBasicCanvasPlugin(
      (_config: Readonly<{ readonly targetId: string }>) => {
        calls.push('factory:start');
        markFactoryStarted();
        return new Promise<CanvasRenderer>((resolve) => {
          resolveFactory = resolve;
        });
      },
      { historyShortcuts: true },
    ),
    { targetId: 'cancel-pending-composition' },
  );

  try {
    await factoryStarted;
    let disposalCompleted = false;
    const disposal = composition.dispose().then(() => {
      disposalCompleted = true;
    });
    expect(await waitForInteractionDisposed()).toBeTrue();
    expect(disposalCompleted).toBeFalse();

    renderer = new RecordingDeferredDisposalRenderer(calls);
    factorySettled = true;
    resolveFactory!(renderer);
    await renderer.disposeStarted;
    await Promise.resolve();
    expect(disposalCompleted).toBeFalse();

    renderer.finishDisposal();
    await disposal;

    expect(disposalCompleted).toBeTrue();
    expect(calls).toEqual(['factory:start', 'dispose']);
    expect(composition.getSnapshot()).toEqual({ status: 'disposed' });
    expect(events.filter((event) => event.level === 'error')).toEqual([]);
  } finally {
    renderer?.finishDisposal();
    if (!factorySettled && resolveFactory) {
      factorySettled = true;
      resolveFactory(new TestCanvasRenderer());
    }
    await host.dispose();
  }
});

test('disposing Host while an asynchronous Renderer is pending cancels without mounting the late Renderer', async () => {
  const { events, host, waitForInteractionDisposed } = createCancellationTrackerHost();
  const calls: string[] = [];
  let resolveFactory: ((renderer: CanvasRenderer) => void) | undefined;
  let factorySettled = false;
  let markFactoryStarted!: () => void;
  const factoryStarted = new Promise<void>((resolve) => {
    markFactoryStarted = resolve;
  });

  const composition = host.install(
    createBasicCanvasPlugin((_config: Readonly<{ readonly targetId: string }>) => {
      calls.push('factory:start');
      markFactoryStarted();
      return new Promise<CanvasRenderer>((resolve) => {
        resolveFactory = resolve;
      });
    }),
    { targetId: 'cancel-pending-host' },
  );

  try {
    await factoryStarted;
    const disposal = host.dispose();
    expect(await waitForInteractionDisposed()).toBeTrue();

    const renderer = new RecordingDeferredDisposalRenderer(calls);
    renderer.finishDisposal();
    factorySettled = true;
    resolveFactory!(renderer);
    await disposal;

    expect(calls).toEqual(['factory:start', 'dispose']);
    expect(composition.getSnapshot()).toEqual({ status: 'disposed' });
    expect(events.filter((event) => event.level === 'error')).toEqual([]);
  } finally {
    if (!factorySettled && resolveFactory) {
      factorySettled = true;
      resolveFactory(new TestCanvasRenderer());
    }
    await host.dispose();
  }
});

test('disposing Composition while an asynchronous Renderer is pending transitions cleanly to disposed on late factory rejection', async () => {
  const { events, host, waitForInteractionDisposed } = createCancellationTrackerHost();
  const statuses: string[] = [];
  let rejectFactory: ((reason: unknown) => void) | undefined;
  let factorySettled = false;
  let markFactoryStarted!: () => void;
  const factoryStarted = new Promise<void>((resolve) => {
    markFactoryStarted = resolve;
  });

  const composition = host.install(
    createBasicCanvasPlugin((_config: Readonly<{ readonly targetId: string }>) => {
      markFactoryStarted();
      return new Promise<CanvasRenderer>((_resolve, reject) => {
        rejectFactory = reject;
      });
    }),
    { targetId: 'cancel-pending-rejection' },
  );
  composition.subscribe(() => {
    statuses.push(composition.getSnapshot().status);
  });

  try {
    await factoryStarted;
    const disposal = composition.dispose();
    expect(await waitForInteractionDisposed()).toBeTrue();

    factorySettled = true;
    rejectFactory!(new Error('late renderer factory failure'));
    await disposal;

    expect(statuses).toEqual(['disposed']);
    expect(composition.getSnapshot()).toEqual({ status: 'disposed' });
    expect(
      events.filter(
        (event) =>
          event.level === 'error' &&
          event.name === 'nodebraid.runtime.installation.status.changed' &&
          event.scope.pluginName === '@nodebraid/preset-basic',
      ),
    ).toEqual([]);
  } finally {
    if (!factorySettled && rejectFactory) {
      factorySettled = true;
      rejectFactory(new Error('test cleanup'));
    }
    await host.dispose();
  }
});

function createCancellationTrackerHost() {
  const events: DiagnosticEvent[] = [];
  let interactionDisposed = false;
  let markInteractionDisposed!: () => void;
  const interactionDisposedPromise = new Promise<void>((resolve) => {
    markInteractionDisposed = resolve;
  });
  const host = createPluginHost({
    diagnostics: {
      sink: (event) => {
        events.push(event);
        if (
          event.name === 'nodebraid.runtime.installation.status.changed' &&
          event.scope.pluginName === '@nodebraid/plugin-interaction' &&
          event.attributes.to === 'disposed'
        ) {
          interactionDisposed = true;
          markInteractionDisposed();
        }
      },
    },
  });
  return {
    events,
    host,
    async waitForInteractionDisposed(): Promise<boolean> {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          interactionDisposedPromise,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, 100);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
      await Promise.resolve();
      return interactionDisposed;
    },
  };
}

class DeferredDisposalRenderer extends TestCanvasRenderer {
  readonly disposeStarted: Promise<void>;
  #startDisposal!: () => void;
  #finishDisposal!: () => void;
  readonly #disposalFinished: Promise<void>;

  constructor() {
    super();
    this.disposeStarted = new Promise<void>((resolve) => {
      this.#startDisposal = resolve;
    });
    this.#disposalFinished = new Promise<void>((resolve) => {
      this.#finishDisposal = resolve;
    });
  }

  finishDisposal(): void {
    this.#finishDisposal();
  }

  override async dispose(): Promise<void> {
    this.#startDisposal();
    await this.#disposalFinished;
    await super.dispose();
  }
}

class RecordingDeferredDisposalRenderer extends DeferredDisposalRenderer {
  constructor(private readonly calls: string[]) {
    super();
  }

  override updateDocument(_update: RendererDocumentUpdate): void {
    this.calls.push('updateDocument');
  }

  override updateSession(_snapshot: SessionSnapshot): void {
    this.calls.push('updateSession');
  }

  override updateInteraction(_projection: InteractionProjection | null): void {
    this.calls.push('updateInteraction');
  }

  override subscribeInput(_listener: RendererInputListener): () => void {
    this.calls.push('subscribeInput');
    return () => undefined;
  }

  override async dispose(): Promise<void> {
    this.calls.push('dispose');
    await super.dispose();
  }
}

class FailingCleanupRenderer extends TestCanvasRenderer {
  readonly projectionCleanupError = new Error('interaction projection cleanup failed');
  readonly inputCleanupError = new Error('renderer input cleanup failed');
  readonly rendererCleanupError = new Error('renderer dispose failed');

  override updateInteraction(projection: InteractionProjection | null): void {
    if (projection === null) throw this.projectionCleanupError;
  }

  override subscribeInput(_listener: RendererInputListener): () => void {
    return () => {
      throw this.inputCleanupError;
    };
  }

  override async dispose(): Promise<void> {
    this.disposed = true;
    throw this.rendererCleanupError;
  }
}

function collectAggregateLeaves(error: unknown): unknown[] {
  if (!(error instanceof AggregateError)) return [error];
  return error.errors.flatMap(collectAggregateLeaves);
}

function createOccupiedRendererService(): RendererService {
  const snapshot = Object.freeze({
    viewport: Object.freeze({ x: 0, y: 0, zoom: 1 }),
    targetSize: Object.freeze({ width: 800, height: 600 }),
    visibleWorldRect: Object.freeze({ x: 0, y: 0, width: 800, height: 600 }),
    documentRevision: 0,
    interactive: false,
  });
  return Object.freeze({
    bindInteractionProjection() {
      return Object.freeze({ update() {}, dispose() {} });
    },
    registerDecorationLayer(layerId = 'stub') {
      return Object.freeze({ layerId, update() {}, dispose() {} });
    },
    getDecorationSnapshot() {
      return Object.freeze({ revision: 0, layers: Object.freeze([]) });
    },
    subscribeDecorations() {
      return () => undefined;
    },
    getProjectionSnapshot() {
      return snapshot;
    },
    subscribeProjection() {
      return () => undefined;
    },
    resolveOverlayGeometry() {
      return null;
    },
    subscribeInput() {
      return () => undefined;
    },
    hitTest() {
      return null;
    },
    capturePointer() {},
    releasePointer() {},
    focus() {},
    setCursor() {},
  });
}
