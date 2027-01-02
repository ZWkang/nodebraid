import { compareIds } from './ordering';

export interface EntityLookup<Id, Entity> {
  readonly size: number;
  get(id: Id): Entity | undefined;
  has(id: Id): boolean;
  values(after?: Id): Iterable<Entity>;
}

const pageSize = 256;

// A draft owns its directory and only the pages it writes. Published tables
// are read-only for the rest of their lifetime. No link to a prior directory.
export class PagedEntities<Id extends string, Entity extends { readonly id: Id }> implements EntityLookup<Id, Entity> {
  readonly #pages: Entity[][];
  readonly #owned = new WeakSet<Entity[]>();
  #snapshot?: readonly Entity[];

  constructor(
    pages: Entity[][] = [],
    public size = 0,
  ) {
    this.#pages = pages;
  }

  fork(): PagedEntities<Id, Entity> {
    return new PagedEntities<Id, Entity>(this.#pages.slice(), this.size);
  }

  #pageIndex(id: Id): number {
    let low = 0;
    let high = this.#pages.length - 1;
    while (low < high) {
      const mid = (low + high) >>> 1;
      const page = this.#pages[mid]!;
      if (compareIds(page[page.length - 1]!.id, id) < 0) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  #writable(index: number): Entity[] {
    const page = this.#pages[index];
    if (page && this.#owned.has(page)) return page;
    const copy = page ? page.slice() : [];
    this.#owned.add(copy);
    this.#pages[index] = copy;
    return copy;
  }

  get(id: Id): Entity | undefined {
    if (typeof id !== 'string') return undefined;
    const page = this.#pages[this.#pageIndex(id)];
    if (!page) return undefined;
    const item = page[lowerBound(page, id)];
    return item?.id === id ? item : undefined;
  }

  has(id: Id): boolean {
    return this.get(id) !== undefined;
  }

  set(id: Id, entity: Entity): Entity | undefined {
    const index = this.#pageIndex(id);
    const page = this.#writable(index);
    const offset = lowerBound(page, id);
    const previous = page[offset];
    if (previous?.id === id) {
      page[offset] = entity;
      return previous;
    }
    this.size++;
    page.splice(offset, 0, entity);
    if (page.length > pageSize) {
      const right = page.splice(pageSize / 2);
      this.#owned.add(right);
      this.#pages.splice(index + 1, 0, right);
    }
    return undefined;
  }

  delete(id: Id): void {
    // The writer has already checked membership.
    const index = this.#pageIndex(id);
    const page = this.#writable(index);
    this.size--;
    page.splice(lowerBound(page, id), 1);
    if (page.length === 0) {
      this.#pages.splice(index, 1);
    } else if (page.length < pageSize / 2 && this.#pages.length > 1) {
      const left = index === 0 ? 0 : index - 1;
      const right = this.#pages[left + 1]!;
      if (this.#pages[left]!.length + right.length <= pageSize) {
        this.#writable(left).push(...right);
        this.#pages.splice(left + 1, 1);
      }
    }
  }

  *values(after?: Id): Iterable<Entity> {
    let index = after === undefined ? 0 : this.#pageIndex(after);
    if (after !== undefined && this.#pages.length) {
      const page = this.#pages[index++]!;
      yield* successors(page, after);
    }
    for (; index < this.#pages.length; index++) yield* this.#pages[index]!;
  }

  snapshot(): readonly Entity[] {
    if (this.#snapshot === undefined) {
      const result = new Array<Entity>(this.size);
      let offset = 0;
      for (const page of this.#pages) {
        for (const entity of page) result[offset++] = entity;
      }
      this.#snapshot = Object.freeze(result);
    }
    return this.#snapshot;
  }
}

function lowerBound(page: readonly { readonly id: string }[], id: string): number {
  let low = 0;
  let high = page.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (compareIds(page[mid]!.id, id) < 0) low = mid + 1;
    else high = mid;
  }
  return low;
}

export function* successors<Entity extends { readonly id: string }>(
  entities: readonly Entity[],
  id: string,
): Iterable<Entity> {
  let index = lowerBound(entities, id);
  if (entities[index]?.id === id) index++;
  for (; index < entities.length; index++) yield entities[index]!;
}
