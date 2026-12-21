import type { ELK, ELKConstructorArguments } from 'elkjs/lib/elk-api.js';

import type { ElkGraphLike, ElkInstanceLike, ElkWorkerLike } from './contracts';

type ElkConstructor = new (args?: ELKConstructorArguments) => ELK;

let elkApiConstructorPromise: Promise<ElkConstructor> | undefined;

export function createCachedElkLoader(
  loader: () => ElkInstanceLike | PromiseLike<ElkInstanceLike>,
): () => Promise<ElkInstanceLike> {
  let cached: Promise<ElkInstanceLike> | undefined;
  return () => {
    if (!cached) {
      const pending = Promise.resolve()
        .then(() => loader())
        .catch((error: unknown) => {
          if (cached === pending) cached = undefined;
          throw error;
        });
      cached = pending;
    }
    return cached;
  };
}

export const getElk: () => Promise<ElkInstanceLike> = createCachedElkLoader(createBundledElk);

async function createBundledElk(): Promise<ElkInstanceLike> {
  const selfDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'self');
  const bunRuntime = Reflect.get(globalThis, 'Bun') !== undefined;
  if (bunRuntime && !Reflect.deleteProperty(globalThis, 'self')) {
    throw new Error('ELK cannot initialize because the Bun self global is not configurable.');
  }
  try {
    const module = await import('elkjs/lib/elk.bundled.js');
    return new module.default() as unknown as ElkInstanceLike;
  } finally {
    if (bunRuntime && selfDescriptor) Object.defineProperty(globalThis, 'self', selfDescriptor);
  }
}

function getElkApiConstructor(): Promise<ElkConstructor> {
  if (!elkApiConstructorPromise) {
    const pending = import('elkjs/lib/elk-api.js')
      .then((module) => module.default)
      .catch((error: unknown) => {
        if (elkApiConstructorPromise === pending) elkApiConstructorPromise = undefined;
        throw error;
      });
    elkApiConstructorPromise = pending;
  }
  return elkApiConstructorPromise;
}

export async function awaitWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  // Attach rejection handler before throwIfAborted() so a rejected promise passed alongside
  // an already-aborted signal never leaks an unhandledRejection.
  promise.catch(() => {});
  signal.throwIfAborted();
  let onAbort: (() => void) | undefined;
  try {
    const abortPromise = new Promise<never>((_resolve, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) reject(signal.reason);
    });
    // Prevent unhandled rejections if the other race branch wins first.
    abortPromise.catch(() => {});
    return await Promise.race([promise, abortPromise]);
  } finally {
    if (onAbort) {
      try {
        signal.removeEventListener('abort', onAbort);
      } catch {
        // Best-effort abort listener cleanup must not mask settlement.
      }
    }
  }
}

export async function runElkLayout(
  instance: ElkInstanceLike,
  graph: ElkGraphLike,
  signal: AbortSignal,
): Promise<ElkGraphLike> {
  signal.throwIfAborted();
  const layoutPromise = new Promise<ElkGraphLike>((resolve, reject) => {
    try {
      resolve(instance.layout(graph));
    } catch (error) {
      reject(error);
    }
  });
  return await awaitWithAbort(layoutPromise, signal);
}

