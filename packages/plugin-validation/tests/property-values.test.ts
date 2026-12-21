import { expect, test } from 'bun:test';
import vm from 'node:vm';
import type { DiagnosticFault } from '@nodebraid/diagnostics';
import { edgeId, nodeId } from '@nodebraid/kernel';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { portPlugin } from '@nodebraid/plugin-port';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  createValidationRulePlugin,
  validationDiagnosticEvents,
  validationPlugin,
  validationService,
  type ValidationFinding,
  type ValidationRuleContribution,
  type ValidationService,
} from '../src';

async function createHarness() {
  const faults: DiagnosticFault[] = [];
  const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
  host.install(kernelPlugin);
  host.install(portPlugin);
  host.install(validationPlugin);
  let kernel!: KernelService;
  let validation!: ValidationService;
  const consumer = host.install(
    definePlugin({
      requires: { kernel: kernelService, validation: validationService },
      setup(context) {
        kernel = context.services.kernel;
        validation = context.services.validation;
      },
    }),
  );
  await consumer.whenActive();
  kernel.transact((tx) => {
    tx.nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null });
  });
  return { host, kernel, validation, faults };
}

test('rule registration retains the single-read property values that passed validation', async () => {
  const { host, validation } = await createHarness();
  let idReads = 0;
  let scopeReads = 0;
  let validateReads = 0;
  const validate = () => [{ code: 'OK', severity: 'info' as const, message: 'Captured.' }];
  const rule = {
    get id() {
      idReads += 1;
      return idReads === 1 ? 'captured.rule' : 42;
    },
    get scope() {
      scopeReads += 1;
      return scopeReads === 1 ? 'node' : 'invalid';
    },
    get validate() {
      validateReads += 1;
      return validateReads === 1 ? validate : null;
    },
  } as unknown as ValidationRuleContribution;

  try {
    const registration = validation.register(rule);
    expect(validation.getSnapshot().issues).toHaveLength(1);
    expect(() => validation.register({ id: 'captured.rule', scope: 'node', validate: () => [] })).toThrow(
      expect.objectContaining({ domain: 'plugin.validation', code: 'RULE_ALREADY_REGISTERED' }),
    );
    registration.dispose();
    expect(validation.getSnapshot().issues).toEqual([]);
    expect(idReads).toBe(1);
    expect(scopeReads).toBe(1);
    expect(validateReads).toBe(1);
  } finally {
    await host.dispose();
  }
});

test('finding capture reads each property once and isolates malformed findings', async () => {
  const { host, validation, faults } = await createHarness();
  let codeReads = 0;
  let severityReads = 0;
  let messageReads = 0;
  let targetReads = 0;
  let kindReads = 0;
  let nodeIdReads = 0;
  let portIdReads = 0;

  const target = {
    get kind() {
      kindReads += 1;
      return kindReads === 1 ? 'node' : 'bad';
    },
    get nodeId() {
      nodeIdReads += 1;
      return nodeIdReads === 1 ? nodeId('n1') : '';
    },
    get portId() {
      portIdReads += 1;
      return portIdReads === 1 ? 'out' : 99;
    },
  };
  const finding = {
    get code() {
      codeReads += 1;
      return codeReads === 1 ? 'CAPTURED_CODE' : '';
    },
    get severity() {
      severityReads += 1;
      return severityReads === 1 ? 'warning' : 'invalid';
    },
    get message() {
      messageReads += 1;
      return messageReads === 1 ? 'Captured message.' : '';
    },
    get target() {
      targetReads += 1;
      return targetReads === 1 ? target : null;
    },
  } as unknown as ValidationFinding;

  try {
    validation.register({
      id: 'captured.finding',
      scope: 'node',
      validate: () => [finding],
    });
    expect(validation.getSnapshot().issues).toEqual([
      {
        ruleId: 'captured.finding',
        code: 'CAPTURED_CODE',
        severity: 'warning',
        message: 'Captured message.',
        target: { kind: 'node', nodeId: nodeId('n1'), portId: 'out' },
      },
    ]);
    expect([codeReads, severityReads, messageReads, targetReads, kindReads, nodeIdReads, portIdReads]).toEqual([
      1, 1, 1, 1, 1, 1, 1,
    ]);

    for (const malformed of [
      null,
      { code: '', severity: 'error', message: 'msg' },
      { code: 'C', severity: 'critical', message: 'msg' },
      { code: 'C', severity: 'error', message: '' },
      { code: 'C', severity: 'error', message: 'msg', extra: true },
      { code: 'C', severity: 'error', message: 'msg', target: { kind: 'graph' } },
      { code: 'C', severity: 'error', message: 'msg', target: { kind: 'node', nodeId: nodeId('other') } },
    ]) {
      const reg = validation.register({
        id: 'malformed.finding',
        scope: 'node',
        validate: () => [malformed as unknown as ValidationFinding],
      });
      expect(validation.getSnapshot().failedRuleIds).toContain('malformed.finding');
      reg.dispose();
    }
    expect(faults.filter((fault) => fault.event.name === validationDiagnosticEvents.ruleFault)).toHaveLength(7);
  } finally {
    await host.dispose();
  }
});

