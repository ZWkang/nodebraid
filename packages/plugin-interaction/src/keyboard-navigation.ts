import type { PluginDiagnostics } from '@nodebraid/diagnostics';
import type { CanvasSnapshot, CanvasView } from '@nodebraid/kernel';
import type { KernelService } from '@nodebraid/plugin-kernel';
import type { SelectionSnapshot, SessionService } from '@nodebraid/plugin-session';
import type { InputDisposition, RendererInput } from '@nodebraid/renderer-api';

import type { EffectiveInteractionConfig, KeyboardActivationTarget } from './contracts';
import { interactionDiagnosticEvents } from './diagnostic-events';
import type { InteractionMode } from './interaction-mode';

const preventDefaultDisposition: InputDisposition = Object.freeze({ defaultAction: 'prevent' });

/** @internal */
export function isTraversalKey(input: RendererInput): boolean {
  if (input.type !== 'key.down' || input.isComposing === true) return false;
  if (input.code !== 'Tab' && input.key !== 'Tab') return false;
  const { alt, control, meta } = input.modifiers;
  return !alt && !control && !meta;
}

/** @internal */
export function isActivationKey(input: RendererInput): boolean {
  if (input.type !== 'key.down' || input.isComposing === true) return false;
  if (input.code !== 'Enter' && input.code !== 'NumpadEnter' && input.key !== 'Enter') return false;
  const { alt, control, meta, shift } = input.modifiers;
  return !alt && !control && !meta && !shift;
}

/** @internal Computes the next entity in canonical traversal order (Nodes by ID, then Edges by ID). */
export function computeNextTraversedEntity(
  snapshot: CanvasSnapshot,
  selection: SelectionSnapshot,
  direction: 'forward' | 'backward',
): KeyboardActivationTarget | undefined {
  const entities: KeyboardActivationTarget[] = [];
  const sortedNodes = [...snapshot.nodes].sort((left, right) => compareIds(left.id, right.id));
  for (const node of sortedNodes) {
    entities.push(Object.freeze({ kind: 'node', id: node.id }));
  }
  const sortedEdges = [...snapshot.edges].sort((left, right) => compareIds(left.id, right.id));
  for (const edge of sortedEdges) {
    entities.push(Object.freeze({ kind: 'edge', id: edge.id }));
  }
  if (entities.length === 0) return undefined;

  if (selection.nodeIds.length === 0 && selection.edgeIds.length === 0) {
    return direction === 'forward' ? entities[0] : entities[entities.length - 1];
  }

  const selectedNodes = new Set(selection.nodeIds);
  const selectedEdges = new Set(selection.edgeIds);
  const isSelected = (entity: KeyboardActivationTarget): boolean =>
    entity.kind === 'node' ? selectedNodes.has(entity.id) : selectedEdges.has(entity.id);

  if (direction === 'forward') {
    let anchor = -1;
    for (let index = entities.length - 1; index >= 0; index -= 1) {
      if (isSelected(entities[index]!)) {
        anchor = index;
        break;
      }
    }
    if (anchor < 0) return entities[0];
    return entities[(anchor + 1) % entities.length];
  }

  let anchor = -1;
  for (let index = 0; index < entities.length; index += 1) {
    if (isSelected(entities[index]!)) {
      anchor = index;
      break;
    }
  }
  if (anchor < 0) return entities[entities.length - 1];
  return entities[(anchor - 1 + entities.length) % entities.length];
}

/** @internal Resolves the single selected entity if it exists in the committed Document View. */
export function resolveSingleActivationTarget(
  view: CanvasView,
  selection: SelectionSnapshot,
): KeyboardActivationTarget | undefined {
  if (selection.nodeIds.length === 1 && selection.edgeIds.length === 0) {
    const id = selection.nodeIds[0]!;
    return view.query.getNode(id) ? Object.freeze({ kind: 'node', id }) : undefined;
  }
  if (selection.nodeIds.length === 0 && selection.edgeIds.length === 1) {
    const id = selection.edgeIds[0]!;
    return view.query.getEdge(id) ? Object.freeze({ kind: 'edge', id }) : undefined;
  }
  return undefined;
}

