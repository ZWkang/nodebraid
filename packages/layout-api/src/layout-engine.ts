import type { LayoutCapabilities, LayoutEngine, LayoutEngineDefinition } from './contracts';
import { assertLayoutCapabilities } from './capability-validation';
import { describeValueType, LayoutError } from './layout-error';
import { validateLayoutProposal } from './proposal-validation';

const requiredCapabilities = ['incremental', 'fixedNodes', 'selfLoops'] as const;
const optionalCapabilities = ['nested', 'subset', 'ports', 'edgeRouting'] as const;

function captureCapabilities(suppliedCapabilities: LayoutCapabilities): LayoutCapabilities {
  if (
    typeof suppliedCapabilities !== 'object' ||
    suppliedCapabilities === null ||
    Array.isArray(suppliedCapabilities)
  ) {
    throw new LayoutError(
      'INVALID_REQUEST',
      'Layout Engine capabilities must be an object.',
      Object.freeze({
        issue: 'INVALID_CAPABILITIES',
        receivedType: Array.isArray(suppliedCapabilities) ? 'array' : describeValueType(suppliedCapabilities),
      }),
    );
  }
  const capabilityValues = { ...suppliedCapabilities };
  // Preserve own values and capture declared flags that a spread cannot enumerate.
  for (const capability of requiredCapabilities) {
    if (!Object.hasOwn(capabilityValues, capability)) {
      capabilityValues[capability] = suppliedCapabilities[capability];
    }
  }
  for (const capability of optionalCapabilities) {
    if (!Object.hasOwn(capabilityValues, capability) && capability in suppliedCapabilities) {
      const value = suppliedCapabilities[capability];
      if (value !== undefined) {
        capabilityValues[capability] = value;
      }
    }
  }
  return Object.freeze(capabilityValues);
}

function memoizeObjectForSingleCall<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || !isPlainObject(value)) {
    return value;
  }
  const wrapped = new WeakMap<object, object>();
  const wrap = (target: object): object => {
    const existing = wrapped.get(target);
    if (existing) return existing;
    const cache = new Map<PropertyKey, unknown>();
    const proxy = new Proxy(target, {
      get(obj, key) {
        if (cache.has(key)) return cache.get(key);
        const raw = Reflect.get(obj, key, obj);
        const descriptor = Object.getOwnPropertyDescriptor(obj, key);
        const immutableOwn = descriptor !== undefined && !descriptor.configurable && descriptor.writable === false;
        const result =
          !immutableOwn && typeof raw === 'object' && raw !== null && !Array.isArray(raw) && isPlainObject(raw)
            ? wrap(raw)
            : raw;
        cache.set(key, result);
        return result;
      },
    });
    wrapped.set(target, proxy);
    return proxy;
  };
  return wrap(value) as T;
}

function isPlainObject(value: object): boolean {
  try {
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  } catch {
    return false;
  }
}

export function defineLayoutEngine<Config>(definition: LayoutEngineDefinition<Config>): LayoutEngine<Config> {
  const capabilities = captureCapabilities(definition.capabilities);
  const id = definition.id;
  const compute = definition.compute;
  const rawResolveCapabilities = definition.resolveCapabilities;
  if (rawResolveCapabilities !== undefined && typeof rawResolveCapabilities !== 'function') {
    throw new TypeError('Layout Engine resolveCapabilities must be a function.');
  }
  const resolveCapabilities =
    rawResolveCapabilities === undefined
      ? undefined
      : (config: Config): LayoutCapabilities => captureCapabilities(rawResolveCapabilities.call(definition, config));
  const engine: LayoutEngine<Config> = {
    id,
    capabilities,
    ...(resolveCapabilities === undefined ? {} : { resolveCapabilities }),
    async compute(input, config, context) {
      context.signal.throwIfAborted();
      const effectiveConfig = resolveCapabilities ? memoizeObjectForSingleCall(config) : config;
      const effectiveCapabilities = resolveCapabilities ? resolveCapabilities(effectiveConfig) : capabilities;
      assertLayoutCapabilities(id, effectiveCapabilities, input);
      const proposal = await compute.call(definition, input, effectiveConfig, context);
      context.signal.throwIfAborted();
      return validateLayoutProposal(input, proposal);
    },
  };
  return Object.freeze(engine);
}
