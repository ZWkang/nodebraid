import type { ConnectionAnchorIdentity } from '@nodebraid/interaction-api';
import {
  edgeId,
  nodeId,
  type CanvasEdge,
  type CanvasNode,
  type CanvasQuery,
  type EdgeEndpoint,
} from '@nodebraid/kernel';
import { defineCommand, type CommandHandler } from '@nodebraid/plugin-command';
import type { KernelService } from '@nodebraid/plugin-kernel';
import type { PortService } from '@nodebraid/plugin-port';
import { isConnectionTargetDefined, type PortSnapshot } from '@nodebraid/port-api';

import { isRecord } from './canvas-value-validation';
import { RejectedConnection, StaleConnection, type ConnectionRules } from './connection-rule';
import type { ReconnectEdgeInput, ReconnectEdgeResult } from './contracts';
import { InteractionError } from './interaction-error';

export const reconnectEdgeCommand = defineCommand<ReconnectEdgeInput, ReconnectEdgeResult>(
  'interaction.edge.reconnect',
);

// Only classify errors produced for this invocation. Application callbacks can rethrow older errors.
export const reconnectionFailures = new WeakMap<ReconnectEdgeInput, InteractionError>();

/** @internal */
export function createReconnectEdgeHandler(
  kernel: KernelService,
  ports: PortService,
  rules?: ConnectionRules,
): CommandHandler<ReconnectEdgeInput, ReconnectEdgeResult> {
  return (input, execution) => {
    execution.signal.throwIfAborted();
    const { edgeId: targetEdgeId, baseSource, baseTarget, source, target } = captureReconnectEdgeInput(input);
    const sourceEndpoint = toEndpoint(source);
    const targetEndpoint = toEndpoint(target);
    const sourceChanged = !endpointsEqual(baseSource, sourceEndpoint);
    const targetChanged = !endpointsEqual(baseTarget, targetEndpoint);
    if (source.role !== 'source' || target.role !== 'target' || source.nodeId === target.nodeId) {
      throwInvalidReconnection();
    }
    if (sourceChanged && targetChanged) throwInvalidReconnection();
    const record = <E extends InteractionError>(error: E): E => {
      reconnectionFailures.set(input, error);
      return error;
    };
    const stale = (message: string) => record(new StaleConnection(message));
    const preflight = (query: CanvasQuery, snapshot?: PortSnapshot, check?: () => void): CanvasEdge => {
      const existing = query.getEdge(targetEdgeId);
      if (!existing || !endpointsEqual(existing.source, baseSource) || !endpointsEqual(existing.target, baseTarget)) {
        throw stale('Reconnect Edge Command source Edge is stale.');
      }
      const sourceNode = query.getNode(source.nodeId);
      const targetNode = query.getNode(target.nodeId);
      if (!sourceNode || !targetNode) {
        throw stale('Reconnect Edge Command Endpoint Node disappeared.');
      }
      const defined = (node: CanvasNode, anchor: ConnectionAnchorIdentity) => {
        if (snapshot) return isConnectionTargetDefined(snapshot, anchor);
        const available = ports.isConnectionTargetDefined(node, anchor);
        check?.();
        return available;
      };
      if (!defined(sourceNode, source) || !defined(targetNode, target)) {
        throw stale('Reconnect Edge Command Port Definition changed.');
      }
      return existing;
    };
    const changed = sourceChanged || targetChanged;
    if (!changed) {
      preflight(kernel.read().query, undefined, () => execution.signal.throwIfAborted());
      return null;
    }
    const accepted = rules?.evaluate(
      (evidence) => {
        preflight(evidence.view.query, evidence.ports);
        const decision = evidence.decide(sourceEndpoint, targetEndpoint, targetEdgeId);
        if (decision.type === 'deny') throw record(new RejectedConnection(decision.reason));
        return evidence;
      },
      { signal: execution.signal, stale, preflight: (view, check) => void preflight(view.query, undefined, check) },
    );
    return kernel.transact(
      (transaction) => {
        accepted?.check();
        const existing = preflight(transaction.query, accepted?.ports);
        const replacement: CanvasEdge = {
          id: existing.id,
          type: existing.type,
          source: sourceEndpoint,
          target: targetEndpoint,
          data: existing.data,
        };
        if (rules) rules.write(() => transaction.edges.replace(existing.id, replacement));
        else transaction.edges.replace(existing.id, replacement);
        accepted?.check();
      },
      { origin: 'interaction', commandId: execution.commandId },
    );
  };
}

function captureReconnectEdgeInput(value: unknown): ReconnectEdgeInput {
  if (!isRecord(value)) throwInvalidReconnection();
  const id = value.edgeId;
  if (typeof id !== 'string' || id.length === 0) throwInvalidReconnection();
  const baseSource = captureEndpoint(value.baseSource);
  const baseTarget = captureEndpoint(value.baseTarget);
  const source = captureConnectionAnchor(value.source);
  const target = captureConnectionAnchor(value.target);
  return { edgeId: edgeId(id), baseSource, baseTarget, source, target };
}

function captureEndpoint(value: unknown): EdgeEndpoint {
  if (!isRecord(value)) throwInvalidReconnection();
  const id = value.nodeId;
  if (typeof id !== 'string' || id.length === 0) throwInvalidReconnection();
  const portId = value.portId;
  if (portId !== undefined && typeof portId !== 'string') throwInvalidReconnection();
  return { nodeId: nodeId(id), ...(portId === undefined ? {} : { portId }) };
}

function captureConnectionAnchor(value: unknown): ConnectionAnchorIdentity {
  if (!isRecord(value)) throwInvalidReconnection();
  const id = value.nodeId;
  if (typeof id !== 'string' || id.length === 0) throwInvalidReconnection();
  const portId = value.portId;
  if (portId !== undefined && (typeof portId !== 'string' || portId.length === 0)) throwInvalidReconnection();
  const role = value.role;
  if (role !== 'source' && role !== 'target') throwInvalidReconnection();
  return { nodeId: nodeId(id), ...(portId === undefined ? {} : { portId }), role };
}

function toEndpoint(anchor: ConnectionAnchorIdentity): EdgeEndpoint {
  return anchor.portId === undefined ? { nodeId: anchor.nodeId } : { nodeId: anchor.nodeId, portId: anchor.portId };
}

function endpointsEqual(left: EdgeEndpoint, right: EdgeEndpoint): boolean {
  return left.nodeId === right.nodeId && left.portId === right.portId;
}

function throwInvalidReconnection(): never {
  throw new InteractionError('INVALID_CONNECTION', 'Reconnect Edge Command input is invalid.');
}