test('malformed rule contributions and unknown own fields fail explicitly with INVALID_RULE', async () => {
  const { host, validation } = await createHarness();
  try {
    for (const malformed of [
      null,
      { id: '', scope: 'node', validate: () => [] },
      { id: 'r', scope: 'bad', validate: () => [] },
      { id: 'r', scope: 'node', validate: null },
      { id: 'r', scope: 'node', validate: () => [], extra: true },
    ]) {
      expect(() => validation.register(malformed as unknown as ValidationRuleContribution)).toThrow(
        expect.objectContaining({ domain: 'plugin.validation', code: 'INVALID_RULE' }),
      );
      expect(() => createValidationRulePlugin(malformed as unknown as ValidationRuleContribution)).toThrow(
        expect.objectContaining({ domain: 'plugin.validation', code: 'INVALID_RULE' }),
      );
    }
    expect(() => validation.subscribe(null as unknown as () => void)).toThrow(
      expect.objectContaining({ domain: 'plugin.validation', code: 'INVALID_SUBSCRIBER' }),
    );
  } finally {
    await host.dispose();
  }
});

test('edge-scoped rules validate single-read edge targets and reject mismatched target kinds', async () => {
  const { host, kernel, validation } = await createHarness();
  const n1 = nodeId('n1');
  const n2 = nodeId('n2');
  const e1 = edgeId('e1');
  try {
    kernel.transact((tx) => {
      tx.nodes.add({ id: n2, type: 'task', position: { x: 100, y: 0 }, data: null });
      tx.edges.add({ id: e1, type: 'flow', source: { nodeId: n1 }, target: { nodeId: n2 }, data: null });
    });

    let kindReads = 0;
    let edgeIdReads = 0;
    const target = {
      get kind() {
        kindReads += 1;
        return kindReads === 1 ? 'edge' : 'invalid';
      },
      get edgeId() {
        edgeIdReads += 1;
        return edgeIdReads === 1 ? e1 : '';
      },
    };
    validation.register({
      id: 'edge.target.ok',
      scope: 'edge',
      validate: () => [
        {
          code: 'EDGE_OK',
          severity: 'info',
          message: 'Edge target captured.',
          target: target as unknown as NonNullable<ValidationFinding['target']>,
        },
      ],
    });
    expect(validation.getSnapshot().edges).toEqual([
      {
        edgeId: e1,
        issues: [
          {
            ruleId: 'edge.target.ok',
            code: 'EDGE_OK',
            severity: 'info',
            message: 'Edge target captured.',
            target: { kind: 'edge', edgeId: e1 },
          },
        ],
      },
    ]);
    expect([kindReads, edgeIdReads]).toEqual([1, 1]);

    for (const badTarget of [
      { kind: 'edge', edgeId: edgeId('other') },
      { kind: 'node', nodeId: n1 },
      { kind: 'graph' },
    ]) {
      const reg = validation.register({
        id: 'edge.target.bad',
        scope: 'edge',
        validate: () => [
          {
            code: 'BAD',
            severity: 'error',
            message: 'Wrong target.',
            target: badTarget as NonNullable<ValidationFinding['target']>,
          },
        ],
      });
      expect(validation.getSnapshot().failedRuleIds).toContain('edge.target.bad');
      reg.dispose();
    }
  } finally {
    await host.dispose();
  }
});

test('thenable handling reads .then once on Promises and classifies non-native Promise.prototype objects as ASYNC_RULE_UNSUPPORTED', async () => {
  const { host, validation, faults } = await createHarness();
  try {
    let thenReads = 0;
    let catchReads = 0;
    const rejected = Promise.reject(new Error('rejected async rule'));
    const thenKey = 'then';
    const catchKey = 'catch';
    Object.defineProperty(rejected, thenKey, {
      configurable: true,
      get() {
        thenReads += 1;
        if (thenReads > 1) throw new Error('second .then read');
        return Promise.prototype.then;
      },
    });
    Object.defineProperty(rejected, catchKey, {
      configurable: true,
      get() {
        catchReads += 1;
        return Promise.prototype.catch;
      },
    });

    const promiseReg = validation.register({
      id: 'async.promise',
      scope: 'graph',
      validate: (() => rejected) as unknown as Extract<ValidationRuleContribution, { scope: 'graph' }>['validate'],
    });
    expect([thenReads, catchReads]).toEqual([1, 0]);
    expect(faults).toHaveLength(1);
    expect(faults[0]?.error).toMatchObject({ domain: 'plugin.validation', code: 'ASYNC_RULE_UNSUPPORTED' });
    promiseReg.dispose();

    const nonNativePromise = Object.create(Promise.prototype);
    const nonNativeReg = validation.register({
      id: 'async.non-native',
      scope: 'graph',
      validate: (() => nonNativePromise) as unknown as Extract<
        ValidationRuleContribution,
        { scope: 'graph' }
      >['validate'],
    });
    expect(faults).toHaveLength(2);
    expect(faults[1]?.error).toMatchObject({ domain: 'plugin.validation', code: 'ASYNC_RULE_UNSUPPORTED' });
    expect(validation.getSnapshot().failedRuleIds).toEqual(['async.non-native']);
    nonNativeReg.dispose();
  } finally {
    await host.dispose();
  }
});

