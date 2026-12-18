import type { CanvasNode, CanvasQuery, NodeId } from '@nodebraid/kernel';
import { commandService, defineCommand } from '@nodebraid/plugin-command';
import { kernelService } from '@nodebraid/plugin-kernel';
import { definePlugin } from '@nodebraid/runtime-cordis';

import type {
  GroupNodesInput,
  GroupNodesResult,
  ReparentNodesInput,
  ReparentNodesResult,
  UngroupNodeInput,
  UngroupNodeResult,
} from './contracts';
import { GroupingError } from './grouping-error';
import {
  captureEvidence,
  captureGroupNode,
  captureInputRecord,
  captureNonEmptyNodeIds,
  captureOptionalNodeId,
  captureRequiredNodeId,
  compareIds,
  type EvidenceNode,
} from './grouping-input';

export const groupNodesCommand = defineCommand<GroupNodesInput, GroupNodesResult>('grouping.group');
export const ungroupNodeCommand = defineCommand<UngroupNodeInput, UngroupNodeResult>('grouping.ungroup');
export const reparentNodesCommand = defineCommand<ReparentNodesInput, ReparentNodesResult>('grouping.reparent');

export const groupingPlugin = definePlugin({
  name: '@nodebraid/plugin-grouping',
  requires: { kernel: kernelService, commands: commandService },
  setup(context) {
    const { kernel, commands } = context.services;

    const groupRegistration = commands.register(groupNodesCommand, (input, execution) => {
      execution.signal.throwIfAborted();
      const record = captureInputRecord(input, 'Group Nodes Command');
      const groupNode = captureGroupNode(record.groupNode);
      const memberIds = captureNonEmptyNodeIds(record.nodeIds, 'Group Nodes Command');
      const evidence = captureEvidence(record.evidence, 'Group Nodes Command');
      const members = memberIds.map((id) => requireEvidenceNode(evidence.nodes, id, 'Group Nodes Command'));

      if (groupNode.parentId === groupNode.id) {
        throw new GroupingError('CYCLE_DETECTED', 'A group container cannot be its own parent.', {
          nodeId: groupNode.id,
          parentId: groupNode.parentId,
        });
      }
      const evidenceParent =
        groupNode.parentId === undefined
          ? undefined
          : requireEvidenceNode(evidence.nodes, groupNode.parentId, 'Group Nodes Command');

      const memberIdSet = new Set(memberIds);
      const { topLevelRoots, reliedAncestors } = resolveTopLevelRoots(members, memberIdSet, evidence.nodes);
      const blockedAncestors = new Set<NodeId>([groupNode.id, ...topLevelRoots.map((root) => root.id)]);

      execution.signal.throwIfAborted();
      const commit = kernel.transact(
        (transaction) => {
          if (transaction.query.getNode(groupNode.id) !== undefined) {
            throw new GroupingError('TARGET_CONFLICT', 'Group container Node ID already exists.', {
              nodeId: groupNode.id,
            });
          }
          for (const member of members) {
            if (transaction.query.getNode(member.id) !== member.ref) {
              throwStaleTarget('Group member Node changed since evidence was captured.', { nodeId: member.id });
            }
          }
          for (const ancestor of reliedAncestors) {
            if (transaction.query.getNode(ancestor.id) !== ancestor.ref) {
              throwStaleTarget('Intermediate ancestor Node changed since evidence was captured.', {
                nodeId: ancestor.id,
              });
            }
          }
          if (members.length > 1) {
            for (const root of topLevelRoots) {
              if (
                root.parentId !== undefined &&
                detectCycle(transaction.query, root.parentId, memberIdSet) !== undefined
              ) {
                throwStaleTarget('Member ancestor hierarchy changed since evidence was captured.', {
                  nodeId: root.id,
                });
              }
            }
          }
          if (evidenceParent !== undefined) {
            if (transaction.query.getNode(evidenceParent.id) !== evidenceParent.ref) {
              throwStaleTarget('Group parent Node changed since evidence was captured.', {
                nodeId: evidenceParent.id,
              });
            }
            const cycleNodeId = detectCycle(transaction.query, evidenceParent.id, blockedAncestors);
            if (cycleNodeId !== undefined) {
              throw new GroupingError(
                'CYCLE_DETECTED',
                'Grouping members under their own descendant would create a parent cycle.',
                { nodeId: cycleNodeId, parentId: evidenceParent.id },
              );
            }
          }
          transaction.nodes.add(groupNode);
          for (const root of topLevelRoots) {
            transaction.nodes.replace(root.id, withParentId(root.ref, groupNode.id));
          }
        },
        { origin: 'grouping', commandId: execution.commandId },
      );
      if (!commit) throw new Error('Group Nodes Command must produce a Canvas Commit.');
      return commit;
    });
    context.own(() => groupRegistration.dispose());

    const ungroupRegistration = commands.register(ungroupNodeCommand, (input, execution) => {
      execution.signal.throwIfAborted();
      const record = captureInputRecord(input, 'Ungroup Node Command');
      const groupNodeId = captureRequiredNodeId(record.groupNodeId, 'groupNodeId');
      const rawRemoveEdges = record.removeIncidentEdges;
      if (rawRemoveEdges !== undefined && typeof rawRemoveEdges !== 'boolean') {
        throw new GroupingError('INVALID_INPUT', 'Ungroup Node Command removeIncidentEdges must be a boolean.');
      }
      const removeIncidentEdges = rawRemoveEdges ?? false;
      const evidence = captureEvidence(record.evidence, 'Ungroup Node Command');
      const evidenceGroup = requireEvidenceNode(evidence.nodes, groupNodeId, 'Ungroup Node Command');
      const evidenceChildren = [...evidence.nodes.values()]
        .filter((node) => node.parentId === groupNodeId)
        .sort((left, right) => compareIds(left.id, right.id));
      const evidenceIncidentEdges = evidence.edges
        .filter((edge) => edge.sourceNodeId === groupNodeId || edge.targetNodeId === groupNodeId)
        .sort((left, right) => compareIds(left.id, right.id));

      execution.signal.throwIfAborted();
      const commit = kernel.transact(
        (transaction) => {
          if (transaction.query.getNode(groupNodeId) !== evidenceGroup.ref) {
            throwStaleTarget('Container Node changed since evidence was captured.', { nodeId: groupNodeId });
          }
          if (!sameEntityRefs(transaction.query.getChildren(groupNodeId), evidenceChildren)) {
            throwStaleTarget('Container direct children changed since evidence was captured.', { nodeId: groupNodeId });
          }
          if (!sameEntityRefs(transaction.query.getIncidentEdges(groupNodeId), evidenceIncidentEdges)) {
            throwStaleTarget('Container incident Edges changed since evidence was captured.', { nodeId: groupNodeId });
          }
          if (evidenceIncidentEdges.length > 0 && !removeIncidentEdges) {
            throw new GroupingError(
              'TARGET_CONFLICT',
              'Container Node still has incident Edges. Set removeIncidentEdges to true to remove them.',
              { nodeId: groupNodeId, edgeIds: evidenceIncidentEdges.map((edge) => edge.id) },
            );
          }
          for (const child of evidenceChildren) {
            transaction.nodes.replace(child.id, withParentId(child.ref, evidenceGroup.parentId));
          }
          if (removeIncidentEdges) {
            for (const edge of evidenceIncidentEdges) {
              transaction.edges.remove(edge.id);
            }
          }
          transaction.nodes.remove(groupNodeId);
        },
        { origin: 'grouping', commandId: execution.commandId },
      );
      if (!commit) throw new Error('Ungroup Node Command must produce a Canvas Commit.');
      return commit;
    });
    context.own(() => ungroupRegistration.dispose());

    const reparentRegistration = commands.register(reparentNodesCommand, (input, execution) => {
      execution.signal.throwIfAborted();
      const record = captureInputRecord(input, 'Reparent Nodes Command');
      const targetIds = captureNonEmptyNodeIds(record.nodeIds, 'Reparent Nodes Command');
      if (!('parentId' in record)) {
        throw new GroupingError(
          'INVALID_INPUT',
          'Reparent Nodes Command requires a parentId property (use undefined for root level).',
        );
      }
      const parentId = captureOptionalNodeId(record.parentId, 'parentId');
      const evidence = captureEvidence(record.evidence, 'Reparent Nodes Command');
      const targets = targetIds.map((id) => requireEvidenceNode(evidence.nodes, id, 'Reparent Nodes Command'));
      const targetIdSet = new Set(targetIds);
      if (parentId !== undefined && targetIdSet.has(parentId)) {
        throw new GroupingError('CYCLE_DETECTED', 'Cannot reparent a Node to itself.', {
          nodeId: parentId,
          parentId,
        });
      }
      const evidenceParent =
        parentId === undefined ? undefined : requireEvidenceNode(evidence.nodes, parentId, 'Reparent Nodes Command');

      execution.signal.throwIfAborted();
      return kernel.transact(
        (transaction) => {
          for (const target of targets) {
            if (transaction.query.getNode(target.id) !== target.ref) {
              throwStaleTarget('Target Node changed since evidence was captured.', { nodeId: target.id });
            }
          }
          if (evidenceParent !== undefined) {
            if (transaction.query.getNode(evidenceParent.id) !== evidenceParent.ref) {
              throwStaleTarget('Target parent Node changed since evidence was captured.', {
                nodeId: evidenceParent.id,
              });
            }
            const cycleNodeId = detectCycle(transaction.query, evidenceParent.id, targetIdSet);
            if (cycleNodeId !== undefined) {
              throw new GroupingError(
                'CYCLE_DETECTED',
                'Reparenting a Node under itself or one of its descendants would create a parent cycle.',
                { nodeId: cycleNodeId, parentId: evidenceParent.id },
              );
            }
          }
          for (const target of targets) {
            if (target.parentId !== parentId) {
              transaction.nodes.replace(target.id, withParentId(target.ref, parentId));
            }
          }
        },
        { origin: 'grouping', commandId: execution.commandId },
      );
    });
    context.own(() => reparentRegistration.dispose());
  },
});