/** @internal */
export function decideKeyboardNavigationDisposition(options: {
  readonly config: EffectiveInteractionConfig['keyboardNavigation'];
  readonly kernel: KernelService;
  readonly session: SessionService;
  readonly input: RendererInput;
}): InputDisposition | undefined {
  const { config, kernel, session, input } = options;
  if (!config.enabled) return undefined;
  if (isTraversalKey(input) && input.type === 'key.down') {
    const snapshot = kernel.read().snapshot;
    return snapshot.nodes.length > 0 || snapshot.edges.length > 0 ? preventDefaultDisposition : undefined;
  }
  if (isActivationKey(input) && input.type === 'key.down') {
    const selection = session.getSnapshot().selection;
    return selection.nodeIds.length + selection.edgeIds.length === 1 ? preventDefaultDisposition : undefined;
  }
  return undefined;
}

/** @internal */
export function handleKeyboardNavigationInput(options: {
  readonly config: EffectiveInteractionConfig['keyboardNavigation'];
  readonly kernel: KernelService;
  readonly session: SessionService;
  readonly diagnostics: PluginDiagnostics;
  readonly getMode: () => InteractionMode;
  readonly activeGestureType: string | undefined;
  readonly input: RendererInput;
}): InputDisposition | undefined {
  const { config, kernel, session, diagnostics, getMode, activeGestureType, input } = options;
  if (!config.enabled) return undefined;

  if (isTraversalKey(input) && input.type === 'key.down') {
    const snapshot = kernel.read().snapshot;
    if (snapshot.nodes.length === 0 && snapshot.edges.length === 0) return undefined;
    if (activeGestureType !== undefined) {
      diagnostics.emit({
        name: interactionDiagnosticEvents.inputRejected,
        level: 'info',
        attributes: {
          inputType: 'key.down',
          gestureType: activeGestureType,
          reason: 'active-gesture',
        },
      });
      return preventDefaultDisposition;
    }
    const next = computeNextTraversedEntity(
      snapshot,
      session.getSnapshot().selection,
      input.modifiers.shift ? 'backward' : 'forward',
    );
    if (next) {
      session.setSelection(
        next.kind === 'node' ? { nodeIds: [next.id], edgeIds: [] } : { nodeIds: [], edgeIds: [next.id] },
      );
    }
    return preventDefaultDisposition;
  }

  if (isActivationKey(input) && input.type === 'key.down') {
    const selection = session.getSnapshot().selection;
    if (selection.nodeIds.length + selection.edgeIds.length !== 1) return undefined;
    if (input.repeat || activeGestureType !== undefined) {
      diagnostics.emit({
        name: interactionDiagnosticEvents.inputRejected,
        level: 'info',
        attributes: {
          inputType: 'key.down',
          ...(activeGestureType !== undefined ? { gestureType: activeGestureType } : {}),
          reason: input.repeat ? 'repeat' : 'active-gesture',
        },
      });
      return preventDefaultDisposition;
    }
    const target = resolveSingleActivationTarget(kernel.read(), selection);
    if (!target) return undefined;
    diagnostics.emit({
      name: interactionDiagnosticEvents.entityActivated,
      level: 'info',
      attributes: {
        entityKind: target.kind,
        entityId: target.id,
        mode: getMode(),
      },
    });
    if (config.onActivate !== undefined) {
      try {
        config.onActivate(target);
      } catch (error) {
        diagnostics.reportFault(error, {
          name: interactionDiagnosticEvents.keyboardNavigationFault,
          attributes: {
            entityKind: target.kind,
            entityId: target.id,
          },
        });
      }
    }
    return preventDefaultDisposition;
  }

  return undefined;
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
