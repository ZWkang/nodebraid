import { definePlugin, defineService } from '@nodebraid/runtime-cordis';

import { getCommandId } from './command-definition';
import { CommandError } from './command-error';
import type {
  Command,
  CommandExecutionContext,
  CommandExecutionOptions,
  CommandHandler,
  CommandRegistration,
  CommandService,
} from './contracts';

type AnyCommand = Command<unknown, unknown>;
type AnyCommandHandler = CommandHandler<unknown, unknown>;

interface RunningExecution {
  readonly controller: AbortController;
  readonly settled: Promise<void>;
}

interface RegisteredCommand {
  readonly command: AnyCommand;
  readonly commandId: string;
  readonly handler: AnyCommandHandler;
  readonly executions: Set<RunningExecution>;
  disposePromise?: Promise<void>;
}

export const commandService = defineService<CommandService>('command');

export const commandPlugin = definePlugin({
  name: '@nodebraid/plugin-command',
  provides: { commands: commandService },
  setup(context) {
    const registrations = new Map<AnyCommand, RegisteredCommand>();
    const commandsById = new Map<string, RegisteredCommand>();
    let disposed = false;

    const assertActive = (): void => {
      if (disposed || context.signal.aborted) {
        throw new CommandError('SERVICE_DISPOSED', 'Command Service Activation has been disposed.');
      }
    };

    const getActiveRegistration = (command: unknown): RegisteredCommand => {
      assertActive();
      const commandId = getCommandId(command);
      const registration = registrations.get(command as AnyCommand);
      if (!registration || registration.disposePromise) {
        throw new CommandError(
          'COMMAND_NOT_FOUND',
          `Command "${commandId}" is not registered.`,
          Object.freeze({ commandId }),
        );
      }
      return registration;
    };

    const disposeRegistration = (registration: RegisteredCommand): Promise<void> => {
      if (registration.disposePromise) return registration.disposePromise;
      let completeDisposal!: () => void;
      // Publish the Promise before aborting because an abort listener may
      // synchronously re-enter dispose() and must receive the same result.
      registration.disposePromise = new Promise<void>((resolve) => {
        completeDisposal = resolve;
      });
      const executions = Array.from(registration.executions);
      for (const execution of executions) execution.controller.abort();
      // execute() treats disposePromise as unavailable, while both maps keep
      // the token and ID reserved until every already-started handler settles.
      void Promise.all(executions.map((execution) => execution.settled)).then(() => {
        if (registrations.get(registration.command) === registration) {
          registrations.delete(registration.command);
        }
        if (commandsById.get(registration.commandId) === registration) {
          commandsById.delete(registration.commandId);
        }
        completeDisposal();
      });
      return registration.disposePromise;
    };

    const service: CommandService = Object.freeze({
      register<Input, Output>(
        command: Command<Input, Output>,
        handler: CommandHandler<Input, Output>,
      ): CommandRegistration {
        assertActive();
        const commandId = getCommandId(command);
        if (typeof handler !== 'function') {
          throw new CommandError(
            'INVALID_COMMAND',
            'Command handler must be a function.',
            Object.freeze({
              commandId,
              receivedType: handler === null ? 'null' : typeof handler,
            }),
          );
        }
        if (registrations.has(command as AnyCommand) || commandsById.has(commandId)) {
          throw new CommandError(
            'COMMAND_ALREADY_REGISTERED',
            `Command "${commandId}" is already registered.`,
            Object.freeze({ commandId }),
          );
        }
        const registration: RegisteredCommand = {
          command: command as AnyCommand,
          commandId,
          handler: handler as AnyCommandHandler,
          executions: new Set(),
        };
        registrations.set(registration.command, registration);
        commandsById.set(commandId, registration);
        return Object.freeze({
          dispose() {
            return disposeRegistration(registration);
          },
        });
      },
      async execute<Input, Output>(
        command: Command<Input, Output>,
        input: Input,
        options?: CommandExecutionOptions,
      ): Promise<Output> {
        let activeRegistration = getActiveRegistration(command);
        let callerSignal: AbortSignal | undefined;
        let addEventListener:
          ((type: string, listener: () => void, options?: { readonly once?: boolean }) => void) | undefined;
        let removeEventListener: ((type: string, listener: () => void) => void) | undefined;
        if (options !== undefined) {
          if (typeof options !== 'object' || options === null || Array.isArray(options)) {
            throw new CommandError(
              'INVALID_COMMAND',
              'Command execution options must be an object.',
              Object.freeze({
                commandId: activeRegistration.commandId,
                receivedType: options === null ? 'null' : Array.isArray(options) ? 'array' : typeof options,
              }),
            );
          }
          const rawSignal = Reflect.get(options, 'signal');
          // Caller-owned options and signal hooks can re-enter disposal before
          // execution is admitted.
          activeRegistration = getActiveRegistration(command);
          if (rawSignal !== undefined) {
            if (typeof rawSignal !== 'object' || rawSignal === null || Array.isArray(rawSignal)) {
              throw new CommandError(
                'INVALID_COMMAND',
                'Command execution signal must be an AbortSignal.',
                Object.freeze({
                  commandId: activeRegistration.commandId,
                  receivedType: rawSignal === null ? 'null' : Array.isArray(rawSignal) ? 'array' : typeof rawSignal,
                }),
              );
            }
            const rawAdd = Reflect.get(rawSignal, 'addEventListener');
            activeRegistration = getActiveRegistration(command);
            if (typeof rawAdd !== 'function') {
              throw new CommandError(
                'INVALID_COMMAND',
                'Command execution signal must provide addEventListener and removeEventListener functions.',
                Object.freeze({ commandId: activeRegistration.commandId }),
              );
            }
            const rawRemove = Reflect.get(rawSignal, 'removeEventListener');
            activeRegistration = getActiveRegistration(command);
            if (typeof rawRemove !== 'function') {
              throw new CommandError(
                'INVALID_COMMAND',
                'Command execution signal must provide addEventListener and removeEventListener functions.',
                Object.freeze({ commandId: activeRegistration.commandId }),
              );
            }
            callerSignal = rawSignal as AbortSignal;
            addEventListener = rawAdd as (
              type: string,
              listener: () => void,
              options?: { readonly once?: boolean },
            ) => void;
            removeEventListener = rawRemove as (type: string, listener: () => void) => void;
          }
        }
        const controller = new AbortController();
        const abort = () => {
          if (!controller.signal.aborted) controller.abort(callerSignal?.reason);
        };
        let listenerAttached = false;
        const detachCallerSignal = (): void => {
          if (!listenerAttached || !callerSignal || !removeEventListener) return;
          listenerAttached = false;
          try {
            Reflect.apply(removeEventListener, callerSignal, ['abort', abort]);
          } catch {
            // Caller-owned signal cleanup must not prevent execution settlement
            // or mask admission errors.
          }
        };
        if (callerSignal && addEventListener) {
          try {
            Reflect.apply(addEventListener, callerSignal, ['abort', abort, { once: true }]);
            listenerAttached = true;
            activeRegistration = getActiveRegistration(command);
            const callerAborted = callerSignal.aborted;
            activeRegistration = getActiveRegistration(command);
            if (callerAborted) {
              abort();
              detachCallerSignal();
              activeRegistration = getActiveRegistration(command);
            }
          } catch (error) {
            detachCallerSignal();
            throw error;
          }
        }
        const commandId = activeRegistration.commandId;
        let settleExecution!: () => void;
        const settled = new Promise<void>((resolve) => {
          settleExecution = resolve;
        });
        const execution: RunningExecution = { controller, settled };
        // Track before invoking so synchronous handler code can dispose or
        // re-enter the Service without escaping lifecycle ownership.
        activeRegistration.executions.add(execution);
        const executionContext: CommandExecutionContext = Object.freeze({
          commandId,
          signal: controller.signal,
        });
        try {
          return await (activeRegistration.handler as CommandHandler<Input, Output>)(input, executionContext);
        } finally {
          finishExecution();
        }

        function finishExecution(): void {
          activeRegistration.executions.delete(execution);
          try {
            detachCallerSignal();
          } finally {
            settleExecution();
          }
        }
      },
    });
    context.own(async () => {
      disposed = true;
      const remainingRegistrations = Array.from(registrations.values());
      await Promise.all(remainingRegistrations.map((registration) => disposeRegistration(registration)));
    });
    return { commands: service };
  },
});
