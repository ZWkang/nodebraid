import { expect, test } from 'bun:test';
import type { DiagnosticFault } from '@nodebraid/diagnostics';
import { edgeId, nodeId, type CanvasNode } from '@nodebraid/kernel';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPortContributionPlugin, portPlugin, portService, type PortService } from '@nodebraid/plugin-port';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';
import {
  getEdgeValidationIssues,
  getNodeValidationIssues,
  hasValidationErrors,
  type ValidationSnapshot,
} from '@nodebraid/validation-api';

import {
  createValidationRulePlugin,
  ValidationError,
  validationDiagnosticEvents,
  validationPlugin,
  validationService,
  type ValidationRuleContribution,
  type ValidationService,
} from '../src';

function createTaskNode(id: string, data: unknown = null): CanvasNode {
  return {
    id: nodeId(id),
    type: 'task',
    position: { x: 0, y: 0 },
    size: { width: 120, height: 60 },
    data,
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

test('rule registration, plugin disposal, duplicate rejection, and service disposal follow Activation lifecycle', async () => {
  const { host, kernel, validation } = await createValidationHarness();
  try {
    const a = nodeId('a');
    kernel.transact((tx) => {
      tx.nodes.add(createTaskNode('a', { label: '' }));
    });

    const initial = validation.getSnapshot();
    expect(initial).toEqual({
      documentRevision: 1,
      portGeneration: 0,
      ruleGeneration: 0,
      valid: true,
      errorCount: 0,
      warningCount: 0,
      infoCount: 0,
      failedRuleIds: [],
      issues: [],
      graphIssues: [],
      nodes: [],
      edges: [],
    });
    expect(validation.getSnapshot()).toBe(initial);

    let notifications = 0;
    const stop = validation.subscribe(() => {
      notifications += 1;
    });

    const ruleInstall = host.install(
      createValidationRulePlugin({
        id: 'task.required-label',
        scope: 'node',
        validate({ node }) {
          const label = (node.data as { label?: string } | null)?.label;
          if (label && label.trim().length > 0) return [];
          return [{ code: 'MISSING_LABEL', severity: 'error', message: 'Task node requires a label.' }];
        },
      }),
    );
    await ruleInstall.whenActive();

    const afterRegister = validation.getSnapshot();
    expect(notifications).toBe(1);
    expect(afterRegister.ruleGeneration).toBe(1);
    expect(afterRegister.valid).toBeFalse();
    expect(afterRegister.errorCount).toBe(1);
    expect(hasValidationErrors(afterRegister)).toBeTrue();
    expect(getNodeValidationIssues(afterRegister, a)).toEqual([
      {
        ruleId: 'task.required-label',
        code: 'MISSING_LABEL',
        severity: 'error',
        message: 'Task node requires a label.',
        target: { kind: 'node', nodeId: a },
      },
    ]);

    expect(() =>
      validation.register({
        id: 'task.required-label',
        scope: 'node',
        validate: () => [],
      }),
    ).toThrow(
      new ValidationError('RULE_ALREADY_REGISTERED', 'Validation Rule ID is already registered.', {
        ruleId: 'task.required-label',
      }),
    );

    await ruleInstall.dispose();
    const afterDispose = validation.getSnapshot();
    expect(notifications).toBe(2);
    expect(afterDispose.ruleGeneration).toBe(2);
    expect(afterDispose.valid).toBeTrue();
    expect(afterDispose.issues).toEqual([]);

    // Re-registering the same rule ID after disposal is allowed and idempotent dispose does not double-increment.
    const manual = validation.register({
      id: 'task.required-label',
      scope: 'node',
      validate: () => [],
    });
    expect(validation.getSnapshot().ruleGeneration).toBe(3);
    manual.dispose();
    const afterManualDispose = validation.getSnapshot();
    expect(afterManualDispose.ruleGeneration).toBe(4);
    manual.dispose();
    expect(validation.getSnapshot()).toBe(afterManualDispose);

    stop();
    await host.dispose();
    expect(() => validation.getSnapshot()).toThrow(
      expect.objectContaining({ domain: 'plugin.validation', code: 'SERVICE_DISPOSED' }),
    );
    expect(() => validation.register({ id: 'late', scope: 'graph', validate: () => [] })).toThrow(
      expect.objectContaining({ domain: 'plugin.validation', code: 'SERVICE_DISPOSED' }),
    );
    expect(() => validation.subscribe(() => undefined)).toThrow(
      expect.objectContaining({ domain: 'plugin.validation', code: 'SERVICE_DISPOSED' }),
    );
  } finally {
    await host.dispose();
  }
});

test('node and edge rules incrementally re-evaluate only affected entities on commits and re-evaluate all on port changes', async () => {
  const { host, kernel, ports, validation } = await createValidationHarness();
  try {
    const a = nodeId('a');
    const b = nodeId('b');
    const c = nodeId('c');
    const ab = edgeId('ab');
    const bc = edgeId('bc');

    kernel.transact((tx) => {
      tx.nodes.add(createTaskNode('a', { label: 'A' }));
      tx.nodes.add(createTaskNode('b', { label: 'B' }));
      tx.nodes.add(createTaskNode('c', { label: 'C' }));
      tx.edges.add({ id: ab, type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: { ok: true } });
      tx.edges.add({ id: bc, type: 'flow', source: { nodeId: b }, target: { nodeId: c }, data: { ok: true } });
    });

    const nodeCalls: string[] = [];
    const edgeCalls: string[] = [];
    let graphCalls = 0;

    validation.register({
      id: 'node.check',
      scope: 'node',
      validate({ node, ports: nodePorts }) {
        nodeCalls.push(node.id);
        if (nodePorts.length === 0) return [];
        const label = (node.data as { label?: string } | null)?.label ?? '';
        return label.length === 0 ? [{ code: 'EMPTY_LABEL', severity: 'error', message: 'Empty label.' }] : [];
      },
    });
    validation.register({
      id: 'edge.check',
      scope: 'edge',
      validate({ edge, sourceNode, targetNode }) {
        edgeCalls.push(edge.id);
        const src = (sourceNode.data as { label?: string } | null)?.label;
        const dst = (targetNode.data as { label?: string } | null)?.label;
        return src === dst
          ? [{ code: 'DUPLICATE_ENDPOINT_LABEL', severity: 'warning', message: 'Endpoints share a label.' }]
          : [];
      },
    });
    validation.register({
      id: 'graph.check',
      scope: 'graph',
      validate({ view }) {
        graphCalls += 1;
        return view.snapshot.nodes.length > 0 ? [] : [{ code: 'EMPTY', severity: 'info', message: 'Empty graph.' }];
      },
    });

    // Initial evaluation ran all nodes, all edges, and graph once.
    expect(nodeCalls.sort()).toEqual(['a', 'b', 'c']);
    expect(edgeCalls.sort()).toEqual(['ab', 'bc']);
    expect(graphCalls).toBe(1);

    nodeCalls.length = 0;
    edgeCalls.length = 0;
    graphCalls = 0;

    // 1. Update only node A -> node rule runs ONLY for A; edge rule runs ONLY for incident edge AB; graph rule runs once.
    kernel.transact((tx) => {
      const currentA = tx.query.getNode(a)!;
      tx.nodes.replace(a, { ...currentA, data: { label: 'B' } });
    });
    expect(nodeCalls).toEqual(['a']);
    expect(edgeCalls).toEqual(['ab']);
    expect(graphCalls).toBe(1);
    expect(getEdgeValidationIssues(validation.getSnapshot(), ab)).toHaveLength(1);
    expect(getEdgeValidationIssues(validation.getSnapshot(), bc)).toEqual([]);

    nodeCalls.length = 0;
    edgeCalls.length = 0;
    graphCalls = 0;

    // 2. Update only edge BC -> node rule runs 0 times; edge rule runs ONLY for BC; graph rule runs once.
    kernel.transact((tx) => {
      const currentBc = tx.query.getEdge(bc)!;
      tx.edges.replace(bc, { ...currentBc, data: { ok: false } });
    });
    expect(nodeCalls).toEqual([]);
    expect(edgeCalls).toEqual(['bc']);
    expect(graphCalls).toBe(1);

    nodeCalls.length = 0;
    edgeCalls.length = 0;
    graphCalls = 0;

    // 3. No-op transaction -> nothing runs and snapshot reference is preserved.
    const beforeNoop = validation.getSnapshot();
    expect(kernel.transact(() => undefined)).toBeNull();
    expect(nodeCalls).toEqual([]);
    expect(edgeCalls).toEqual([]);
    expect(graphCalls).toBe(0);
    expect(validation.getSnapshot()).toBe(beforeNoop);

    // 4. Registering a Port Contribution increments portGeneration and re-evaluates all rules aligned with the new ports.
    const portInstall = host.install(
      createPortContributionPlugin({
        id: 'task.ports',
        definePorts: () => [
          { id: 'in', role: 'target' },
          { id: 'out', role: 'source' },
        ],
      }),
    );
    await portInstall.whenActive();

    expect(nodeCalls.sort()).toEqual(['a', 'b', 'c']);
    expect(edgeCalls.sort()).toEqual(['ab', 'bc']);
    expect(graphCalls).toBe(1);
    expect(validation.getSnapshot().portGeneration).toBe(1);

    nodeCalls.length = 0;
    edgeCalls.length = 0;
    graphCalls = 0;

    // 5. Removing node C and incident edge BC cleans their cached issues without re-running A or AB.
    kernel.transact((tx) => {
      tx.edges.remove(bc);
      tx.nodes.remove(c);
    });
    expect(nodeCalls).toEqual([]);
    expect(edgeCalls).toEqual([]);
    expect(graphCalls).toBe(1);

    // Disposing the port contribution increments portGeneration again.
    await portInstall.dispose();
    expect(validation.getSnapshot().portGeneration).toBe(2);
    expect(ports.snapshot(kernel.read().snapshot).generation).toBe(2);
  } finally {
    await host.dispose();
  }
});

test('ValidationSnapshot is deeply frozen, canonically sorted, and referentially stable', async () => {
  const { host, kernel, validation } = await createValidationHarness();
  try {
    const n1 = nodeId('n1');
    const n2 = nodeId('n2');
    const e1 = edgeId('e1');
    kernel.transact((tx) => {
      tx.nodes.add(createTaskNode('n2'));
      tx.nodes.add(createTaskNode('n1'));
      tx.edges.add({ id: e1, type: 'flow', source: { nodeId: n1 }, target: { nodeId: n2 }, data: null });
    });

    // Register rules in deliberately unsorted order and return findings in unsorted order.
    validation.register({
      id: 'z.rule',
      scope: 'graph',
      validate: () => [
        { code: 'INFO_B', severity: 'info', message: 'Info message', target: { kind: 'graph' } },
        { code: 'WARN_N2', severity: 'warning', message: 'Warning on n2', target: { kind: 'node', nodeId: n2 } },
        {
          code: 'ERR_PORT_B',
          severity: 'error',
          message: 'Port b error',
          target: { kind: 'node', nodeId: n1, portId: 'b' },
        },
        {
          code: 'ERR_PORT_A',
          severity: 'error',
          message: 'Port a error',
          target: { kind: 'node', nodeId: n1, portId: 'a' },
        },
        { code: 'ERR_NODE', severity: 'error', message: 'Node error', target: { kind: 'node', nodeId: n1 } },
        { code: 'ERR_GRAPH', severity: 'error', message: 'Graph error' },
      ],
    });
    validation.register({
      id: 'a.rule',
      scope: 'edge',
      validate: () => [{ code: 'ERR_EDGE', severity: 'error', message: 'Edge error' }],
    });

    const snapshot = validation.getSnapshot();
    expect(validation.getSnapshot()).toBe(snapshot);
    expect(Object.isFrozen(snapshot)).toBeTrue();
    expect(Object.isFrozen(snapshot.issues)).toBeTrue();
    expect(Object.isFrozen(snapshot.graphIssues)).toBeTrue();
    expect(Object.isFrozen(snapshot.nodes)).toBeTrue();
    expect(Object.isFrozen(snapshot.edges)).toBeTrue();
    for (const nodeEntry of snapshot.nodes) {
      expect(Object.isFrozen(nodeEntry)).toBeTrue();
      expect(Object.isFrozen(nodeEntry.issues)).toBeTrue();
    }
    for (const edgeEntry of snapshot.edges) {
      expect(Object.isFrozen(edgeEntry)).toBeTrue();
      expect(Object.isFrozen(edgeEntry.issues)).toBeTrue();
    }
    expect(Object.isFrozen(snapshot.failedRuleIds)).toBeTrue();
    for (const issue of snapshot.issues) {
      expect(Object.isFrozen(issue)).toBeTrue();
      expect(Object.isFrozen(issue.target)).toBeTrue();
    }

    expect(snapshot.valid).toBeFalse();
    expect(snapshot.errorCount).toBe(5);
    expect(snapshot.warningCount).toBe(1);
    expect(snapshot.infoCount).toBe(1);
    expect(snapshot.issues.map((issue) => issue.code)).toEqual([
      'ERR_GRAPH',
      'ERR_NODE',
      'ERR_PORT_A',
      'ERR_PORT_B',
      'ERR_EDGE',
      'WARN_N2',
      'INFO_B',
    ]);
    expect(snapshot.graphIssues.map((issue) => issue.code)).toEqual(['ERR_GRAPH', 'INFO_B']);
    expect(snapshot.nodes.map((entry) => entry.nodeId)).toEqual([n1, n2]);
    expect(getNodeValidationIssues(snapshot, n1).map((issue) => issue.code)).toEqual([
      'ERR_NODE',
      'ERR_PORT_A',
      'ERR_PORT_B',
    ]);
    expect(snapshot.edges.map((entry) => entry.edgeId)).toEqual([e1]);
  } finally {
    await host.dispose();
  }
});

test('throwing, async/thenable, and malformed rules are isolated per rule without blocking commits or healthy rules', async () => {
  const { host, kernel, validation, faults } = await createValidationHarness();
  try {
    const a = nodeId('a');
    const b = nodeId('b');
    kernel.transact((tx) => {
      tx.nodes.add(createTaskNode('a', { broken: true }));
      tx.nodes.add(createTaskNode('b', { broken: false }));
    });

    const boom = new Error('sync rule exploded');

    validation.register({
      id: 'healthy.node',
      scope: 'node',
      validate: ({ node }) =>
        node.id === b ? [{ code: 'HEALTHY_WARN', severity: 'warning', message: 'Healthy warning.' }] : [],
    });
    validation.register({
      id: 'throwing.node',
      scope: 'node',
      validate: ({ node }) => {
        if ((node.data as { broken?: boolean } | null)?.broken) throw boom;
        return [{ code: 'PARTIAL_SHOULD_BE_ISOLATED', severity: 'info', message: 'Must not leak.' }];
      },
    });
    validation.register({
      id: 'async.graph',
      scope: 'graph',
      validate: (async () => [
        { code: 'NEVER', severity: 'error', message: 'Async not allowed.' },
      ]) as unknown as Extract<ValidationRuleContribution, { scope: 'graph' }>['validate'],
    });
    validation.register({
      id: 'thenable.edge',
      scope: 'graph',
      validate: (() => Object.defineProperty({}, 'then', { value: () => undefined })) as unknown as Extract<
        ValidationRuleContribution,
        { scope: 'graph' }
      >['validate'],
    });
    validation.register({
      id: 'bad-target.graph',
      scope: 'graph',
      validate: () => [
        {
          code: 'MISSING_TARGET',
          severity: 'error',
          message: 'Unknown node.',
          target: { kind: 'node', nodeId: nodeId('ghost') },
        },
      ],
    });

    const snapshot = validation.getSnapshot();
    expect(snapshot.valid).toBeFalse();
    expect(snapshot.failedRuleIds).toEqual(['async.graph', 'bad-target.graph', 'thenable.edge', 'throwing.node']);
    // Healthy rule results remain intact; failing rule's partial issue on node b is isolated.
    expect(snapshot.issues).toEqual([
      {
        ruleId: 'healthy.node',
        code: 'HEALTHY_WARN',
        severity: 'warning',
        message: 'Healthy warning.',
        target: { kind: 'node', nodeId: b },
      },
    ]);
    expect(snapshot.warningCount).toBe(1);
    expect(snapshot.errorCount).toBe(0);
    expect(faults.filter((fault) => fault.event.name === validationDiagnosticEvents.ruleFault)).toHaveLength(4);
    expect(faults.some((fault) => fault.error === boom)).toBeTrue();

    // Kernel commits still succeed even while failing rules are installed; fixing node a recovers throwing.node.
    const commit = kernel.transact((tx) => {
      tx.nodes.replace(a, createTaskNode('a', { broken: false }));
    });
    expect(commit).not.toBeNull();
    const recovered = validation.getSnapshot();
    expect(recovered.documentRevision).toBe(2);
    expect(recovered.failedRuleIds).toEqual(['async.graph', 'bad-target.graph', 'thenable.edge']);
    expect(recovered.issues.map((issue) => issue.ruleId)).toEqual(['healthy.node', 'throwing.node', 'throwing.node']);
  } finally {
    await host.dispose();
  }
});

test('subscriber faults report explicitly without breaking snapshot updates or other subscribers', async () => {
  const { host, validation, faults } = await createValidationHarness();
  try {
    const subscriberError = new Error('validation subscriber failed');
    let healthyCalls = 0;
    validation.subscribe(() => {
      throw subscriberError;
    });
    validation.subscribe(() => {
      healthyCalls += 1;
    });

    validation.register({ id: 'r1', scope: 'graph', validate: () => [] });

    expect(healthyCalls).toBe(1);
    expect(validation.getSnapshot().ruleGeneration).toBe(1);
    expect(faults).toHaveLength(1);
    expect(faults[0]?.event.name).toBe(validationDiagnosticEvents.subscriberFault);
    expect(faults[0]?.error).toBe(subscriberError);
  } finally {
    await host.dispose();
  }
});

test('graph validation supports real workflow scenarios: cycle detection, isolated nodes, and port cardinality', async () => {
  const { host, kernel, validation } = await createValidationHarness();
  try {
    const a = nodeId('a');
    const b = nodeId('b');
    const isolated = nodeId('isolated');
    const e1 = edgeId('e1');
    const e2 = edgeId('e2');

    const portInstall = host.install(
      createPortContributionPlugin({
        id: 'workflow.ports',
        definePorts: () => [
          { id: 'in', role: 'target' },
          { id: 'out', role: 'source' },
        ],
      }),
    );
    await portInstall.whenActive();

    kernel.transact((tx) => {
      tx.nodes.add(createTaskNode('a'));
      tx.nodes.add(createTaskNode('b'));
      tx.nodes.add(createTaskNode('isolated'));
      tx.edges.add({
        id: e1,
        type: 'flow',
        source: { nodeId: a, portId: 'out' },
        target: { nodeId: b, portId: 'in' },
        data: null,
      });
      tx.edges.add({
        id: e2,
        type: 'flow',
        source: { nodeId: b, portId: 'out' },
        target: { nodeId: a, portId: 'in' },
        data: null,
      });
    });

    validation.register({
      id: 'workflow.isolated-nodes',
      scope: 'graph',
      validate({ view }) {
        return view.snapshot.nodes
          .filter((node) => view.query.getIncidentEdges(node.id).length === 0)
          .map((node) => ({
            code: 'ISOLATED_NODE',
            severity: 'warning' as const,
            message: `Node ${node.id} is isolated.`,
            target: { kind: 'node' as const, nodeId: node.id },
          }));
      },
    });
    validation.register({
      id: 'workflow.acyclic',
      scope: 'graph',
      validate({ view }) {
        const visited = new Set<string>();
        const stack = new Set<string>();
        const hasCycle = (id: (typeof view.snapshot.nodes)[number]['id']): boolean => {
          if (stack.has(id)) return true;
          if (visited.has(id)) return false;
          visited.add(id);
          stack.add(id);
          for (const edge of view.query.getOutgoingEdges(id)) {
            if (hasCycle(edge.target.nodeId)) return true;
          }
          stack.delete(id);
          return false;
        };
        for (const node of view.snapshot.nodes) {
          if (hasCycle(node.id)) {
            return [{ code: 'GRAPH_CYCLE', severity: 'error', message: 'Workflow contains a cycle.' }];
          }
        }
        return [];
      },
    });
    validation.register({
      id: 'workflow.port-cardinality',
      scope: 'graph',
      validate({ view, ports }) {
        const issues = [];
        for (const entry of ports.nodes) {
          for (const port of entry.ports) {
            if (port.role !== 'target') continue;
            const incoming = view.query.getIncomingEdges(entry.nodeId).filter((edge) => edge.target.portId === port.id);
            if (incoming.length > 1) {
              issues.push({
                code: 'PORT_MAX_INCOMING',
                severity: 'error' as const,
                message: `Port ${port.id} accepts at most 1 incoming edge.`,
                target: { kind: 'node' as const, nodeId: entry.nodeId, portId: port.id },
              });
            }
          }
        }
        return issues;
      },
    });

    const snapshot = validation.getSnapshot();
    expect(snapshot.valid).toBeFalse();
    expect(snapshot.graphIssues.map((issue) => issue.code)).toEqual(['GRAPH_CYCLE']);
    expect(getNodeValidationIssues(snapshot, isolated).map((issue) => issue.code)).toEqual(['ISOLATED_NODE']);

    // Add a second incoming edge to b:in -> triggers port cardinality error on node b, port in.
    kernel.transact((tx) => {
      tx.edges.add({
        id: edgeId('e3'),
        type: 'flow',
        source: { nodeId: isolated, portId: 'out' },
        target: { nodeId: b, portId: 'in' },
        data: null,
      });
    });

    const updated = validation.getSnapshot();
    expect(getNodeValidationIssues(updated, isolated)).toEqual([]);
    expect(getNodeValidationIssues(updated, b)).toEqual([
      {
        ruleId: 'workflow.port-cardinality',
        code: 'PORT_MAX_INCOMING',
        severity: 'error',
        message: 'Port in accepts at most 1 incoming edge.',
        target: { kind: 'node', nodeId: b, portId: 'in' },
      },
    ]);
  } finally {
    await host.dispose();
  }
});

test('adding or removing another rule does not re-evaluate unrelated cached rules', async () => {
  const { host, kernel, validation } = await createValidationHarness();
  try {
    kernel.transact((tx) => {
      tx.nodes.add(createTaskNode('a'));
    });

    let ruleACalls = 0;
    validation.register({
      id: 'rule.a',
      scope: 'node',
      validate: () => {
        ruleACalls += 1;
        return [{ code: 'A_INFO', severity: 'info', message: 'Info from A.' }];
      },
    });
    expect(ruleACalls).toBe(1);

    const regB = validation.register({
      id: 'rule.b',
      scope: 'graph',
      validate: () => [{ code: 'B_WARN', severity: 'warning', message: 'Warn from B.' }],
    });
    expect(ruleACalls).toBe(1);
    expect(validation.getSnapshot().issues).toHaveLength(2);

    regB.dispose();
    expect(ruleACalls).toBe(1);
    expect(validation.getSnapshot().issues).toHaveLength(1);
  } finally {
    await host.dispose();
  }
});

test('rejected async rule, removed failing node, and re-entrant commit stay consistent', async () => {
  const { host, kernel, validation, faults } = await createValidationHarness();
  try {
    const a = nodeId('a');
    const b = nodeId('b');
    kernel.transact((tx) => {
      tx.nodes.add(createTaskNode('a', { fail: true }));
    });

    // Rejected Promise from an async rule must not cause an unhandled rejection.
    const asyncReg = validation.register({
      id: 'async.reject',
      scope: 'graph',
      validate: (async () => {
        throw new Error('async rejection');
      }) as unknown as Extract<ValidationRuleContribution, { scope: 'graph' }>['validate'],
    });
    await Promise.resolve();
    expect(validation.getSnapshot().failedRuleIds).toEqual(['async.reject']);
    asyncReg.dispose();

    // Node rule fails on node a; deleting node a removes the failed entry and recovers the rule.
    validation.register({
      id: 'node.fail-on-a',
      scope: 'node',
      validate: ({ node }) => {
        if ((node.data as { fail?: boolean } | null)?.fail) throw new Error('broken node');
        return [];
      },
    });
    expect(validation.getSnapshot().failedRuleIds).toEqual(['node.fail-on-a']);
    kernel.transact((tx) => {
      tx.nodes.remove(a);
    });
    expect(validation.getSnapshot().failedRuleIds).toEqual([]);
    expect(validation.getSnapshot().valid).toBeTrue();

    // Re-entrant kernel commit triggered during rule evaluation is queued and applied cleanly.
    let triggeredReentrant = false;
    const seenRevisions: number[] = [];
    validation.subscribe(() => {
      seenRevisions.push(validation.getSnapshot().documentRevision);
    });
    validation.register({
      id: 'reentrant.rule',
      scope: 'graph',
      validate: ({ view }) => {
        if (!triggeredReentrant && view.snapshot.nodes.length === 0) {
          triggeredReentrant = true;
          kernel.transact((tx) => {
            tx.nodes.add(createTaskNode('b'));
          });
        }
        return view.snapshot.nodes.length === 1
          ? [{ code: 'HAS_B', severity: 'info', message: 'Node b present.', target: { kind: 'node', nodeId: b } }]
          : [];
      },
    });
    expect(validation.getSnapshot().documentRevision).toBe(3);
    expect(getNodeValidationIssues(validation.getSnapshot(), b).map((issue) => issue.code)).toEqual(['HAS_B']);
    expect(seenRevisions).toEqual([3]);
    expect(faults.some((fault) => fault.event.name === validationDiagnosticEvents.ruleFault)).toBeTrue();
  } finally {
    await host.dispose();
  }
});

test('port resolution faults isolate cleanly without blocking commits and recover once ports are valid', async () => {
  const { host, kernel, ports, validation, faults } = await createValidationHarness();
  try {
    kernel.transact((tx) => {
      tx.nodes.add(createTaskNode('a'));
    });
    validation.register({
      id: 'healthy.node',
      scope: 'node',
      validate: () => [{ code: 'NODE_NOTE', severity: 'info', message: 'Node note.' }],
    });
    expect(validation.getSnapshot().valid).toBeTrue();

    const p1 = ports.register({ id: 'p1', definePorts: () => [{ id: 'dup', role: 'source' }] });
    const p2 = ports.register({ id: 'p2', definePorts: () => [{ id: 'dup', role: 'target' }] });

    expect(validation.getSnapshot().valid).toBeFalse();
    expect(validation.getSnapshot().failedRuleIds).toEqual(['healthy.node']);
    expect(faults.some((fault) => fault.event.name === validationDiagnosticEvents.portResolutionFault)).toBeTrue();

    // Kernel commit still succeeds while ports are broken.
    const commit = kernel.transact((tx) => {
      tx.nodes.add(createTaskNode('b'));
    });
    expect(commit).not.toBeNull();
    expect(validation.getSnapshot().documentRevision).toBe(2);
    expect(validation.getSnapshot().valid).toBeFalse();

    // Removing conflicting port contribution recovers full validation automatically.
    p2.dispose();
    const recovered = validation.getSnapshot();
    expect(recovered.valid).toBeTrue();
    expect(recovered.failedRuleIds).toEqual([]);
    expect(recovered.issues).toHaveLength(2);
    p1.dispose();
  } finally {
    await host.dispose();
  }
});

test('validationPlugin resets cleanly when required Kernel or Port Activations restart', async () => {
  const host = createPluginHost();
  try {
    let currentValidation!: ValidationService;
    const kernelInstall = host.install(kernelPlugin);
    host.install(portPlugin);
    host.install(validationPlugin);
    const consumer = host.install(
      definePlugin({
        requires: { validation: validationService },
        setup(context) {
          currentValidation = context.services.validation;
        },
      }),
    );
    const rule = host.install(
      createValidationRulePlugin({
        id: 'graph.marker',
        scope: 'graph',
        validate: () => [{ code: 'MARKER', severity: 'info', message: 'Active.' }],
      }),
    );
    await Promise.all([consumer.whenActive(), rule.whenActive()]);
    const firstService = currentValidation;
    expect(firstService.getSnapshot().ruleGeneration).toBe(1);

    await kernelInstall.dispose();
    expect(() => firstService.getSnapshot()).toThrow(
      expect.objectContaining({ domain: 'plugin.validation', code: 'SERVICE_DISPOSED' }),
    );

    const restartedKernel = host.install(kernelPlugin);
    await Promise.all([restartedKernel.whenActive(), consumer.whenActive(), rule.whenActive()]);
    expect(currentValidation).not.toBe(firstService);
    expect(currentValidation.getSnapshot().ruleGeneration).toBe(1);
    expect(currentValidation.getSnapshot().issues.map((issue) => issue.code)).toEqual(['MARKER']);
  } finally {
    await host.dispose();
  }
});

test('pre-existing port fault isolates cleanly during validationPlugin startup and recovers without fault spam', async () => {
  const faults: DiagnosticFault[] = [];
  const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
  try {
    host.install(kernelPlugin);
    host.install(portPlugin);
    let kernel!: KernelService;
    let ports!: PortService;
    const baseConsumer = host.install(
      definePlugin({
        requires: { kernel: kernelService, ports: portService },
        setup(context) {
          kernel = context.services.kernel;
          ports = context.services.ports;
        },
      }),
    );
    await baseConsumer.whenActive();

    kernel.transact((tx) => {
      tx.nodes.add(createTaskNode('a'));
    });
    const p1 = ports.register({ id: 'p1', definePorts: () => [{ id: 'dup', role: 'source' }] });
    const p2 = ports.register({ id: 'p2', definePorts: () => [{ id: 'dup', role: 'target' }] });

    let validation!: ValidationService;
    const validationInstall = host.install(validationPlugin);
    const consumer = host.install(
      definePlugin({
        requires: { validation: validationService },
        setup(context) {
          validation = context.services.validation;
        },
      }),
    );
    await Promise.all([validationInstall.whenActive(), consumer.whenActive()]);

    expect(validation.getSnapshot().valid).toBeFalse();
    const initialPortFaults = faults.filter(
      (fault) => fault.event.name === validationDiagnosticEvents.portResolutionFault,
    );
    expect(initialPortFaults).toHaveLength(1);

    // Registering a rule during an active port fault records it in failedRuleIds without duplicating portResolutionFault.
    validation.register({
      id: 'node.waiting',
      scope: 'node',
      validate: () => [{ code: 'READY', severity: 'info', message: 'Ready.' }],
    });
    expect(validation.getSnapshot().ruleGeneration).toBe(1);
    expect(validation.getSnapshot().failedRuleIds).toEqual(['node.waiting']);
    expect(faults.filter((fault) => fault.event.name === validationDiagnosticEvents.portResolutionFault)).toHaveLength(
      1,
    );

    // Disposing the conflicting port contribution recovers full validation.
    p2.dispose();
    const recovered = validation.getSnapshot();
    expect(recovered.valid).toBeTrue();
    expect(recovered.failedRuleIds).toEqual([]);
    expect(recovered.issues.map((issue) => issue.code)).toEqual(['READY']);
    p1.dispose();
  } finally {
    await host.dispose();
  }
});

test('redundant port notifications do not double-evaluate or churn snapshot references', async () => {
  const host = createPluginHost();
  try {
    host.install(kernelPlugin);
    host.install(portPlugin);
    let kernel!: KernelService;
    let ports!: PortService;
    const preConsumer = host.install(
      definePlugin({
        requires: { kernel: kernelService, ports: portService },
        setup(context) {
          kernel = context.services.kernel;
          ports = context.services.ports;
        },
      }),
    );
    await preConsumer.whenActive();

    kernel.transact((tx) => {
      tx.nodes.add(createTaskNode('a', { count: 0 }));
    });

    // An earlier ports.subscribe listener commits a Document change before validationPlugin's listener runs.
    let bump = 1;
    ports.subscribe(() => {
      kernel.transact((tx) => {
        tx.nodes.replace(nodeId('a'), createTaskNode('a', { count: bump++ }));
      });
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

    let evalCount = 0;
    validation.register({
      id: 'count.rule',
      scope: 'node',
      validate: () => {
        evalCount += 1;
        return [];
      },
    });
    expect(evalCount).toBe(1);

    const observedSnapshots: ValidationSnapshot[] = [];
    validation.subscribe(() => {
      observedSnapshots.push(validation.getSnapshot());
    });

    const portReg = ports.register({ id: 'p1', definePorts: () => [{ id: 'out', role: 'source' }] });
    // Commit already evaluated the new (documentRevision, portGeneration); queued port trigger must be a no-op.
    expect(evalCount).toBe(2);
    expect(observedSnapshots).toHaveLength(1);
    expect(validation.getSnapshot()).toBe(observedSnapshots[0]!);
    portReg.dispose();
  } finally {
    await host.dispose();
  }
});

test('subscriptions handle mid-notify unsubscribe, mid-notify dispose, duplicate callbacks, and queued rule snapshots', async () => {
  const { host, validation, faults } = await createValidationHarness();
  try {
    // 1. Mid-notify unsubscribe stops listener B from being called.
    let callsA = 0;
    let callsB = 0;
    let stopB = (): void => undefined;
    const stopA = validation.subscribe(() => {
      callsA += 1;
      stopB();
    });
    stopB = validation.subscribe(() => {
      callsB += 1;
    });

    // 2. Duplicate identical listener callbacks unsubscribe independently.
    let dupCalls = 0;
    const shared = () => {
      dupCalls += 1;
    };
    const stopDup1 = validation.subscribe(shared);
    const stopDup2 = validation.subscribe(shared);
    stopDup1();

    // 3. Registering a second graph rule mid-drain never leaks it into failedRuleIds via an intermediate snapshot.
    let intermediateFailedIds: readonly string[] | undefined;
    let registeredSecond = false;
    validation.register({
      id: 'first.graph',
      scope: 'graph',
      validate: () => {
        if (!registeredSecond) {
          registeredSecond = true;
          validation.register({
            id: 'second.graph',
            scope: 'graph',
            validate: () => {
              intermediateFailedIds = validation.getSnapshot().failedRuleIds;
              return [{ code: 'SECOND', severity: 'info', message: 'Second rule ran.' }];
            },
          });
        }
        return [];
      },
    });

    expect(callsA).toBe(1);
    expect(callsB).toBe(0);
    expect(dupCalls).toBe(1);
    expect(intermediateFailedIds).toEqual([]);
    expect(validation.getSnapshot().failedRuleIds).toEqual([]);
    expect(validation.getSnapshot().issues.map((issue) => issue.code)).toEqual(['SECOND']);
    stopA();
    stopDup2();

    // 4. Disposing runtime inside listener A prevents listener C from running or reporting SERVICE_DISPOSED faults.
    let callsC = 0;
    validation.subscribe(() => {
      void host.dispose();
    });
    validation.subscribe(() => {
      callsC += 1;
    });
    validation.register({ id: 'trigger.dispose', scope: 'graph', validate: () => [] });
    await host.dispose();
    expect(callsC).toBe(0);
    expect(faults).toEqual([]);
  } finally {
    await host.dispose();
  }
});

test('re-entrant register() behind queued commit or port triggers evaluates the new rule once and reports one fault', async () => {
  const { host, kernel, ports, validation, faults } = await createValidationHarness();
  const n1 = nodeId('n1');
  const n2 = nodeId('n2');
  try {
    kernel.transact((tx) => {
      tx.nodes.add({ id: n1, type: 'task', position: { x: 0, y: 0 }, data: null });
    });

    const ruleBCalls: string[] = [];
    let commitTriggered = false;
    validation.register({
      id: 'rule.a.commit',
      scope: 'node',
      validate: () => {
        if (!commitTriggered) {
          commitTriggered = true;
          kernel.transact((tx) => {
            tx.nodes.add({ id: n2, type: 'task', position: { x: 100, y: 0 }, data: null });
          });
          validation.register({
            id: 'rule.b.after-commit',
            scope: 'node',
            validate: ({ node }) => {
              ruleBCalls.push(node.id);
              if (node.id === n1) throw new Error('single fault expected');
              return [];
            },
          });
        }
        return [];
      },
    });

    expect(ruleBCalls).toEqual([n1, n2]);
    expect(faults).toHaveLength(1);
    expect(faults[0]?.event).toMatchObject({
      name: validationDiagnosticEvents.ruleFault,
      attributes: { ruleId: 'rule.b.after-commit', scope: 'node', nodeId: n1 },
    });
    expect(validation.getSnapshot().failedRuleIds).toEqual(['rule.b.after-commit']);

    const ruleCCalls: string[] = [];
    let portTriggered = false;
    validation.register({
      id: 'rule.a.ports',
      scope: 'graph',
      validate: () => {
        if (!portTriggered) {
          portTriggered = true;
          ports.register({ id: 'p.reentrant', definePorts: () => [{ id: 'out', role: 'source' }] });
          validation.register({
            id: 'rule.c.after-ports',
            scope: 'node',
            validate: ({ node }) => {
              ruleCCalls.push(node.id);
              return [];
            },
          });
        }
        return [];
      },
    });

    expect(ruleCCalls).toEqual([n1, n2]);
    expect(faults).toHaveLength(2);
  } finally {
    await host.dispose();
  }
});