export async function runElkWithWorker(
  workerFactory: () => ElkWorkerLike,
  graph: ElkGraphLike,
  signal: AbortSignal,
): Promise<ElkGraphLike> {
  signal.throwIfAborted();
  const ElkApi = await awaitWithAbort(getElkApiConstructor(), signal);
  signal.throwIfAborted();
  let worker: ElkWorkerLike | undefined;
  let terminated = false;
  let elk: ELK | undefined;
  const terminate = () => {
    if (terminated) return;
    terminated = true;
    try {
      if (elk !== undefined) {
        elk.terminateWorker();
      } else {
        worker?.terminate();
      }
    } catch {
      // Best-effort worker cleanup.
    }
  };
  let onAbort: (() => void) | undefined;
  let onWorkerError: ((event: unknown) => void) | undefined;
  try {
    worker = workerFactory();
    signal.throwIfAborted();
    const activeWorker = worker;
    let rejectCancelOrError!: (reason: unknown) => void;
    const cancelOrError = new Promise<never>((_resolve, reject) => {
      rejectCancelOrError = reject;
      onAbort = () => {
        terminate();
        reject(signal.reason);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      if (
        typeof activeWorker === 'object' &&
        activeWorker !== null &&
        typeof activeWorker.addEventListener === 'function'
      ) {
        onWorkerError = (event: unknown) => {
          terminate();
          reject(extractWorkerError(event));
        };
        activeWorker.addEventListener('error', onWorkerError);
      }
    });
    // Prevent unhandled rejections if the other branch settles first or errors synchronously.
    cancelOrError.catch(() => {});
    signal.throwIfAborted();
    if (terminated) {
      return await cancelOrError;
    }
    const elkWorker =
      typeof activeWorker === 'object' && activeWorker !== null && typeof activeWorker.postMessage === 'function'
        ? createRegisterGuardedWorker(activeWorker, (error) => {
            terminate();
            rejectCancelOrError(error);
          })
        : activeWorker;
    elk = new ElkApi({ workerFactory: () => elkWorker as unknown as Worker });
    signal.throwIfAborted();
    if (terminated) {
      return await cancelOrError;
    }
    const activeElk = elk;
    const layoutPromise = new Promise<ElkGraphLike>((resolve, reject) => {
      try {
        resolve(activeElk.layout(graph as Parameters<ELK['layout']>[0]) as Promise<ElkGraphLike>);
      } catch (error) {
        reject(error);
      }
    });
    layoutPromise.catch(() => {});
    return await Promise.race([layoutPromise, cancelOrError]);
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
    if (onWorkerError && worker !== undefined && typeof worker.removeEventListener === 'function') {
      worker.removeEventListener('error', onWorkerError);
    }
    terminate();
  }
}

function createRegisterGuardedWorker(
  worker: ElkWorkerLike,
  onRegisterFailure: (error: unknown) => void,
): ElkWorkerLike {
  let elkOnMessage: ((event: { readonly data: unknown }) => void) | null = null;
  let hasRegisterId = false;
  let registerMessageId: unknown;

  return {
    get onmessage() {
      return elkOnMessage;
    },
    set onmessage(handler: ((event: { readonly data: unknown }) => void) | null) {
      elkOnMessage = handler;
      worker.onmessage =
        handler === null
          ? null
          : (event) => {
              const data = event?.data as { readonly id?: unknown; readonly error?: unknown } | null | undefined;
              if (hasRegisterId && typeof data === 'object' && data !== null && data.id === registerMessageId) {
                hasRegisterId = false;
                if (data.error) {
                  onRegisterFailure(data.error);
                  // Settle elkjs's unguarded constructor register promise (which uses .catch(console.err)).
                  handler({ data: { id: registerMessageId, data: {} } });
                  return;
                }
              }
              handler(event);
            };
    },
    postMessage(message: unknown) {
      const msg =
        typeof message === 'object' && message !== null
          ? (message as { readonly cmd?: unknown; readonly id?: unknown })
          : undefined;
      if (msg?.cmd === 'register') {
        registerMessageId = msg.id;
        hasRegisterId = true;
        try {
          worker.postMessage(message);
        } catch (error) {
          hasRegisterId = false;
          onRegisterFailure(error);
          // Resolve elkjs's unguarded constructor register promise so it never leaks an unhandledRejection.
          elkOnMessage?.({ data: { id: msg.id, data: {} } });
        }
        return;
      }
      worker.postMessage(message);
    },
    terminate() {
      worker.terminate();
    },
  };
}

function extractWorkerError(event: unknown): unknown {
  if (typeof event === 'object' && event !== null) {
    if ('error' in event) {
      const err = (event as { readonly error?: unknown }).error;
      if (err !== undefined && err !== null) return err;
    }
    if ('message' in event) {
      const msg = (event as { readonly message?: unknown }).message;
      if (msg !== undefined && msg !== null) return new Error(String(msg));
    }
  }
  return new Error('ELK Worker encountered an error.');
}
