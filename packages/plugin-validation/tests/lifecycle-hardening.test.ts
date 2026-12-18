import { describe, expect, test } from 'bun:test';

import type { DiagnosticFault } from '@nodebraid/diagnostics';
import { nodeId, type CanvasNode } from '@nodebraid/kernel';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { portPlugin, portService, type PortService } from '@nodebraid/plugin-port';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';
import type { ValidationSnapshot } from '@nodebraid/validation-api';

import {
  ValidationError,
  validationDiagnosticEvents,
  validationPlugin,
  validationService,
  type ValidationRuleContribution,
  type ValidationService,
} from '../src';

function createTaskNode(id: string): CanvasNode {
  return {
    id: nodeId(id),
    type: 'task',
    position: { x: 0, y: 0 },
    size: { width: 120, height: 60 },
    data: null,
  };
}

async function createValidationHarness() {
  const faults: DiagnosticFault[] = [];
  const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
  host.install(kernelPlugin);
  host.install(portPlugin);
  host.install(validationPlugin);
  let kernel!: KernelService;
  let ports!: PortService;
  let validation!: ValidationService;
  const consumer = host.install(
    definePlugin({
      requires: { kernel: kernelService, ports: portService, validation: validationService },
      setup(context) {
        kernel = context.services.kernel;
        ports = context.services.ports;
        validation = context.services.validation;
      },
    }),
  );
  await consumer.whenActive();
  return { host, kernel, ports, validation, faults };
}