test('findings array capture reads .length once, bounds mutating arrays, and rejects bad Proxy lengths cleanly', async () => {
  const { host, validation, faults } = await createHarness();
  try {
    let lengthReads = 0;
    const backing: unknown[] = [undefined];
    Object.defineProperty(backing, 0, {
      configurable: true,
      enumerable: true,
      get() {
        backing.push({ code: 'APPENDED', severity: 'error', message: 'Must not loop forever.' });
        return { code: 'FIRST', severity: 'warning', message: 'Captured once.' };
      },
    });
    const proxyFindings = new Proxy(backing, {
      get(target, property, receiver) {
        if (property === 'length') lengthReads += 1;
        return Reflect.get(target, property, receiver);
      },
    });

    const okReg = validation.register({
      id: 'findings.single-length',
      scope: 'graph',
      validate: () => proxyFindings as unknown as readonly ValidationFinding[],
    });
    expect(lengthReads).toBe(1);
    expect(validation.getSnapshot().issues.map((issue) => issue.code)).toEqual(['FIRST']);
    expect(faults).toEqual([]);
    okReg.dispose();

    let valueOfCalls = 0;
    const badLengths: unknown[] = [
      1n,
      Symbol('len'),
      null,
      false,
      '',
      '0',
      {
        valueOf() {
          valueOfCalls += 1;
          return 0;
        },
      },
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      0x1_0000_0000,
    ];
    for (let i = 0; i < badLengths.length; i += 1) {
      const badLength = badLengths[i];
      const badProxy = new Proxy([], {
        get(target, property, receiver) {
          if (property === 'length') return badLength;
          return Reflect.get(target, property, receiver);
        },
      });
      const reg = validation.register({
        id: `findings.bad-length.${i}`,
        scope: 'graph',
        validate: () => badProxy as unknown as readonly ValidationFinding[],
      });
      expect(faults[faults.length - 1]?.error).toMatchObject({
        domain: 'plugin.validation',
        code: 'INVALID_FINDING',
      });
      reg.dispose();
    }
    expect(valueOfCalls).toBe(0);
  } finally {
    await host.dispose();
  }
});

test('suppresses cross-realm rejected Promises and ignores throwing getPrototypeOf traps on async rules', async () => {
  const { host, validation, faults } = await createHarness();
  const unhandledRejections: unknown[] = [];
  const onUnhandledRejection = (reason: unknown) => {
    unhandledRejections.push(reason);
  };
  process.on('unhandledRejection', onUnhandledRejection);

  try {
    const crossRealmRejected = vm.runInNewContext('Promise.reject(new Error("cross-realm async rule"))');
    const crossRealmReg = validation.register({
      id: 'async.cross-realm',
      scope: 'graph',
      validate: (() => crossRealmRejected) as unknown as Extract<
        ValidationRuleContribution,
        { scope: 'graph' }
      >['validate'],
    });
    expect(faults).toHaveLength(1);
    expect(faults[0]?.error).toMatchObject({ domain: 'plugin.validation', code: 'ASYNC_RULE_UNSUPPORTED' });
    crossRealmReg.dispose();

    let customThenCalls = 0;
    const hostileThenableProxy = new Proxy(
      {
        then() {
          customThenCalls += 1;
        },
      },
      {
        getPrototypeOf() {
          throw new Error('blocked getPrototypeOf');
        },
      },
    );
    const hostileReg = validation.register({
      id: 'async.hostile-proxy',
      scope: 'graph',
      validate: (() => hostileThenableProxy) as unknown as Extract<
        ValidationRuleContribution,
        { scope: 'graph' }
      >['validate'],
    });
    expect(faults).toHaveLength(2);
    expect(faults[1]?.error).toMatchObject({ domain: 'plugin.validation', code: 'ASYNC_RULE_UNSUPPORTED' });
    expect(customThenCalls).toBe(0);
    hostileReg.dispose();

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(unhandledRejections).toEqual([]);
  } finally {
    process.off('unhandledRejection', onUnhandledRejection);
    await host.dispose();
  }
});
