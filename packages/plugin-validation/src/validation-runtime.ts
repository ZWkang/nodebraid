import type { PluginDiagnostics } from '@nodebraid/diagnostics';
import type { CanvasCommit, CanvasEdge, CanvasNode, CanvasView, EdgeId, NodeId } from '@nodebraid/kernel';
import type { KernelService } from '@nodebraid/plugin-kernel';
import type { PortService } from '@nodebraid/plugin-port';
import type { PortDefinition, PortSnapshot } from '@nodebraid/port-api';
import type {
  EdgeValidationIssues,
  NodeValidationIssues,
  ValidationIssue,
  ValidationSnapshot,
} from '@nodebraid/validation-api';

import type {
  EdgeValidationRuleContribution,
  GraphValidationRuleContribution,
  NodeValidationRuleContribution,
  ValidationRuleContribution,
  ValidationRuleRegistration,
  ValidationService,
} from './contracts';
import { validationDiagnosticEvents } from './diagnostic-events';
import { ValidationError } from './validation-error';
import {
  acceptRuleContribution,
  acceptRuleFindings,
  compareStrings,
  compareValidationIssues,
} from './validation-input';

const EMPTY_PORTS: readonly PortDefinition[] = Object.freeze([]);
const EMPTY_ISSUES: readonly ValidationIssue[] = Object.freeze([]);
const EMPTY_NODES: readonly NodeValidationIssues[] = Object.freeze([]);
const EMPTY_EDGES: readonly EdgeValidationIssues[] = Object.freeze([]);

type EvaluationResult = { readonly ok: true; readonly issues: readonly ValidationIssue[] } | { readonly ok: false };

interface NodeRuleEntry {
  readonly scope: 'node';
  readonly contribution: NodeValidationRuleContribution;
  readonly cache: Map<NodeId, EvaluationResult>;
  evaluated: boolean;
  disposed: boolean;
}

interface EdgeRuleEntry {
  readonly scope: 'edge';
  readonly contribution: EdgeValidationRuleContribution;
  readonly cache: Map<EdgeId, EvaluationResult>;
  evaluated: boolean;
  disposed: boolean;
}

interface GraphRuleEntry {
  readonly scope: 'graph';
  readonly contribution: GraphValidationRuleContribution;
  result: EvaluationResult | undefined;
  evaluated: boolean;
  disposed: boolean;
}

type RuleEntry = NodeRuleEntry | EdgeRuleEntry | GraphRuleEntry;

interface SubscriptionRegistration {
  readonly listener: () => void;
  active: boolean;
  notifiedSnapshot: ValidationSnapshot;
}

type PendingTrigger =
  | { readonly kind: 'commit'; readonly commit: CanvasCommit }
  | { readonly kind: 'ports' }
  | { readonly kind: 'rule-added'; readonly entry: RuleEntry }
  | { readonly kind: 'rule-removed' };

