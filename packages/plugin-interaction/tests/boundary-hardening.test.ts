import { expect, test } from 'bun:test';

import type { DiagnosticFault } from '@nodebraid/diagnostics';
import { commandPlugin, commandService, defineCommand, type CommandService } from '@nodebraid/plugin-command';
import { kernelPlugin } from '@nodebraid/plugin-kernel';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin } from '@nodebraid/plugin-session';
import type {
  CanvasRenderer,
  HitResult,
  RendererDocumentUpdate,
  RendererInput,
  RendererInputListener,
  ScreenPoint,
} from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  defineInteractionShortcut,
  interactionDiagnosticEvents,
  interactionPlugin,
  interactionShortcutService,
  type InteractionShortcutService,
} from '../src';

const noModifiers = Object.freeze({ alt: false, control: false, meta: false, shift: false });

test('defineInteractionShortcut rejects sparse modifierAlternatives arrays', () => {
  const onlyHole: unknown[] = [noModifiers];
  delete onlyHole[0];
  const leadingHole = [undefined, noModifiers];
  delete leadingHole[0];
  const trailingHole = [noModifiers, undefined];
  delete trailingHole[1];

  for (const modifierAlternatives of [onlyHole, leadingHole, trailingHole]) {
    expect(() =>
      defineInteractionShortcut({ code: 'KeyS', modifierAlternatives: modifierAlternatives as never }),
    ).toThrow(expect.objectContaining({ domain: 'interaction', code: 'INVALID_SHORTCUT' }));
  }
});

test('defineInteractionShortcut ignores caller .map, iterator, and species hooks on modifierAlternatives', () => {
  let hookCalls = 0;
  const alternatives = new Proxy([noModifiers], {
    get(target, key, receiver) {
      if (key === 'map' || key === Symbol.iterator || key === 'constructor' || key === Symbol.species) {
        hookCalls += 1;
        return () => {
          throw new Error('Caller collection hook must not run.');
        };
      }
      return Reflect.get(target, key, receiver);
    },
  });

  const shortcut = defineInteractionShortcut({ code: 'KeyM', modifierAlternatives: alternatives });

  expect(hookCalls).toBe(0);
  expect(shortcut.modifierAlternatives).toEqual([noModifiers]);
  expect(Object.isFrozen(shortcut.modifierAlternatives)).toBeTrue();

  const overriddenMap = Object.assign([noModifiers], {
    map() {
      return [null];
    },
  });
  const fromOverridden = defineInteractionShortcut({
    code: 'KeyM',
    modifierAlternatives: overriddenMap as never,
  });
  expect(fromOverridden.modifierAlternatives).toEqual([noModifiers]);
});

test('defineInteractionShortcut enforces native indexed length semantics on Proxy modifierAlternatives', () => {
  for (const emptyLength of [0, -1, 0.5, Number.NaN, undefined, '0']) {
    let reads = 0;
    const emptyProxy = new Proxy([noModifiers], {
      get(target, key, receiver) {
        if (key === 'length') {
          reads += 1;
          return emptyLength;
        }
        return Reflect.get(target, key, receiver);
      },
    });
    expect(() => defineInteractionShortcut({ code: 'KeyZ', modifierAlternatives: emptyProxy })).toThrow(
      expect.objectContaining({ domain: 'interaction', code: 'INVALID_SHORTCUT' }),
    );
    expect(reads).toBe(1);
  }

  let lengthReads = 0;
  let coercions = 0;
  const fractionalProxy = new Proxy([noModifiers], {
    get(target, key, receiver) {
      if (key === 'length') {
        lengthReads += 1;
        return {
          valueOf() {
            coercions += 1;
            return 1.5;
          },
        };
      }
      return Reflect.get(target, key, receiver);
    },
  });
  const fromFractional = defineInteractionShortcut({ code: 'KeyP', modifierAlternatives: fractionalProxy });
  expect(fromFractional.modifierAlternatives).toEqual([noModifiers]);
  expect(lengthReads).toBe(1);
  expect(coercions).toBe(1);

  for (const invalidLength of [1n, Symbol('length')]) {
    let indexReads = 0;
    const nonCoercible = new Proxy([noModifiers], {
      get(target, key, receiver) {
        if (key === 'length') return invalidLength;
        if (key === '0') {
          indexReads += 1;
          return noModifiers;
        }
        return Reflect.get(target, key, receiver);
      },
    });
    expect(() => defineInteractionShortcut({ code: 'KeyN', modifierAlternatives: nonCoercible })).toThrow(TypeError);
    expect(indexReads).toBe(0);
  }

  let indexZeroReads = 0;
  const infiniteInvalidFirst = new Proxy([] as unknown[], {
    get(target, key, receiver) {
      if (key === 'length') return Number.POSITIVE_INFINITY;
      if (key === '0') {
        indexZeroReads += 1;
        return null;
      }
      return Reflect.get(target, key, receiver);
    },
  });
  expect(() =>
    defineInteractionShortcut({ code: 'KeyI', modifierAlternatives: infiniteInvalidFirst as never }),
  ).toThrow(expect.objectContaining({ domain: 'interaction', code: 'INVALID_SHORTCUT' }));
  expect(indexZeroReads).toBe(1);

  const lengthError = new Error('length read failed');
  const failingLength = new Proxy([noModifiers], {
    get(target, key, receiver) {
      if (key === 'length') throw lengthError;
      return Reflect.get(target, key, receiver);
    },
  });
  let caught: unknown;
  try {
    defineInteractionShortcut({ code: 'KeyL', modifierAlternatives: failingLength });
  } catch (error) {
    caught = error;
  }
  expect(caught).toBe(lengthError);
});