function requireEvidenceNode(nodes: ReadonlyMap<NodeId, EvidenceNode>, id: NodeId, commandName: string): EvidenceNode {
  const node = nodes.get(id);
  if (!node) {
    throw new GroupingError('INVALID_INPUT', `${commandName} evidence does not contain Node "${id}".`, {
      nodeId: id,
    });
  }
  return node;
}

function resolveTopLevelRoots(
  members: readonly EvidenceNode[],
  memberSet: ReadonlySet<NodeId>,
  evidenceNodes: ReadonlyMap<NodeId, EvidenceNode>,
): { readonly topLevelRoots: readonly EvidenceNode[]; readonly reliedAncestors: readonly EvidenceNode[] } {
  const topLevelRoots: EvidenceNode[] = [];
  const reliedAncestors = new Map<NodeId, EvidenceNode>();

  for (const member of members) {
    const visited = new Set<NodeId>([member.id]);
    const intermediates: EvidenceNode[] = [];
    let nestedUnderMember = false;
    let cursor = member.parentId;
    while (cursor !== undefined) {
      if (visited.has(cursor)) {
        throw new GroupingError('INVALID_INPUT', 'Group Nodes Command evidence contains a parent cycle.', {
          nodeId: cursor,
        });
      }
      visited.add(cursor);
      if (memberSet.has(cursor)) {
        nestedUnderMember = true;
        break;
      }
      const ancestor = evidenceNodes.get(cursor);
      if (!ancestor) {
        throw new GroupingError('INVALID_INPUT', 'Group Nodes Command evidence references a missing parent Node.', {
          nodeId: member.id,
          parentId: cursor,
        });
      }
      intermediates.push(ancestor);
      cursor = ancestor.parentId;
    }
    if (nestedUnderMember) {
      for (const ancestor of intermediates) reliedAncestors.set(ancestor.id, ancestor);
    } else {
      topLevelRoots.push(member);
    }
  }
  return { topLevelRoots, reliedAncestors: [...reliedAncestors.values()] };
}

function detectCycle(query: CanvasQuery, startParentId: NodeId, blockedIds: ReadonlySet<NodeId>): NodeId | undefined {
  const visited = new Set<NodeId>();
  let cursor: NodeId | undefined = startParentId;
  while (cursor !== undefined) {
    if (blockedIds.has(cursor)) return cursor;
    if (visited.has(cursor)) return cursor;
    visited.add(cursor);
    cursor = query.getNode(cursor)?.parentId;
  }
  return undefined;
}

function withParentId(node: CanvasNode, parentId: NodeId | undefined): CanvasNode {
  const { parentId: _previous, ...rest } = node;
  return parentId === undefined ? rest : { ...rest, parentId };
}

function sameEntityRefs<Entity>(current: readonly Entity[], expected: readonly { readonly ref: Entity }[]): boolean {
  return current.length === expected.length && current.every((entity, index) => entity === expected[index]!.ref);
}

function throwStaleTarget(message: string, details: Readonly<Record<string, string>>): never {
  throw new GroupingError('STALE_TARGET', message, details);
}