export function createValidationRuntime(
  kernel: KernelService,
  ports: PortService,
  diagnostics: PluginDiagnostics,
  signal?: AbortSignal,
): {
  readonly service: ValidationService;
  readonly dispose: () => void;
} {
  const entries = new Map<string, RuleEntry>();
  const subscriptions = new Set<SubscriptionRegistration>();
  const pendingTriggers: PendingTrigger[] = [];
  let ruleGeneration = 0;
  let evaluatedView!: CanvasView;
  let evaluatedPorts: PortSnapshot | undefined;
  let lastKnownPortGeneration = 0;
  let portResolutionFailed = false;
  let evaluating = false;
  let notifying = false;
  let pendingNotification = false;
  let disposed = false;
  let released = false;
  let snapshot!: ValidationSnapshot;
  let stopKernel: (() => void) | undefined;
  let stopPorts: (() => void) | undefined;

  const assertActive = (): void => {
    if (disposed) {
      throw new ValidationError('SERVICE_DISPOSED', 'Validation Service Activation has been disposed.');
    }
  };

  const notify = (): void => {
    pendingNotification = true;
    if (notifying) return;
    notifying = true;
    try {
      while (pendingNotification && !disposed) {
        pendingNotification = false;
        for (const registration of Array.from(subscriptions)) {
          if (disposed) return;
          if (!registration.active) continue;
          const liveSnapshot = snapshot;
          if (registration.notifiedSnapshot === liveSnapshot) continue;
          registration.notifiedSnapshot = liveSnapshot;
          try {
            registration.listener();
          } catch (error) {
            diagnostics.reportFault(error, { name: validationDiagnosticEvents.subscriberFault });
          }
        }
      }
    } finally {
      pendingNotification = false;
      notifying = false;
    }
  };

  const sortedEntries = (): readonly RuleEntry[] =>
    Array.from(entries.values()).sort((left, right) => compareStrings(left.contribution.id, right.contribution.id));

  const clearCaches = (): void => {
    for (const entry of entries.values()) {
      entry.evaluated = false;
      if (entry.scope === 'graph') entry.result = undefined;
      else entry.cache.clear();
    }
  };

  const evaluateNodeForEntry = (entry: NodeRuleEntry, node: CanvasNode, nodePorts: readonly PortDefinition[]): void => {
    const context = Object.freeze({ node, ports: nodePorts });
    try {
      const received = entry.contribution.validate(context);
      const issues = acceptRuleFindings(received, entry.contribution.id, { scope: 'node', nodeId: node.id });
      entry.cache.set(node.id, { ok: true, issues });
    } catch (error) {
      entry.cache.set(node.id, { ok: false });
      diagnostics.reportFault(error, {
        name: validationDiagnosticEvents.ruleFault,
        attributes: { ruleId: entry.contribution.id, scope: 'node', nodeId: node.id },
      });
    }
  };

  const evaluateEdgeForEntry = (
    entry: EdgeRuleEntry,
    edge: CanvasEdge,
    view: CanvasView,
    portsByNode: ReadonlyMap<NodeId, readonly PortDefinition[]>,
  ): void => {
    const sourceNode = view.query.getNode(edge.source.nodeId);
    const targetNode = view.query.getNode(edge.target.nodeId);
    if (!sourceNode || !targetNode) {
      entry.cache.delete(edge.id);
      return;
    }
    const context = Object.freeze({
      edge,
      sourceNode,
      targetNode,
      sourcePorts: portsByNode.get(sourceNode.id) ?? EMPTY_PORTS,
      targetPorts: portsByNode.get(targetNode.id) ?? EMPTY_PORTS,
    });
    try {
      const received = entry.contribution.validate(context);
      const issues = acceptRuleFindings(received, entry.contribution.id, { scope: 'edge', edgeId: edge.id });
      entry.cache.set(edge.id, { ok: true, issues });
    } catch (error) {
      entry.cache.set(edge.id, { ok: false });
      diagnostics.reportFault(error, {
        name: validationDiagnosticEvents.ruleFault,
        attributes: { ruleId: entry.contribution.id, scope: 'edge', edgeId: edge.id },
      });
    }
  };

  const evaluateGraphForEntry = (entry: GraphRuleEntry, view: CanvasView, portSnapshot: PortSnapshot): void => {
    const context = Object.freeze({ view, ports: portSnapshot });
    try {
      const received = entry.contribution.validate(context);
      const issues = acceptRuleFindings(received, entry.contribution.id, { scope: 'graph', view });
      entry.result = { ok: true, issues };
    } catch (error) {
      entry.result = { ok: false };
      diagnostics.reportFault(error, {
        name: validationDiagnosticEvents.ruleFault,
        attributes: { ruleId: entry.contribution.id, scope: 'graph' },
      });
    }
  };

  const evaluateEntryFull = (
    entry: RuleEntry,
    view: CanvasView,
    portSnapshot: PortSnapshot,
    portsByNode: ReadonlyMap<NodeId, readonly PortDefinition[]>,
  ): void => {
    if (disposed || entry.disposed) return;
    entry.evaluated = true;
    if (entry.scope === 'node') {
      entry.cache.clear();
      for (const node of view.snapshot.nodes) {
        if (disposed || entry.disposed) return;
        evaluateNodeForEntry(entry, node, portsByNode.get(node.id) ?? EMPTY_PORTS);
      }
      return;
    }
    if (entry.scope === 'edge') {
      entry.cache.clear();
      for (const edge of view.snapshot.edges) {
        if (disposed || entry.disposed) return;
        evaluateEdgeForEntry(entry, edge, view, portsByNode);
      }
      return;
    }
    evaluateGraphForEntry(entry, view, portSnapshot);
  };

  const evaluateAllFull = (view: CanvasView, portSnapshot: PortSnapshot): void => {
    const portsByNode = createPortLookup(portSnapshot);
    for (const entry of sortedEntries()) {
      if (disposed) return;
      evaluateEntryFull(entry, view, portSnapshot, portsByNode);
    }
  };

  const rebuildSnapshot = (): void => {
    const documentRevision = evaluatedView.snapshot.revision;
    const portGeneration = lastKnownPortGeneration;

    if (portResolutionFailed) {
      const failedRuleIds = Object.freeze(sortedEntries().map((entry) => entry.contribution.id));
      snapshot = Object.freeze({
        documentRevision,
        portGeneration,
        ruleGeneration,
        valid: false,
        errorCount: 0,
        warningCount: 0,
        infoCount: 0,
        failedRuleIds,
        issues: EMPTY_ISSUES,
        graphIssues: EMPTY_ISSUES,
        nodes: EMPTY_NODES,
        edges: EMPTY_EDGES,
      });
      return;
    }

    const allIssues: ValidationIssue[] = [];
    const failedRuleIds: string[] = [];

    for (const entry of sortedEntries()) {
      if (entry.scope === 'graph') {
        if (!entry.result || !entry.result.ok) {
          failedRuleIds.push(entry.contribution.id);
        } else {
          for (const issue of entry.result.issues) allIssues.push(issue);
        }
        continue;
      }

      let failed = false;
      for (const result of entry.cache.values()) {
        if (!result.ok) {
          failed = true;
          break;
        }
      }
      if (failed) {
        failedRuleIds.push(entry.contribution.id);
      } else {
        for (const result of entry.cache.values()) {
          if (result.ok) {
            for (const issue of result.issues) allIssues.push(issue);
          }
        }
      }
    }

    allIssues.sort(compareValidationIssues);

    let errorCount = 0;
    let warningCount = 0;
    let infoCount = 0;
    const graphIssues: ValidationIssue[] = [];
    const nodeBuckets = new Map<NodeId, ValidationIssue[]>();
    const edgeBuckets = new Map<EdgeId, ValidationIssue[]>();

    for (const issue of allIssues) {
      if (issue.severity === 'error') errorCount += 1;
      else if (issue.severity === 'warning') warningCount += 1;
      else infoCount += 1;

      if (issue.target.kind === 'graph') {
        graphIssues.push(issue);
      } else if (issue.target.kind === 'node') {
        let bucket = nodeBuckets.get(issue.target.nodeId);
        if (!bucket) {
          bucket = [];
          nodeBuckets.set(issue.target.nodeId, bucket);
        }
        bucket.push(issue);
      } else {
        let bucket = edgeBuckets.get(issue.target.edgeId);
        if (!bucket) {
          bucket = [];
          edgeBuckets.set(issue.target.edgeId, bucket);
        }
        bucket.push(issue);
      }
    }

    const nodes = Array.from(nodeBuckets.entries())
      .sort(([left], [right]) => compareStrings(left, right))
      .map(([nodeId, issues]) => Object.freeze({ nodeId, issues: Object.freeze(issues) }));

    const edges = Array.from(edgeBuckets.entries())
      .sort(([left], [right]) => compareStrings(left, right))
      .map(([edgeId, issues]) => Object.freeze({ edgeId, issues: Object.freeze(issues) }));

    snapshot = Object.freeze({
      documentRevision,
      portGeneration,
      ruleGeneration,
      valid: errorCount === 0 && failedRuleIds.length === 0,
      errorCount,
      warningCount,
      infoCount,
      failedRuleIds: Object.freeze(failedRuleIds),
      issues: Object.freeze(allIssues),
      graphIssues: Object.freeze(graphIssues),
      nodes: Object.freeze(nodes),
      edges: Object.freeze(edges),
    });
  };

  const resolvePorts = (view: CanvasView): PortSnapshot | undefined => {
    try {
      const resolved = ports.snapshot(view.snapshot);
      lastKnownPortGeneration = resolved.generation;
      return resolved;
    } catch (error) {
      portResolutionFailed = true;
      evaluatedPorts = undefined;
      clearCaches();
      diagnostics.reportFault(error, {
        name: validationDiagnosticEvents.portResolutionFault,
        attributes: { documentRevision: view.snapshot.revision },
      });
      return undefined;
    }
  };

  const applyCommit = (commit: CanvasCommit): boolean => {
    if (commit.after.snapshot.revision <= evaluatedView.snapshot.revision) return false;
    const previousRevision = evaluatedView.snapshot.revision;
    const previousPortGeneration = evaluatedPorts?.generation;
    const wasHealthy = !portResolutionFailed && evaluatedPorts !== undefined;

    evaluatedView = commit.after;
    const nextPorts = resolvePorts(commit.after);
    if (!nextPorts) return true;

    const canIncremental =
      wasHealthy &&
      commit.before.snapshot.revision === previousRevision &&
      nextPorts.generation === previousPortGeneration;

    evaluatedPorts = nextPorts;
    portResolutionFailed = false;

    if (entries.size === 0) return true;

    if (!canIncremental) {
      evaluateAllFull(commit.after, nextPorts);
      return true;
    }

    const removedNodeIds = new Set<NodeId>();
    const affectedNodeIds = new Set<NodeId>();
    const removedEdgeIds = new Set<EdgeId>();
    const affectedEdgeIds = new Set<EdgeId>();

    for (const change of commit.changeSet.changes) {
      if (change.entity === 'node') {
        if (change.after === null) {
          removedNodeIds.add(change.id);
        } else {
          affectedNodeIds.add(change.id);
          for (const incident of commit.after.query.getIncidentEdges(change.id)) {
            affectedEdgeIds.add(incident.id);
          }
        }
      } else if (change.after === null) {
        removedEdgeIds.add(change.id);
      } else {
        affectedEdgeIds.add(change.id);
      }
    }

    const sortedAffectedNodes = Array.from(affectedNodeIds).sort(compareStrings);
    const sortedAffectedEdges = Array.from(affectedEdgeIds).sort(compareStrings);
    const portsByNode = createPortLookup(nextPorts);

    for (const entry of sortedEntries()) {
      if (disposed) return false;
      if (entry.disposed || !entry.evaluated) continue;
      if (entry.scope === 'node') {
        for (const id of removedNodeIds) entry.cache.delete(id);
        for (const id of sortedAffectedNodes) {
          if (disposed || entry.disposed) break;
          const node = commit.after.query.getNode(id);
          if (node) evaluateNodeForEntry(entry, node, portsByNode.get(id) ?? EMPTY_PORTS);
          else entry.cache.delete(id);
        }
      } else if (entry.scope === 'edge') {
        for (const id of removedEdgeIds) entry.cache.delete(id);
        for (const id of sortedAffectedEdges) {
          if (disposed || entry.disposed) break;
          const edge = commit.after.query.getEdge(id);
          if (edge) evaluateEdgeForEntry(entry, edge, commit.after, portsByNode);
          else entry.cache.delete(id);
        }
      } else {
        evaluateGraphForEntry(entry, commit.after, nextPorts);
      }
    }

    return true;
  };

  const applyPortsChange = (): boolean => {
    const view = kernel.read();
    const nextPorts = resolvePorts(view);
    if (!nextPorts) {
      evaluatedView = view;
      return true;
    }
    if (
      !portResolutionFailed &&
      evaluatedPorts !== undefined &&
      view.snapshot.revision === evaluatedView.snapshot.revision &&
      nextPorts.generation === evaluatedPorts.generation
    ) {
      return false;
    }
    evaluatedView = view;
    evaluatedPorts = nextPorts;
    portResolutionFailed = false;
    evaluateAllFull(view, nextPorts);
    return true;
  };

  const applyRuleAdded = (entry: RuleEntry): boolean => {
    if (entry.disposed) return false;
    if (portResolutionFailed || evaluatedPorts === undefined || entry.evaluated) return true;
    const portsByNode = createPortLookup(evaluatedPorts);
    evaluateEntryFull(entry, evaluatedView, evaluatedPorts, portsByNode);
    return true;
  };

  const drainPendingTriggers = (): boolean => {
    let dirty = false;
    while (pendingTriggers.length > 0 && !disposed) {
      const trigger = pendingTriggers.shift()!;
      if (trigger.kind === 'commit') dirty = applyCommit(trigger.commit) || dirty;
      else if (trigger.kind === 'ports') dirty = applyPortsChange() || dirty;
      else if (trigger.kind === 'rule-added') dirty = applyRuleAdded(trigger.entry) || dirty;
      else dirty = true;
    }
    return dirty;
  };

  const drain = (): void => {
    if (evaluating || disposed) return;
    const previousSnapshot = snapshot;
    evaluating = true;
    try {
      if (drainPendingTriggers() && !disposed) rebuildSnapshot();
    } finally {
      evaluating = false;
    }
    if (!disposed && snapshot !== previousSnapshot) {
      notify();
    }
  };

  const enqueue = (trigger: PendingTrigger): void => {
    if (disposed) return;
    pendingTriggers.push(trigger);
    drain();
  };

  const close = (): void => {
    if (disposed) return;
    disposed = true;
    pendingNotification = false;
    pendingTriggers.length = 0;
    for (const registration of subscriptions) {
      registration.active = false;
    }
    subscriptions.clear();
    for (const entry of entries.values()) {
      entry.disposed = true;
    }
    entries.clear();
    ruleGeneration += 1;
  };

  const dispose = (): void => {
    close();
    if (released) return;
    released = true;
    const cleanupErrors: unknown[] = [];
    if (signal) {
      try {
        signal.removeEventListener('abort', close);
      } catch (error) {
        cleanupErrors.push(error);
      }
    }
    for (const stop of [stopPorts, stopKernel]) {
      if (!stop) continue;
      try {
        stop();
      } catch (error) {
        cleanupErrors.push(error);
      }
    }
    if (cleanupErrors.length > 0) {
      throw new AggregateError(cleanupErrors, 'Validation Runtime subscription cleanup failed.');
    }
  };

  if (signal?.aborted) {
    close();
  } else {
    signal?.addEventListener('abort', close, { once: true });
    evaluating = true;
    try {
      stopKernel = kernel.observeCommits((commit) => {
        enqueue({ kind: 'commit', commit });
      });
      if (!disposed) {
        stopPorts = ports.subscribe(() => {
          enqueue({ kind: 'ports' });
        });
      }
      if (!disposed) {
        evaluatedView = kernel.read();
        evaluatedPorts = resolvePorts(evaluatedView);
        drainPendingTriggers();
        if (!disposed) rebuildSnapshot();
      }
    } catch (error) {
      try {
        dispose();
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], 'Validation Runtime initialization and rollback failed.');
      }
      throw error;
    } finally {
      evaluating = false;
    }
  }

  const service: ValidationService = Object.freeze({
    register(value: ValidationRuleContribution): ValidationRuleRegistration {
      assertActive();
      const contribution = acceptRuleContribution(value);
      assertActive();
      if (entries.has(contribution.id)) {
        throw new ValidationError('RULE_ALREADY_REGISTERED', 'Validation Rule ID is already registered.', {
          ruleId: contribution.id,
        });
      }
      const entry: RuleEntry =
        contribution.scope === 'node'
          ? { scope: 'node', contribution, cache: new Map(), evaluated: false, disposed: false }
          : contribution.scope === 'edge'
            ? { scope: 'edge', contribution, cache: new Map(), evaluated: false, disposed: false }
            : { scope: 'graph', contribution, result: undefined, evaluated: false, disposed: false };
      entries.set(contribution.id, entry);
      ruleGeneration += 1;
      enqueue({ kind: 'rule-added', entry });
      return Object.freeze({
        dispose(): void {
          if (entry.disposed) return;
          entry.disposed = true;
          if (entries.get(contribution.id) !== entry) return;
          entries.delete(contribution.id);
          ruleGeneration += 1;
          if (!disposed) enqueue({ kind: 'rule-removed' });
        },
      });
    },
    getSnapshot(): ValidationSnapshot {
      assertActive();
      return snapshot;
    },
    subscribe(listener: () => void): () => void {
      assertActive();
      if (typeof listener !== 'function') {
        throw new ValidationError('INVALID_SUBSCRIBER', 'Validation subscriber must be a function.');
      }
      const registration: SubscriptionRegistration = { listener, active: true, notifiedSnapshot: snapshot };
      subscriptions.add(registration);
      return (): void => {
        if (!registration.active) return;
        registration.active = false;
        subscriptions.delete(registration);
      };
    },
  });

  return {
    service,
    dispose,
  };
}

function createPortLookup(portSnapshot: PortSnapshot): Map<NodeId, readonly PortDefinition[]> {
  const lookup = new Map<NodeId, readonly PortDefinition[]>();
  for (const entry of portSnapshot.nodes) {
    lookup.set(entry.nodeId, entry.ports);
  }
  return lookup;
}