describe('@nodebraid/plugin-validation lifecycle hardening', () => {
  test('rejects register() with SERVICE_DISPOSED when input getter disposes the activation', async () => {
    const { host, validation } = await createValidationHarness();
    let disposePromise: Promise<void> | undefined;
    try {
      const contribution = {
        get id() {
          disposePromise = host.dispose();
          return 'rule.disposes-on-read';
        },
        scope: 'graph' as const,
        validate: () => [],
      };
      expect(() => validation.register(contribution)).toThrow(
        new ValidationError('SERVICE_DISPOSED', 'Validation Service Activation has been disposed.'),
      );
      await disposePromise;
    } finally {
      await host.dispose();
    }
  });

  test('delivers reentrant subscriber updates via BFS without duplicating the same ValidationSnapshot', async () => {
    const { host, validation, faults } = await createValidationHarness();
    try {
      const sub1Generations: number[] = [];
      const sub2Snapshots: ValidationSnapshot[] = [];
      const beforeRegisterSubGenerations: number[] = [];
      const afterRegisterSubGenerations: number[] = [];
      let triggered = false;

      validation.subscribe(() => {
        const current = validation.getSnapshot();
        sub1Generations.push(current.ruleGeneration);
        if (!triggered) {
          triggered = true;
          validation.subscribe(() => {
            beforeRegisterSubGenerations.push(validation.getSnapshot().ruleGeneration);
          });
          validation.register({ id: 'rule.reentrant', scope: 'graph', validate: () => [] });
          validation.subscribe(() => {
            afterRegisterSubGenerations.push(validation.getSnapshot().ruleGeneration);
          });
        }
      });
      validation.subscribe(() => {
        sub2Snapshots.push(validation.getSnapshot());
      });

      validation.register({ id: 'rule.initial', scope: 'graph', validate: () => [] });

      expect(sub1Generations).toEqual([1, 2]);
      expect(sub2Snapshots).toHaveLength(1);
      expect(sub2Snapshots[0]?.ruleGeneration).toBe(2);
      expect(beforeRegisterSubGenerations).toEqual([2]);
      expect(afterRegisterSubGenerations).toEqual([]);

      validation.register({ id: 'rule.third', scope: 'graph', validate: () => [] });
      expect(sub1Generations).toEqual([1, 2, 3]);
      expect(sub2Snapshots.map((snapshot) => snapshot.ruleGeneration)).toEqual([2, 3]);
      expect(beforeRegisterSubGenerations).toEqual([2, 3]);
      expect(afterRegisterSubGenerations).toEqual([3]);
      expect(faults).toEqual([]);
    } finally {
      await host.dispose();
    }
  });

  test('captures kernel commits and port invalidations triggered during initial port snapshot resolution', async () => {
    const host = createPluginHost();
    try {
      host.install(kernelPlugin);
      host.install(portPlugin);
      let kernel!: KernelService;
      let ports!: PortService;
      const bootstrap = host.install(
        definePlugin({
          requires: { kernel: kernelService, ports: portService },
          setup(context) {
            kernel = context.services.kernel;
            ports = context.services.ports;
          },
        }),
      );
      await bootstrap.whenActive();

      kernel.transact((transaction) => {
        transaction.nodes.add(createTaskNode('n1'));
      });

      let triggeredCommit = false;
      let triggeredInvalidate = false;
      ports.register({
        id: 'ports.reentrant-init',
        definePorts() {
          if (!triggeredCommit) {
            triggeredCommit = true;
            kernel.transact((transaction) => {
              transaction.nodes.add(createTaskNode('n2'));
            });
          } else if (!triggeredInvalidate) {
            triggeredInvalidate = true;
            ports.invalidate();
          }
          return [{ id: 'out', role: 'source' }];
        },
      });

      host.install(validationPlugin);
      let validation!: ValidationService;
      const consumer = host.install(
        definePlugin({
          requires: { validation: validationService },
          setup(context) {
            validation = context.services.validation;
          },
        }),
      );
      await consumer.whenActive();

      const snapshot = validation.getSnapshot();
      expect(kernel.read().snapshot.revision).toBe(2);
      expect(snapshot.documentRevision).toBe(2);
      expect(snapshot.portGeneration).toBe(ports.snapshot(kernel.read().snapshot).generation);
    } finally {
      await host.dispose();
    }
  });

  test('stops draining setup triggers and releases subscriptions when activation is disposed during initial port resolution', async () => {
    const faults: DiagnosticFault[] = [];
    const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
    try {
      host.install(kernelPlugin);
      host.install(portPlugin);
      let kernel!: KernelService;
      let ports!: PortService;
      const bootstrap = host.install(
        definePlugin({
          requires: { kernel: kernelService, ports: portService },
          setup(context) {
            kernel = context.services.kernel;
            ports = context.services.ports;
          },
        }),
      );
      await bootstrap.whenActive();

      kernel.transact((transaction) => {
        transaction.nodes.add(createTaskNode('n1'));
      });

      let validationInstall: ReturnType<typeof host.install> | undefined;
      let disposePromise: Promise<void> | undefined;
      let definePortsCalls = 0;
      ports.register({
        id: 'ports.abort-during-init',
        definePorts() {
          definePortsCalls += 1;
          if (definePortsCalls === 1 && validationInstall) {
            disposePromise = validationInstall.dispose();
            kernel.transact((transaction) => {
              transaction.nodes.add(createTaskNode('n2'));
            });
          }
          return [{ id: 'out', role: 'source' }];
        },
      });

      validationInstall = host.install(validationPlugin);
      await disposePromise;
      await validationInstall.dispose();

      expect(definePortsCalls).toBe(1);
      expect(faults).toEqual([]);

      // Subsequent commits and port invalidations must not wake the disposed validation runtime.
      kernel.transact((transaction) => {
        transaction.nodes.add(createTaskNode('n3'));
      });
      ports.invalidate();

      expect(definePortsCalls).toBe(1);
      expect(faults).toEqual([]);
    } finally {
      await host.dispose();
    }
  });

  test('rejects sparse finding arrays instead of reading inherited prototype elements', async () => {
    const { host, validation, faults } = await createValidationHarness();
    try {
      const inheritedProto = Object.assign(Object.create(Array.prototype), {
        0: { code: 'LEAKED_PROTO', severity: 'error', message: 'Leaked from array prototype.' },
      });
      const sparseFindings: unknown[] = [];
      sparseFindings.length = 1;
      Object.setPrototypeOf(sparseFindings, inheritedProto);
      validation.register({
        id: 'rule.sparse',
        scope: 'graph',
        validate: () =>
          sparseFindings as unknown as ReturnType<Extract<ValidationRuleContribution, { scope: 'graph' }>['validate']>,
      });

      const snapshot = validation.getSnapshot();
      expect(snapshot.issues).toEqual([]);
      expect(snapshot.failedRuleIds).toEqual(['rule.sparse']);
      expect(snapshot.valid).toBeFalse();
      expect(faults).toHaveLength(1);
      expect(faults[0]?.event).toMatchObject({
        name: validationDiagnosticEvents.ruleFault,
        attributes: { ruleId: 'rule.sparse', scope: 'graph' },
      });
      expect(faults[0]?.error).toMatchObject({
        domain: 'plugin.validation',
        code: 'INVALID_FINDING',
      });
    } finally {
      await host.dispose();
    }
  });
});
