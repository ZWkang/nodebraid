import { describe, expect, test } from 'bun:test';

import { NodeBraidError } from '@nodebraid/diagnostics';
import { createPluginHost, definePlugin, type PluginInstallation } from '@nodebraid/runtime-cordis';

import { CommandError, commandPlugin, commandService, defineCommand, type Command, type CommandService } from '../src';

describe('@nodebraid/plugin-command', () => {
  test('rejects an empty Command ID with a stable structural error', () => {
    expect(() => defineCommand('')).toThrow(CommandError);
    try {
      defineCommand('');
    } catch (error) {
      expect(error).toBeInstanceOf(NodeBraidError);
      expect(error).toMatchObject({
        domain: 'plugin.command',
        code: 'INVALID_COMMAND',
        details: { commandId: '' },
      });
    }
  });

  test('classifies a non-string JavaScript Command ID without copying it', () => {
    expect(() => defineCommand({ secret: 'domain-data' } as never)).toThrow(
      expect.objectContaining({
        name: 'CommandError',
        domain: 'plugin.command',
        code: 'INVALID_COMMAND',
        details: { receivedType: 'object' },
      }),
    );
  });

  test('registers and executes one typed Command in an Activation', async () => {
    const double = defineCommand<number, number>('number.double');
    let commands: CommandService | undefined;
    let executionCommandId: string | undefined;
    let executionSignal: AbortSignal | undefined;
    const feature = definePlugin({
      requires: { commands: commandService },
      setup(context) {
        commands = context.services.commands;
        const registration = commands.register(double, (input, execution) => {
          executionCommandId = execution.commandId;
          executionSignal = execution.signal;
          return input * 2;
        });
        context.own(() => registration.dispose());
      },
    });
    const host = createPluginHost();
    const provider = host.install(commandPlugin);
    const consumer = host.install(feature);
    await Promise.all([provider.whenActive(), consumer.whenActive()]);
    if (!commands) throw new Error('Expected Command Service to activate.');

    await expect(commands.execute(double, 21)).resolves.toBe(42);
    expect(executionCommandId).toBe('number.double');
    expect(executionSignal?.aborted).toBeFalse();

    await host.dispose();
  });

  test('preserves asynchronous Command results and handler errors', async () => {
    const succeed = defineCommand<string, string>('message.uppercase');
    const fail = defineCommand<void, never>('message.fail');
    const handlerError = new Error('Command failed');
    const { host, service } = await activateCommandService();
    const successRegistration = service.register(succeed, async (input) => input.toUpperCase());
    const failureRegistration = service.register(fail, () => {
      throw handlerError;
    });

    await expect(service.execute(succeed, 'ready')).resolves.toBe('READY');
    await expect(service.execute(fail, undefined)).rejects.toBe(handlerError);

    await Promise.all([successRegistration.dispose(), failureRegistration.dispose()]);
    await host.dispose();
  });

  test('enforces Command token identity and diagnostic ID uniqueness', async () => {
    const first = defineCommand<number, number>('number.increment');
    const sameId = defineCommand<string, string>('number.increment');
    const forged = Object.freeze({ id: 'forged' }) as Command<void, void>;
    const { host, service } = await activateCommandService();
    const registration = service.register(first, (input) => input + 1);

    expectCommandError(() => service.register(first, (input) => input), 'COMMAND_ALREADY_REGISTERED');
    expectCommandError(() => service.register(sameId, (input) => input), 'COMMAND_ALREADY_REGISTERED');
    expectCommandError(() => service.register(forged, () => {}), 'INVALID_COMMAND');
    await expect(service.execute(sameId, 'value')).rejects.toMatchObject({ code: 'COMMAND_NOT_FOUND' });
    await expect(service.execute(first, 1)).resolves.toBe(2);

    await registration.dispose();
    const replacement = service.register(sameId, (input) => input.toUpperCase());
    await expect(service.execute(sameId, 'ready')).resolves.toBe('READY');
    await replacement.dispose();
    await host.dispose();
  });

  test('unregisters, aborts, and awaits in-flight Command executions', async () => {
    const wait = defineCommand<void, string>('execution.wait');
    const completion = createDeferred<string>();
    let executionSignal: AbortSignal | undefined;
    const { host, service } = await activateCommandService();
    const registration = service.register(wait, (_input, context) => {
      executionSignal = context.signal;
      return completion.promise;
    });
    const execution = service.execute(wait, undefined);
    const replacement = defineCommand<void, string>('execution.wait');
    let disposeSettled = false;
    const disposal = registration.dispose().then(() => {
      disposeSettled = true;
    });

    expect(registration.dispose()).toBe(registration.dispose());
    await Promise.resolve();
    expect(executionSignal?.aborted).toBeTrue();
    expect(disposeSettled).toBeFalse();
    await expect(service.execute(wait, undefined)).rejects.toMatchObject({ code: 'COMMAND_NOT_FOUND' });
    expectCommandError(() => service.register(replacement, () => 'early'), 'COMMAND_ALREADY_REGISTERED');

    completion.resolve('finished');
    await expect(execution).resolves.toBe('finished');
    await disposal;
    expect(disposeSettled).toBeTrue();
    const replacementRegistration = service.register(replacement, () => 'ready');
    await expect(service.execute(replacement, undefined)).resolves.toBe('ready');
    await replacementRegistration.dispose();

    await host.dispose();
  });

  test('keeps Registration disposal idempotent when abort handling reenters dispose', async () => {
    const wait = defineCommand<void, void>('execution.reentrant-dispose');
    const completion = createDeferred<void>();
    const { host, service } = await activateCommandService();
    let registration!: ReturnType<CommandService['register']>;
    let reentrantDisposal: Promise<void> | undefined;
    registration = service.register(wait, (_input, context) => {
      context.signal.addEventListener(
        'abort',
        () => {
          reentrantDisposal = registration.dispose();
        },
        { once: true },
      );
      return completion.promise;
    });
    const execution = service.execute(wait, undefined);

    const disposal = registration.dispose();
    expect(reentrantDisposal).toBe(disposal);
    expect(registration.dispose()).toBe(disposal);

    completion.resolve();
    await execution;
    await disposal;
    await host.dispose();
  });

  test('closes residual registrations before disposing the Command Service Activation', async () => {
    const wait = defineCommand<void, string>('execution.activation-wait');
    const completion = createDeferred<string>();
    let executionSignal: AbortSignal | undefined;
    const { host, provider, service } = await activateCommandService();
    service.register(wait, (_input, context) => {
      executionSignal = context.signal;
      return completion.promise;
    });
    const execution = service.execute(wait, undefined);
    let disposeSettled = false;
    const disposal = provider.dispose().then(() => {
      disposeSettled = true;
    });

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(executionSignal?.aborted).toBeTrue();
    expect(disposeSettled).toBeFalse();

    completion.resolve('closed');
    await expect(execution).resolves.toBe('closed');
    await disposal;
    expectCommandError(() => service.register(wait, () => 'late'), 'SERVICE_DISPOSED');
    await expect(service.execute(wait, undefined)).rejects.toMatchObject({ code: 'SERVICE_DISPOSED' });

    await host.dispose();
  });

  test('isolates caller cancellation to one Command execution', async () => {
    const wait = defineCommand<number, number>('execution.caller-cancel');
    const completions = [createDeferred<number>(), createDeferred<number>()];
    const signals: AbortSignal[] = [];
    const { host, service } = await activateCommandService();
    const registration = service.register(wait, (input, context) => {
      signals[input] = context.signal;
      return completions[input]!.promise;
    });
    const firstController = new AbortController();
    const first = service.execute(wait, 0, { signal: firstController.signal });
    const second = service.execute(wait, 1);

    firstController.abort('caller-cancelled');
    expect(signals[0]?.aborted).toBeTrue();
    expect(signals[0]?.reason).toBe('caller-cancelled');
    expect(signals[1]?.aborted).toBeFalse();

    completions[0]!.resolve(10);
    completions[1]!.resolve(20);
    await expect(Promise.all([first, second])).resolves.toEqual([10, 20]);
    await registration.dispose();
    await host.dispose();
  });

  test('preserves the original caller signal after execution options are reused', async () => {
    const wait = defineCommand<void, string>('execution.reused-options');
    const completion = createDeferred<string>();
    let executionSignal: AbortSignal | undefined;
    const { host, service } = await activateCommandService();
    const registration = service.register(wait, (_input, context) => {
      executionSignal = context.signal;
      return completion.promise;
    });
    const caller = new AbortController();
    const replacement = new AbortController();
    const options = { signal: caller.signal };
    const execution = service.execute(wait, undefined, options);
    options.signal = replacement.signal;
    const cancellation = new Error('original caller cancellation');

    try {
      caller.abort(cancellation);
      expect(executionSignal?.reason).toBe(cancellation);
    } finally {
      completion.resolve('finished');
      await execution;
      await registration.dispose();
      await host.dispose();
    }
  });

  test('detaches the original caller signal after reused-options execution settles', async () => {
    const immediate = defineCommand<void, string>('execution.reused-options-cleanup');
    let executionSignal: AbortSignal | undefined;
    const { host, service } = await activateCommandService();
    const registration = service.register(immediate, (_input, context) => {
      executionSignal = context.signal;
      return 'finished';
    });
    const caller = new AbortController();
    const replacement = new AbortController();
    const options = { signal: caller.signal };
    const execution = service.execute(immediate, undefined, options);
    options.signal = replacement.signal;

    try {
      await expect(execution).resolves.toBe('finished');
      caller.abort(new Error('after execution settled'));
      expect(executionSignal?.aborted).toBeFalse();
    } finally {
      await registration.dispose();
      await host.dispose();
    }
  });

  test('does not start a Command when execution options dispose its Registration', async () => {
    const command = defineCommand<void, string>('execution.options-disposal');
    const completion = createDeferred<string>();
    const { host, service } = await activateCommandService();
    let handlerCalls = 0;
    let signalReads = 0;
    let disposal: Promise<void> | undefined;
    const registration = service.register(command, () => {
      handlerCalls++;
      return completion.promise;
    });
    const caller = new AbortController();
    const execution = service.execute(command, undefined, {
      get signal() {
        signalReads++;
        disposal = registration.dispose();
        return caller.signal;
      },
    });
    const outcome = execution.then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    completion.resolve('finished');

    try {
      expect(await outcome).toMatchObject({ error: { code: 'COMMAND_NOT_FOUND' } });
      expect({ handlerCalls, signalReads }).toEqual({ handlerCalls: 0, signalReads: 1 });
    } finally {
      await disposal;
      await registration.dispose();
      await host.dispose();
    }
  });

  test('keeps existing executions owned while options dispose their Registration', async () => {
    const command = defineCommand<number, number>('execution.options-disposal-existing');
    const completion = createDeferred<number>();
    const { host, service } = await activateCommandService();
    let signal: AbortSignal | undefined;
    let handlerCalls = 0;
    const registration = service.register(command, (_input, execution) => {
      handlerCalls++;
      signal = execution.signal;
      return completion.promise;
    });
    const first = service.execute(command, 1);
    let disposed = false;
    let disposal: Promise<void> | undefined;
    const second = service.execute(command, 2, {
      get signal() {
        disposal = registration.dispose();
        void disposal.then(() => {
          disposed = true;
        });
        return undefined;
      },
    });
    const secondOutcome = second.then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );

    try {
      expect({ handlerCalls, aborted: signal?.aborted, disposed }).toEqual({
        handlerCalls: 1,
        aborted: true,
        disposed: false,
      });
      expectCommandError(() => service.register(command, () => 3), 'COMMAND_ALREADY_REGISTERED');
      completion.resolve(1);
      expect(await secondOutcome).toMatchObject({ error: { code: 'COMMAND_NOT_FOUND' } });
      await expect(first).resolves.toBe(1);
      await disposal;
      const replacement = service.register(command, () => 3);
      await expect(service.execute(command, 0)).resolves.toBe(3);
      await replacement.dispose();
    } finally {
      completion.resolve(1);
      await first;
      await secondOutcome;
      await registration.dispose();
      await host.dispose();
    }
  });

  test('preserves structural errors before reading execution options', async () => {
    const command = defineCommand<void, void>('execution.options-preconditions');
    const forged = Object.freeze({ id: 'forged' }) as Command<void, void>;
    const { host, service } = await activateCommandService();
    let signalReads = 0;
    const options = {
      get signal(): AbortSignal {
        signalReads++;
        throw new Error('Options must not be read for unavailable Commands.');
      },
    };

    try {
      await expect(service.execute(command, undefined, options)).rejects.toMatchObject({ code: 'COMMAND_NOT_FOUND' });
      await expect(service.execute(forged, undefined, options)).rejects.toMatchObject({ code: 'INVALID_COMMAND' });
      await host.dispose();
      await expect(service.execute(command, undefined, options)).rejects.toMatchObject({ code: 'SERVICE_DISPOSED' });
      expect(signalReads).toBe(0);
    } finally {
      await host.dispose();
    }
  });

  test('preserves option failures and permits unrelated Registration disposal', async () => {
    const command = defineCommand<void, string>('execution.options-unrelated');
    const unrelated = defineCommand<void, void>('execution.options-unrelated-target');
    const { host, service } = await activateCommandService();
    const registration = service.register(command, () => 'finished');
    const otherRegistration = service.register(unrelated, () => {});
    const failure = new Error('caller option failure');
    let signalReads = 0;
    let unrelatedDisposal: Promise<void> | undefined;

    try {
      await expect(
        service.execute(command, undefined, {
          get signal(): AbortSignal {
            throw failure;
          },
        }),
      ).rejects.toBe(failure);
      await expect(
        service.execute(command, undefined, {
          get signal() {
            signalReads++;
            unrelatedDisposal = otherRegistration.dispose();
            return undefined;
          },
        }),
      ).resolves.toBe('finished');
      expect(signalReads).toBe(1);
      await unrelatedDisposal;
    } finally {
      await registration.dispose();
      await otherRegistration.dispose();
      await host.dispose();
    }
  });

  test('rejects execution and detaches abort listener when callerSignal hooks dispose the Registration or Service', async () => {
    const command = defineCommand<void, string>('execution.signal-hook-disposal');

    for (const target of ['registration', 'provider', 'host'] as const) {
      for (const hook of ['addEventListener', 'aborted', 'reason'] as const) {
        const { host, provider, service } = await activateCommandService();
        let handlerCalls = 0;
        let disposal: Promise<void> | undefined;
        const activeAbortListeners = new Set<unknown>();
        const registration = service.register(command, () => {
          handlerCalls++;
          return 'leaked';
        });
        const triggerDispose = (): Promise<void> =>
          target === 'registration'
            ? registration.dispose()
            : target === 'provider'
              ? provider.dispose()
              : host.dispose();

        const controller = new AbortController();
        if (hook === 'reason') {
          controller.abort('preset-reason');
        }
        const signal = controller.signal;
        const originalAdd = signal.addEventListener.bind(signal);
        const originalRemove = signal.removeEventListener.bind(signal);
        signal.addEventListener = ((...args: Parameters<AbortSignal['addEventListener']>) => {
          const [type, listener] = args;
          if (type === 'abort' && listener) activeAbortListeners.add(listener);
          originalAdd(...args);
          if (hook === 'addEventListener') {
            disposal = triggerDispose();
          }
        }) as AbortSignal['addEventListener'];
        signal.removeEventListener = ((...args: Parameters<AbortSignal['removeEventListener']>) => {
          const [type, listener] = args;
          if (type === 'abort' && listener) activeAbortListeners.delete(listener);
          originalRemove(...args);
        }) as AbortSignal['removeEventListener'];

        if (hook === 'aborted') {
          Object.defineProperty(signal, 'aborted', {
            configurable: true,
            get() {
              disposal = triggerDispose();
              return false;
            },
          });
        } else if (hook === 'reason') {
          Object.defineProperty(signal, 'reason', {
            configurable: true,
            get() {
              disposal = triggerDispose();
              return 'disposed-in-reason';
            },
          });
        }

        const expectedCode = target === 'registration' ? 'COMMAND_NOT_FOUND' : 'SERVICE_DISPOSED';
        try {
          await expect(service.execute(command, undefined, { signal })).rejects.toMatchObject({
            code: expectedCode,
          });
          expect(disposal).toBeDefined();
          expect({ target, hook, handlerCalls, remainingListeners: activeAbortListeners.size }).toEqual({
            target,
            hook,
            handlerCalls: 0,
            remainingListeners: 0,
          });
          await disposal;
          if (target === 'registration') {
            const replacement = service.register(command, () => 'replacement');
            await expect(service.execute(command, undefined)).resolves.toBe('replacement');
            await replacement.dispose();
          }
        } finally {
          await registration.dispose();
          await host.dispose();
        }
      }
    }
  });

  test('detaches abort listener and preserves admission errors when callerSignal hooks throw', async () => {
    const command = defineCommand<void, string>('execution.signal-hook-throw');

    for (const property of ['aborted', 'reason'] as const) {
      for (const removeThrows of [false, true] as const) {
        const { host, service } = await activateCommandService();
        let handlerCalls = 0;
        const activeAbortListeners = new Set<unknown>();
        const failure = new Error(`callerSignal.${property} failed`);
        const registration = service.register(command, () => {
          handlerCalls++;
          return 'unreachable';
        });
        const controller = new AbortController();
        if (property === 'reason') {
          controller.abort('preset');
        }
        const signal = controller.signal;
        const originalAdd = signal.addEventListener.bind(signal);
        const originalRemove = signal.removeEventListener.bind(signal);
        signal.addEventListener = ((...args: Parameters<AbortSignal['addEventListener']>) => {
          const [type, listener] = args;
          if (type === 'abort' && listener) activeAbortListeners.add(listener);
          originalAdd(...args);
        }) as AbortSignal['addEventListener'];
        signal.removeEventListener = ((...args: Parameters<AbortSignal['removeEventListener']>) => {
          const [type, listener] = args;
          if (type === 'abort' && listener) activeAbortListeners.delete(listener);
          if (removeThrows) throw new Error('removeEventListener failed during rollback');
          originalRemove(...args);
        }) as AbortSignal['removeEventListener'];
        Object.defineProperty(signal, property, {
          configurable: true,
          get() {
            throw failure;
          },
        });

        try {
          await expect(service.execute(command, undefined, { signal })).rejects.toBe(failure);
          expect({ property, removeThrows, handlerCalls, remainingListeners: activeAbortListeners.size }).toEqual({
            property,
            removeThrows,
            handlerCalls: 0,
            remainingListeners: 0,
          });
        } finally {
          await registration.dispose();
          await host.dispose();
        }
      }
    }
  });

  test('settles executions and completes disposal when callerSignal.removeEventListener throws', async () => {
    const command = defineCommand<void, string>('execution.signal-remove-throws');
    const failing = defineCommand<void, string>('execution.signal-remove-throws-rejected');
    const completion = createDeferred<string>();
    const rejectionCompletion = createDeferred<void>();
    const handlerFailure = new Error('handler rejected');
    const { host, service } = await activateCommandService();
    const registration = service.register(command, () => completion.promise);
    const failingRegistration = service.register(failing, async () => {
      await rejectionCompletion.promise;
      throw handlerFailure;
    });

    const createThrowingRemoveSignal = (): AbortSignal => {
      const controller = new AbortController();
      controller.signal.removeEventListener = (() => {
        throw new Error('removeEventListener failed');
      }) as AbortSignal['removeEventListener'];
      return controller.signal;
    };

    const unhandledRejections: unknown[] = [];
    const onUnhandledRejection = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on('unhandledRejection', onUnhandledRejection);

    try {
      const execution = service.execute(command, undefined, { signal: createThrowingRemoveSignal() });
      const disposal = registration.dispose();
      completion.resolve('done');

      await expect(execution).resolves.toBe('done');
      await disposal;

      const replacement = service.register(command, () => 'after-disposal');
      await expect(service.execute(command, undefined)).resolves.toBe('after-disposal');
      await replacement.dispose();

      const failingExecution = service.execute(failing, undefined, { signal: createThrowingRemoveSignal() });
      const hostDisposal = host.dispose();
      rejectionCompletion.resolve();

      await expect(failingExecution).rejects.toBe(handlerFailure);
      await hostDisposal;

      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandledRejections).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandledRejection);
      completion.resolve('done');
      rejectionCompletion.resolve();
      await registration.dispose();
      await failingRegistration.dispose();
      await host.dispose();
    }
  });

  test('reinstalls an empty Command Service after Provider disposal', async () => {
    const identity = defineCommand<string, string>('identity');
    const services: CommandService[] = [];
    const feature = definePlugin({
      requires: { commands: commandService },
      setup(context) {
        services.push(context.services.commands);
        const registration = context.services.commands.register(identity, (input) => input);
        context.own(() => registration.dispose());
      },
    });
    const host = createPluginHost();
    const firstProvider = host.install(commandPlugin);
    const consumer = host.install(feature);
    await Promise.all([firstProvider.whenActive(), consumer.whenActive()]);
    const firstService = services[0]!;
    await expect(firstService.execute(identity, 'first')).resolves.toBe('first');

    await firstProvider.dispose();
    await expect(firstService.execute(identity, 'late')).rejects.toMatchObject({ code: 'SERVICE_DISPOSED' });
    const nextActivation = consumer.whenActive();
    const secondProvider = host.install(commandPlugin);
    await Promise.all([secondProvider.whenActive(), nextActivation]);
    const secondService = services[1]!;

    expect(secondService).not.toBe(firstService);
    await expect(secondService.execute(identity, 'second')).resolves.toBe('second');
    await host.dispose();
  });

  test('rejects non-function handlers in register() with INVALID_COMMAND without polluting registrations', async () => {
    const command = defineCommand<number, number>('number.validate-handler');
    const forged = Object.freeze({ id: 'forged' }) as Command<void, void>;
    const { host, provider, service } = await activateCommandService();

    try {
      const invalidHandlers: ReadonlyArray<readonly [unknown, string]> = [
        [null, 'null'],
        [undefined, 'undefined'],
        [{ secret: 'domain-data' }, 'object'],
        [42, 'number'],
        ['not-a-function', 'string'],
      ];
      for (const [invalidHandler, receivedType] of invalidHandlers) {
        let caught: unknown;
        try {
          service.register(command, invalidHandler as never);
        } catch (error) {
          caught = error;
        }
        expect(caught).toBeInstanceOf(CommandError);
        expect(caught).toBeInstanceOf(NodeBraidError);
        expect(caught).toMatchObject({
          domain: 'plugin.command',
          code: 'INVALID_COMMAND',
          message: 'Command handler must be a function.',
          details: { commandId: 'number.validate-handler', receivedType },
        });
        expect(Object.isFrozen((caught as CommandError).details)).toBeTrue();
        expect(Object.keys((caught as CommandError).details)).toEqual(['commandId', 'receivedType']);
      }

      // Invalid-command check retains precedence over invalid-handler check.
      let forgedError: unknown;
      try {
        service.register(forged, null as never);
      } catch (error) {
        forgedError = error;
      }
      expect(forgedError).toBeInstanceOf(CommandError);
      expect(forgedError).toMatchObject({
        domain: 'plugin.command',
        code: 'INVALID_COMMAND',
        message: 'Command must be created with defineCommand().',
      });
      expect((forgedError as CommandError).details).toEqual({});
      expect(Object.keys((forgedError as CommandError).details)).toEqual([]);

      // Rejected registrations leave the command unregistered and reusable.
      await expect(service.execute(command, 1)).rejects.toMatchObject({
        domain: 'plugin.command',
        code: 'COMMAND_NOT_FOUND',
      });
      const registration = service.register(command, (value) => value + 1);

      // Invalid-handler check retains precedence over duplicate registration without disturbing the active handler.
      let activeInvalidHandlerError: unknown;
      try {
        service.register(command, null as never);
      } catch (error) {
        activeInvalidHandlerError = error;
      }
      expect(activeInvalidHandlerError).toBeInstanceOf(CommandError);
      expect(activeInvalidHandlerError).toMatchObject({
        domain: 'plugin.command',
        code: 'INVALID_COMMAND',
        message: 'Command handler must be a function.',
        details: { commandId: 'number.validate-handler', receivedType: 'null' },
      });
      expect(Object.keys((activeInvalidHandlerError as CommandError).details)).toEqual(['commandId', 'receivedType']);

      await expect(service.execute(command, 41)).resolves.toBe(42);
      await registration.dispose();

      // Post-disposal check retains precedence over handler validation.
      await provider.dispose();
      expectCommandError(() => service.register(command, null as never), 'SERVICE_DISPOSED');
    } finally {
      await host.dispose();
    }
  });

  test('assimilates native Promises without deadlocking disposal, leaking listeners/rejections, or reading .then twice', async () => {
    const nullThenCmd = defineCommand<void, string>('execution.promise-null-then');
    const throwingThenCmd = defineCommand<void, string>('execution.promise-throwing-then');
    const singleReadThenCmd = defineCommand<void, string>('execution.promise-single-read-then');
    const customThrowingThenableCmd = defineCommand<void, string>('execution.custom-throwing-thenable');
    const { host, service } = await activateCommandService();

    const unhandledRejections: unknown[] = [];
    const onUnhandledRejection = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on('unhandledRejection', onUnhandledRejection);

    const createTrackedSignal = () => {
      const controller = new AbortController();
      const activeListeners = new Set<unknown>();
      const signal = controller.signal;
      const originalAdd = signal.addEventListener.bind(signal);
      const originalRemove = signal.removeEventListener.bind(signal);
      signal.addEventListener = ((...args: Parameters<AbortSignal['addEventListener']>) => {
        if (args[0] === 'abort' && args[1]) activeListeners.add(args[1]);
        originalAdd(...args);
      }) as AbortSignal['addEventListener'];
      signal.removeEventListener = ((...args: Parameters<AbortSignal['removeEventListener']>) => {
        if (args[0] === 'abort' && args[1]) activeListeners.delete(args[1]);
        originalRemove(...args);
      }) as AbortSignal['removeEventListener'];
      return { signal, activeListeners };
    };

    try {
      // 1. Rejected native Promise with .then = null
      const origErr = new Error('orig-err');
      const regNull = service.register(nullThenCmd, () => {
        const p = Promise.reject(origErr);
        Object.defineProperty(p, 'then', { value: null, configurable: true });
        return p;
      });
      const trackedNull = createTrackedSignal();
      await expect(service.execute(nullThenCmd, undefined, { signal: trackedNull.signal })).rejects.toBe(origErr);
      expect(trackedNull.activeListeners.size).toBe(0);
      await expect(
        Promise.race([
          regNull.dispose().then(() => 'disposed'),
          new Promise<string>((resolve) => setTimeout(() => resolve('DEADLOCKED'), 100)),
        ]),
      ).resolves.toBe('disposed');
      const reRegNull = service.register(nullThenCmd, () => 're-registered');
      await expect(service.execute(nullThenCmd, undefined)).resolves.toBe('re-registered');
      await reRegNull.dispose();

      // 2. Rejected native Promise with throwing .then getter
      const origErr2 = new Error('orig-err-throwing-then');
      const regThrow = service.register(throwingThenCmd, () => {
        const p = Promise.reject(origErr2);
        Object.defineProperty(p, 'then', {
          configurable: true,
          get() {
            throw new Error('poisoned-then-getter');
          },
        });
        return p;
      });
      const trackedThrow = createTrackedSignal();
      await expect(service.execute(throwingThenCmd, undefined, { signal: trackedThrow.signal })).rejects.toBe(origErr2);
      expect(trackedThrow.activeListeners.size).toBe(0);
      await expect(
        Promise.race([
          regThrow.dispose().then(() => 'disposed'),
          new Promise<string>((resolve) => setTimeout(() => resolve('DEADLOCKED'), 100)),
        ]),
      ).resolves.toBe('disposed');

      // 3. Fulfilled native Promise with single-read .then getter
      let thenReads = 0;
      const regSingle = service.register(singleReadThenCmd, () => {
        const p = Promise.resolve('ok-b');
        Object.defineProperty(p, 'then', {
          configurable: true,
          get() {
            thenReads++;
            if (thenReads > 1) throw new Error('second-then-read');
            return Promise.prototype.then;
          },
        });
        return p;
      });
      const trackedSingle = createTrackedSignal();
      await expect(service.execute(singleReadThenCmd, undefined, { signal: trackedSingle.signal })).resolves.toBe(
        'ok-b',
      );
      expect(thenReads).toBeLessThanOrEqual(1);
      expect(trackedSingle.activeListeners.size).toBe(0);
      await regSingle.dispose();

      // 4. Custom non-Promise thenable whose .then getter throws
      const thenableError = new Error('custom-thenable-getter');
      const regCustom = service.register(customThrowingThenableCmd, () => ({
        get then(): PromiseLike<string>['then'] {
          throw thenableError;
        },
      }));
      const trackedCustom = createTrackedSignal();
      await expect(
        service.execute(customThrowingThenableCmd, undefined, { signal: trackedCustom.signal }),
      ).rejects.toBe(thenableError);
      expect(trackedCustom.activeListeners.size).toBe(0);
      await regCustom.dispose();

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandledRejections).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandledRejection);
      await host.dispose();
    }
  });

  test('validates execute() options and signal boundaries with single-read method capture and precondition precedence', async () => {
    const command = defineCommand<void, string>('execution.validate-options-signal');
    const forged = Object.freeze({ id: 'forged' }) as Command<void, string>;
    const { host, provider, service } = await activateCommandService();
    let handlerCalls = 0;

    try {
      // Precondition errors take precedence over invalid options/signal.
      await expect(service.execute(forged, undefined, null as never)).rejects.toMatchObject({
        domain: 'plugin.command',
        code: 'INVALID_COMMAND',
        message: 'Command must be created with defineCommand().',
      });
      await expect(service.execute(command, undefined, null as never)).rejects.toMatchObject({
        domain: 'plugin.command',
        code: 'COMMAND_NOT_FOUND',
      });

      const registration = service.register(command, () => {
        handlerCalls++;
        return 'ok';
      });

      // Invalid non-undefined options (null, primitives, Array including expando .signal, function).
      const expandoOptions = Object.assign([], { signal: new AbortController().signal });
      const invalidOptions: ReadonlyArray<readonly [unknown, string]> = [
        [null, 'null'],
        [42, 'number'],
        ['bad', 'string'],
        [false, 'boolean'],
        [expandoOptions, 'array'],
        [() => undefined, 'function'],
      ];
      for (const [badOptions, receivedType] of invalidOptions) {
        await expect(service.execute(command, undefined, badOptions as never)).rejects.toMatchObject({
          domain: 'plugin.command',
          code: 'INVALID_COMMAND',
          details: { commandId: 'execution.validate-options-signal', receivedType },
        });
      }

      // Invalid non-undefined options.signal (null, primitives, Array with expando methods, function).
      const expandoSignal = Object.assign([], {
        addEventListener() {},
        removeEventListener() {},
        aborted: false,
      });
      const invalidSignals: ReadonlyArray<readonly [unknown, string]> = [
        [null, 'null'],
        [false, 'boolean'],
        [0, 'number'],
        ['', 'string'],
        [expandoSignal, 'array'],
        [() => undefined, 'function'],
      ];
      for (const [badSignal, receivedType] of invalidSignals) {
        await expect(service.execute(command, undefined, { signal: badSignal as never })).rejects.toMatchObject({
          domain: 'plugin.command',
          code: 'INVALID_COMMAND',
          details: { commandId: 'execution.validate-options-signal', receivedType },
        });
      }

      // Missing addEventListener rejects with CommandError and short-circuits before reading removeEventListener.
      let removeReadsWhenAddInvalid = 0;
      const missingAddSignal = {
        aborted: false,
        get addEventListener() {
          return undefined;
        },
        get removeEventListener() {
          removeReadsWhenAddInvalid++;
          return () => {};
        },
      };
      await expect(service.execute(command, undefined, { signal: missingAddSignal as never })).rejects.toMatchObject({
        domain: 'plugin.command',
        code: 'INVALID_COMMAND',
        details: { commandId: 'execution.validate-options-signal' },
      });
      expect(removeReadsWhenAddInvalid).toBe(0);

      // Missing removeEventListener rejects with CommandError without invoking addEventListener.
      let addInvocationsWhenRemoveInvalid = 0;
      const missingRemoveSignal = {
        aborted: false,
        addEventListener() {
          addInvocationsWhenRemoveInvalid++;
        },
      };
      await expect(service.execute(command, undefined, { signal: missingRemoveSignal as never })).rejects.toMatchObject(
        {
          domain: 'plugin.command',
          code: 'INVALID_COMMAND',
          details: { commandId: 'execution.validate-options-signal' },
        },
      );
      expect(addInvocationsWhenRemoveInvalid).toBe(0);
      expect(handlerCalls).toBe(0);

      // Single-read capture and Reflect.apply binding for addEventListener/removeEventListener.
      let addReads = 0;
      let removeReads = 0;
      let addThis: unknown;
      let removeThis: unknown;
      const singleReadSignal = {
        aborted: false,
        get addEventListener() {
          addReads++;
          if (addReads > 1) throw new Error('addEventListener read twice');
          return function (this: unknown) {
            addThis = this;
          };
        },
        get removeEventListener() {
          removeReads++;
          if (removeReads > 1) throw new Error('removeEventListener read twice');
          return function (this: unknown) {
            removeThis = this;
          };
        },
      };
      await expect(service.execute(command, undefined, { signal: singleReadSignal as never })).resolves.toBe('ok');
      expect({
        addReads,
        removeReads,
        addThisBound: addThis === singleReadSignal,
        removeThisBound: removeThis === singleReadSignal,
      }).toEqual({
        addReads: 1,
        removeReads: 1,
        addThisBound: true,
        removeThisBound: true,
      });
      expect(handlerCalls).toBe(1);

      await registration.dispose();
      await provider.dispose();

      // SERVICE_DISPOSED takes precedence over invalid options.
      await expect(service.execute(command, undefined, null as never)).rejects.toMatchObject({
        domain: 'plugin.command',
        code: 'SERVICE_DISPOSED',
      });
    } finally {
      await host.dispose();
    }
  });
});

function expectCommandError(callback: () => unknown, code: CommandError['code']): void {
  try {
    callback();
    throw new Error(`Expected CommandError ${code}.`);
  } catch (error) {
    expect(error).toBeInstanceOf(CommandError);
    expect((error as CommandError).code).toBe(code);
  }
}

async function activateCommandService(): Promise<{
  readonly host: ReturnType<typeof createPluginHost>;
  readonly provider: PluginInstallation;
  readonly service: CommandService;
}> {
  let service: CommandService | undefined;
  const consumer = definePlugin({
    requires: { commands: commandService },
    setup(context) {
      service = context.services.commands;
    },
  });
  const host = createPluginHost();
  const provider = host.install(commandPlugin);
  const installation = host.install(consumer);
  await Promise.all([provider.whenActive(), installation.whenActive()]);
  if (!service) throw new Error('Expected Command Service to activate.');
  return { host, provider, service };
}

function createDeferred<T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}
