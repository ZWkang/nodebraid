import type { EntityWriter, GraphChange } from './contracts';
import { describeValueType, KernelError, throwEntityNotFound } from './kernel-error';
import { compareIds } from './ordering';
import type { EntityLookup } from './paged-entities';

type EntityKind = GraphChange['entity'];

interface Identified<Id extends string> {
  readonly id: Id;
}

interface WriterOptions<Id extends string, Entity extends Identified<Id>> {
  readonly kind: EntityKind;
  readonly getDraft: () => EntityLookup<Id, Entity>;
  readonly getMutableDraft: () => {
    get(id: Id): Entity | undefined;
    set(id: Id, entity: Entity): void;
    delete(id: Id): void;
  };
  readonly touchedIds: Set<Id>;
  readonly validateId: (value: Id) => Id;
  readonly freeze: (entity: Entity, id: Id) => Entity;
  readonly assertOpen: () => void;
  readonly onAdd: (entity: Entity) => void;
  readonly onReplace: (before: Entity, after: Entity) => void;
  readonly onRemove: (entity: Entity) => void;
}

export function createEntityWriter<Id extends string, Entity extends Identified<Id>>(
  options: WriterOptions<Id, Entity>,
): EntityWriter<Id, Entity> {
  const label = options.kind === 'node' ? 'Node' : 'Edge';
  const writeCaptured = (id: Id, entity: Entity): void => {
    // Capturing caller fields can write again through the same Transaction.
    const draft = options.getMutableDraft();
    const before = draft.get(id);
    draft.set(id, entity);
    if (before === undefined) options.onAdd(entity);
    else options.onReplace(before, entity);
    options.touchedIds.add(id);
  };
  return Object.freeze({
    add(entity: Entity): void {
      options.assertOpen();
      const id = options.validateId(entity.id);
      if (options.getDraft().has(id)) {
        throw new KernelError(
          'ENTITY_ALREADY_EXISTS',
          `${label} "${id}" already exists.`,
          Object.freeze({ entity: options.kind, id }),
        );
      }
      const frozen = options.freeze(entity, id);
      writeCaptured(id, frozen);
    },
    replace(id: Id, entity: Entity): void {
      options.assertOpen();
      const before = options.getDraft().get(id);
      if (before === undefined) {
        throwEntityNotFound(options.kind, id);
      }
      const actualId = entity.id;
      if (actualId !== id) {
        if (typeof actualId !== 'string') {
          throw new KernelError(
            'ENTITY_ID_MISMATCH',
            `Replacement ${label} ID does not match "${id}".`,
            Object.freeze({ entity: options.kind, id, receivedType: describeValueType(actualId) }),
          );
        }
        throw new KernelError(
          'ENTITY_ID_MISMATCH',
          `Replacement ${label} ID "${actualId}" does not match "${id}".`,
          Object.freeze({ entity: options.kind, id, actualId }),
        );
      }
      const frozen = options.freeze(entity, actualId);
      writeCaptured(id, frozen);
    },
    remove(id: Id): void {
      options.assertOpen();
      const entity = options.getDraft().get(id);
      if (entity === undefined) {
        throwEntityNotFound(options.kind, id);
      }
      options.getMutableDraft().delete(id);
      options.onRemove(entity);
      options.touchedIds.add(id);
    },
  });
}

export function collectEntityChanges<Id extends string, Entity extends Identified<Id>>(
  kind: EntityKind,
  before: EntityLookup<Id, Entity>,
  after: EntityLookup<Id, Entity>,
  touchedIds: ReadonlySet<Id>,
  equal: (left: Entity | null, right: Entity | null) => boolean,
): readonly GraphChange[] {
  if (touchedIds.size === 0) return [];
  const changes: GraphChange[] = [];
  for (const id of touchedIds) {
    const previous = before.get(id) ?? null;
    const next = after.get(id) ?? null;
    if (!equal(previous, next)) {
      changes.push(Object.freeze({ entity: kind, id, before: previous, after: next }) as unknown as GraphChange);
    }
  }
  if (changes.length > 1) changes.sort((left, right) => compareIds(left.id, right.id));
  return changes;
}