test('InteractionShortcutService rejects bindings with malformed command.id before reading shortcut', async () => {
  const { host, shortcuts } = await createShortcutHarness();
  try {
    for (const invalidCommand of [{}, { id: '' }, { id: 123 }, { id: null }]) {
      let shortcutReads = 0;
      expect(() =>
        shortcuts.register({
          command: invalidCommand as never,
          get shortcut(): never {
            shortcutReads += 1;
            throw new Error('Shortcut must not be read when command.id is invalid.');
          },
        }),
      ).toThrow(expect.objectContaining({ domain: 'interaction', code: 'INVALID_SHORTCUT' }));
      expect(shortcutReads).toBe(0);
    }

    const idError = new Error('command id read failed');
    let shortcutReads = 0;
    let caught: unknown;
    try {
      shortcuts.register({
        command: {
          get id(): never {
            throw idError;
          },
        } as never,
        get shortcut(): never {
          shortcutReads += 1;
          throw new Error('Shortcut must not be read when command.id getter throws.');
        },
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBe(idError);
    expect(shortcutReads).toBe(0);
  } finally {
    await host.dispose();
  }
});

test('InteractionShortcutService captures command.id once at registration and avoids re-reading it during fault reporting', async () => {
  const faults: DiagnosticFault[] = [];
  const { host, renderer, shortcuts } = await createShortcutHarness((fault) => faults.push(fault));
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', onUnhandled);

  try {
    let idReads = 0;
    const forgedCommand = {
      get id() {
        idReads += 1;
        if (idReads === 1) return 'custom.forged.command';
        throw new Error('command.id must not be re-read during fault reporting');
      },
    };

    const registration = shortcuts.register({
      shortcut: { code: 'KeyF', modifierAlternatives: [noModifiers] },
      command: forgedCommand as never,
    });
    expect(idReads).toBe(1);

    renderer.emit({
      type: 'key.down',
      key: 'f',
      code: 'KeyF',
      repeat: false,
      modifiers: noModifiers,
    });
    await nextTask();

    expect(idReads).toBe(1);
    expect(unhandled).toEqual([]);
    expect(faults).toHaveLength(1);
    expect(faults[0]?.event.name).toBe(interactionDiagnosticEvents.commandFault);
    expect(faults[0]?.event.attributes).toEqual({ commandId: 'custom.forged.command' });
    expect(faults[0]?.error).toMatchObject({ domain: 'plugin.command', code: 'INVALID_COMMAND' });

    await registration.dispose();
  } finally {
    process.off('unhandledRejection', onUnhandled);
    await host.dispose();
  }
});

test('InteractionShortcutService still reports valid Command handler failures with captured commandId', async () => {
  const faults: DiagnosticFault[] = [];
  const failure = new Error('handler exploded');
  const command = defineCommand<void, void>('test.shortcut.captured-fault');
  const { host, renderer, shortcuts, commands } = await createShortcutHarness((fault) => faults.push(fault));

  try {
    const commandRegistration = commands.register(command, () => {
      throw failure;
    });
    const shortcutRegistration = shortcuts.register({
      shortcut: { code: 'KeyH', modifierAlternatives: [noModifiers] },
      command,
    });

    renderer.emit({
      type: 'key.down',
      key: 'h',
      code: 'KeyH',
      repeat: false,
      modifiers: noModifiers,
    });
    await nextTask();

    expect(faults).toHaveLength(1);
    expect(faults[0]?.event.name).toBe(interactionDiagnosticEvents.commandFault);
    expect(faults[0]?.event.attributes).toEqual({ commandId: 'test.shortcut.captured-fault' });
    expect(faults[0]?.error).toBe(failure);

    await shortcutRegistration.dispose();
    await commandRegistration.dispose();
  } finally {
    await host.dispose();
  }
});

test('Interaction rejects non-enumerable and symbol unknown config fields before reading known getters', async () => {
  const nonEnumerableUnknown = Object.defineProperty(
    {
      get dragThreshold(): never {
        throw new Error('Unknown non-enumerable field must be rejected before reading dragThreshold.');
      },
    },
    'unexpected',
    { value: true, enumerable: false },
  );
  const symbolUnknown = {
    [Symbol('unexpected')]: true,
    get dragThreshold(): never {
      throw new Error('Unknown symbol field must be rejected before reading dragThreshold.');
    },
  };

  for (const invalidConfig of [nonEnumerableUnknown, symbolUnknown]) {
    const host = createPluginHost();
    try {
      const installations = [
        host.install(kernelPlugin),
        host.install(portPlugin),
        host.install(commandPlugin),
        host.install(sessionPlugin),
        host.install(createRendererPlugin(() => new StubRenderer())),
      ];
      await Promise.all(installations.map((installation) => installation.whenActive()));
      const interaction = host.install(interactionPlugin, invalidConfig as never);
      await expect(interaction.whenActive()).rejects.toMatchObject({
        domain: 'interaction',
        code: 'INVALID_CONFIG',
      });
    } finally {
      await host.dispose();
    }
  }
});

async function createShortcutHarness(faultReporter?: (fault: DiagnosticFault) => void) {
  const renderer = new StubRenderer();
  let shortcuts!: InteractionShortcutService;
  let commands!: CommandService;
  const host = createPluginHost(faultReporter ? { diagnostics: { faultReporter } } : undefined);
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(() => renderer)),
    host.install(interactionPlugin),
    host.install(
      definePlugin({
        requires: { shortcuts: interactionShortcutService, commands: commandService },
        setup(context) {
          shortcuts = context.services.shortcuts;
          commands = context.services.commands;
        },
      }),
    ),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  return { host, renderer, shortcuts, commands };
}

class StubRenderer implements CanvasRenderer {
  readonly #listeners = new Set<RendererInputListener>();
  readonly #projectionSnapshot = Object.freeze({
    viewport: Object.freeze({ x: 0, y: 0, zoom: 1 }),
    targetSize: Object.freeze({ width: 800, height: 600 }),
    visibleWorldRect: Object.freeze({ x: 0, y: 0, width: 800, height: 600 }),
    documentRevision: 0,
    interactive: false,
  });
  updateDocument(_update: RendererDocumentUpdate): void {}
  updateSession(_snapshot: SessionSnapshot): void {}
  updateInteraction(): void {}
  getProjectionSnapshot() {
    return this.#projectionSnapshot;
  }
  subscribeProjection(): () => void {
    return () => undefined;
  }
  resolveOverlayGeometry() {
    return null;
  }
  subscribeInput(listener: RendererInputListener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }
  emit(event: RendererInput): void {
    for (const listener of this.#listeners) listener(event);
  }
  hitTest(_point: ScreenPoint): HitResult | null {
    return null;
  }
  capturePointer(_pointerId: number): void {}
  releasePointer(_pointerId: number): void {}
  focus(): void {}
  dispose(): Promise<void> {
    return Promise.resolve();
  }
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
