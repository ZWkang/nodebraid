import type { SpatialEntry, SpatialIndex, WorldBounds } from './contracts';

const MAX_ENTRIES = 16;
const MIN_ENTRIES = 6;

interface EntryRecord<Id extends string> {
  readonly id: Id;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  leaf: LeafNode<Id> | null;
}

interface LeafNode<Id extends string> {
  readonly leaf: true;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  parent: BranchNode<Id> | null;
  children: EntryRecord<Id>[];
}

interface BranchNode<Id extends string> {
  readonly leaf: false;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  parent: BranchNode<Id> | null;
  children: TreeNode<Id>[];
}

type TreeNode<Id extends string> = LeafNode<Id> | BranchNode<Id>;

interface Box {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** Creates a pure, renderer-agnostic 2D AABB spatial index with canonical ascending ID query order. */
export function createSpatialIndex<Id extends string = string>(): SpatialIndex<Id> {
  const entries = new Map<Id, EntryRecord<Id>>();
  let root: TreeNode<Id> = createLeaf<Id>();

  const insertRecord = (record: EntryRecord<Id>): void => {
    const leaf = chooseLeaf(root, record);
    leaf.children.push(record);
    record.leaf = leaf;
    extendBox(leaf, record);

    let current: TreeNode<Id> | null = leaf;
    while (current !== null) {
      if (current.children.length > MAX_ENTRIES) {
        const sibling = splitNode(current);
        if (current.parent === null) {
          const nextRoot = createBranch<Id>([current, sibling]);
          root = nextRoot;
          return;
        }
        current.parent.children.push(sibling);
        sibling.parent = current.parent;
        extendBox(current.parent, current);
        extendBox(current.parent, sibling);
        current = current.parent;
      } else {
        if (current.parent !== null) extendBox(current.parent, current);
        current = current.parent;
      }
    }
  };

  const removeRecord = (record: EntryRecord<Id>): void => {
    const leaf = record.leaf;
    if (leaf === null) return;
    const index = leaf.children.indexOf(record);
    if (index >= 0) {
      const last = leaf.children.pop()!;
      if (index < leaf.children.length) leaf.children[index] = last;
    }
    record.leaf = null;

    const orphans: EntryRecord<Id>[] = [];
    let current: TreeNode<Id> | null = leaf;
    while (current !== null) {
      const parent: BranchNode<Id> | null = current.parent;
      if (parent !== null && current.children.length < MIN_ENTRIES) {
        const childIndex = parent.children.indexOf(current);
        if (childIndex >= 0) {
          const last = parent.children.pop()!;
          if (childIndex < parent.children.length) parent.children[childIndex] = last;
        }
        current.parent = null;
        collectEntries(current, orphans);
      } else {
        recomputeBox(current);
      }
      current = parent;
    }

    while (!root.leaf && root.children.length === 1) {
      root = root.children[0]!;
      root.parent = null;
    }
    if (!root.leaf && root.children.length === 0) {
      root = createLeaf<Id>();
    }
    for (const orphan of orphans) insertRecord(orphan);
  };

  const upsertValidated = (id: Id, bounds: WorldBounds): void => {
    const existing = entries.get(id);
    if (existing === undefined) {
      const record: EntryRecord<Id> = {
        id,
        minX: bounds.minX,
        minY: bounds.minY,
        maxX: bounds.maxX,
        maxY: bounds.maxY,
        leaf: null,
      };
      entries.set(id, record);
      insertRecord(record);
      return;
    }
    if (
      existing.minX === bounds.minX &&
      existing.minY === bounds.minY &&
      existing.maxX === bounds.maxX &&
      existing.maxY === bounds.maxY
    ) {
      return;
    }
    const leaf = existing.leaf;
    if (
      leaf !== null &&
      bounds.minX >= leaf.minX &&
      bounds.maxX <= leaf.maxX &&
      bounds.minY >= leaf.minY &&
      bounds.maxY <= leaf.maxY
    ) {
      existing.minX = bounds.minX;
      existing.minY = bounds.minY;
      existing.maxX = bounds.maxX;
      existing.maxY = bounds.maxY;
      recomputeUpward(leaf);
      return;
    }
    removeRecord(existing);
    existing.minX = bounds.minX;
    existing.minY = bounds.minY;
    existing.maxX = bounds.maxX;
    existing.maxY = bounds.maxY;
    insertRecord(existing);
  };

  const searchBox = (minX: number, minY: number, maxX: number, maxY: number): readonly Id[] => {
    if (entries.size === 0) return Object.freeze([]);
    if (root.maxX < minX || root.minX > maxX || root.maxY < minY || root.minY > maxY) {
      return Object.freeze([]);
    }
    const matches: Id[] = [];
    const stack: TreeNode<Id>[] = [root];
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node.leaf) {
        for (const child of node.children) {
          if (child.minX <= maxX && child.maxX >= minX && child.minY <= maxY && child.maxY >= minY) {
            matches.push(child.id);
          }
        }
      } else {
        for (const child of node.children) {
          if (child.minX <= maxX && child.maxX >= minX && child.minY <= maxY && child.maxY >= minY) {
            stack.push(child);
          }
        }
      }
    }
    matches.sort(compareIds);
    return Object.freeze(matches);
  };

  const searchPoint = (x: number, y: number, tolerance: number): readonly Id[] => {
    if (entries.size === 0) return Object.freeze([]);
    const minX = x - tolerance;
    const minY = y - tolerance;
    const maxX = x + tolerance;
    const maxY = y + tolerance;
    if (root.maxX < minX || root.minX > maxX || root.maxY < minY || root.minY > maxY) {
      return Object.freeze([]);
    }
    const matches: Id[] = [];
    const stack: TreeNode<Id>[] = [root];
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node.leaf) {
        for (const child of node.children) {
          if (
            child.minX <= maxX &&
            child.maxX >= minX &&
            child.minY <= maxY &&
            child.maxY >= minY &&
            withinAxisTolerance(x, child.minX, child.maxX, tolerance) &&
            withinAxisTolerance(y, child.minY, child.maxY, tolerance)
          ) {
            matches.push(child.id);
          }
        }
      } else {
        for (const child of node.children) {
          if (child.minX <= maxX && child.maxX >= minX && child.minY <= maxY && child.maxY >= minY) {
            stack.push(child);
          }
        }
      }
    }
    matches.sort(compareIds);
    return Object.freeze(matches);
  };

  return Object.freeze({
    insert(entry: SpatialEntry<Id>): void {
      const validated = captureEntry<Id>(entry);
      upsertValidated(validated.id, validated.bounds);
    },
    update(entry: SpatialEntry<Id>): void {
      const validated = captureEntry<Id>(entry);
      upsertValidated(validated.id, validated.bounds);
    },
    remove(id: Id): boolean {
      if (typeof id !== 'string') throw new TypeError('SpatialIndex id must be a string.');
      if (id.length === 0) throw new RangeError('SpatialIndex id must be a non-empty string.');
      const existing = entries.get(id);
      if (existing === undefined) return false;
      entries.delete(id);
      removeRecord(existing);
      return true;
    },
    bulkLoad(batch: readonly SpatialEntry<Id>[]): void {
      if (!Array.isArray(batch)) throw new TypeError('SpatialIndex bulkLoad entries must be an array.');
      const length: unknown = batch.length;
      if (typeof length !== 'number') {
        throw new TypeError('SpatialIndex bulkLoad entries length must be a number.');
      }
      if (!Number.isSafeInteger(length) || length < 0 || length > 0xffff_ffff) {
        throw new RangeError('SpatialIndex bulkLoad entries length must be a valid array length.');
      }
      const validated: Array<{ readonly id: Id; readonly bounds: WorldBounds }> = [];
      for (let index = 0; index < length; index += 1) {
        if (!Object.hasOwn(batch, index)) {
          throw new TypeError(`SpatialIndex bulkLoad entry at index ${index} must be an own entry.`);
        }
        validated.push(captureEntry<Id>(batch[index]));
      }
      if (validated.length === 0) return;

      const rebuildAll = entries.size === 0 || validated.length * 4 >= entries.size;
      if (!rebuildAll) {
        for (const item of validated) upsertValidated(item.id, item.bounds);
        return;
      }

      for (const item of validated) {
        const existing = entries.get(item.id);
        if (existing === undefined) {
          entries.set(item.id, {
            id: item.id,
            minX: item.bounds.minX,
            minY: item.bounds.minY,
            maxX: item.bounds.maxX,
            maxY: item.bounds.maxY,
            leaf: null,
          });
        } else {
          existing.minX = item.bounds.minX;
          existing.minY = item.bounds.minY;
          existing.maxX = item.bounds.maxX;
          existing.maxY = item.bounds.maxY;
          existing.leaf = null;
        }
      }
      root = buildStrTree([...entries.values()]);
    },
    queryRect(rect: WorldBounds): readonly Id[] {
      const bounds = captureBounds(rect, 'rect');
      return searchBox(bounds.minX, bounds.minY, bounds.maxX, bounds.maxY);
    },
    queryPoint(point: Readonly<{ x: number; y: number }>, tolerance = 0): readonly Id[] {
      const captured = capturePoint(point);
      if (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || tolerance < 0) {
        throw new RangeError('SpatialIndex queryPoint tolerance must be a finite non-negative number.');
      }
      return searchPoint(captured.x, captured.y, tolerance);
    },
    clear(): void {
      entries.clear();
      root = createLeaf<Id>();
    },
  });
}

function createLeaf<Id extends string>(children: EntryRecord<Id>[] = []): LeafNode<Id> {
  const node: LeafNode<Id> = {
    leaf: true,
    minX: Number.POSITIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
    parent: null,
    children,
  };
  for (const child of children) child.leaf = node;
  recomputeBox(node);
  return node;
}

function createBranch<Id extends string>(children: TreeNode<Id>[]): BranchNode<Id> {
  const node: BranchNode<Id> = {
    leaf: false,
    minX: Number.POSITIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
    parent: null,
    children,
  };
  for (const child of children) child.parent = node;
  recomputeBox(node);
  return node;
}

function buildStrTree<Id extends string>(records: EntryRecord<Id>[]): TreeNode<Id> {
  if (records.length === 0) return createLeaf<Id>();
  let level: TreeNode<Id>[] = packStrLevel(records, createLeaf);
  while (level.length > 1) {
    level = packStrLevel(level, createBranch);
  }
  return level[0]!;
}

function packStrLevel<Item extends Box, Parent>(items: Item[], createParent: (children: Item[]) => Parent): Parent[] {
  if (items.length <= MAX_ENTRIES) return [createParent(items)];
  const groupCount = Math.ceil(items.length / MAX_ENTRIES);
  const slices = Math.ceil(Math.sqrt(groupCount));
  const sliceSize = Math.ceil(items.length / slices);
  items.sort(compareMinX);

  const parents: Parent[] = [];
  for (let start = 0; start < items.length; start += sliceSize) {
    const slice = items.slice(start, start + sliceSize);
    slice.sort(compareMinY);
    for (let offset = 0; offset < slice.length; offset += MAX_ENTRIES) {
      parents.push(createParent(slice.slice(offset, offset + MAX_ENTRIES)));
    }
  }
  return parents;
}

function chooseLeaf<Id extends string>(root: TreeNode<Id>, item: Box): LeafNode<Id> {
  let current = root;
  while (!current.leaf) {
    let bestChild = current.children[0]!;
    let bestEnlargement = Number.POSITIVE_INFINITY;
    let bestArea = Number.POSITIVE_INFINITY;
    for (const child of current.children) {
      const area = boxArea(child);
      const enlarged = enlargedArea(child, item);
      const enlargement = enlarged - area;
      if (enlargement < bestEnlargement || (enlargement === bestEnlargement && area < bestArea)) {
        bestEnlargement = enlargement;
        bestArea = area;
        bestChild = child;
      }
    }
    current = bestChild;
  }
  return current;
}

function splitNode<Id extends string>(node: TreeNode<Id>): TreeNode<Id> {
  const children = node.children as Box[];
  const xMargin = axisMargin(children, compareMinX);
  const yMargin = axisMargin(children, compareMinY);
  if (xMargin <= yMargin) children.sort(compareMinX);
  else children.sort(compareMinY);

  const splitIndex = chooseSplitIndex(children);
  if (node.leaf) {
    const moved = node.children.splice(splitIndex);
    const sibling = createLeaf(moved);
    recomputeBox(node);
    return sibling;
  }
  const moved = node.children.splice(splitIndex);
  const sibling = createBranch(moved);
  recomputeBox(node);
  return sibling;
}

function axisMargin(items: Box[], comparator: (left: Box, right: Box) => number): number {
  items.sort(comparator);
  const count = items.length;
  let totalMargin = 0;
  for (let split = MIN_ENTRIES; split <= count - MIN_ENTRIES; split += 1) {
    totalMargin += rangeMargin(items, 0, split) + rangeMargin(items, split, count);
  }
  return totalMargin;
}

function chooseSplitIndex(items: readonly Box[]): number {
  const count = items.length;
  let bestIndex = MIN_ENTRIES;
  let bestOverlap = Number.POSITIVE_INFINITY;
  let bestArea = Number.POSITIVE_INFINITY;
  for (let split = MIN_ENTRIES; split <= count - MIN_ENTRIES; split += 1) {
    const left = rangeBox(items, 0, split);
    const right = rangeBox(items, split, count);
    const overlap = intersectionArea(left, right);
    const area = boxArea(left) + boxArea(right);
    if (overlap < bestOverlap || (overlap === bestOverlap && area < bestArea)) {
      bestOverlap = overlap;
      bestArea = area;
      bestIndex = split;
    }
  }
  return bestIndex;
}

function collectEntries<Id extends string>(node: TreeNode<Id>, target: EntryRecord<Id>[]): void {
  const stack: TreeNode<Id>[] = [node];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.leaf) {
      for (const entry of current.children) {
        entry.leaf = null;
        target.push(entry);
      }
      current.children.length = 0;
    } else {
      for (const child of current.children) {
        child.parent = null;
        stack.push(child);
      }
      current.children.length = 0;
    }
  }
}

function recomputeUpward<Id extends string>(start: TreeNode<Id>): void {
  let current: TreeNode<Id> | null = start;
  while (current !== null) {
    const prevMinX = current.minX;
    const prevMinY = current.minY;
    const prevMaxX = current.maxX;
    const prevMaxY = current.maxY;
    recomputeBox(current);
    if (
      current.minX === prevMinX &&
      current.minY === prevMinY &&
      current.maxX === prevMaxX &&
      current.maxY === prevMaxY
    ) {
      return;
    }
    current = current.parent;
  }
}

function recomputeBox<Id extends string>(node: TreeNode<Id>): void {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const child of node.children) {
    if (child.minX < minX) minX = child.minX;
    if (child.minY < minY) minY = child.minY;
    if (child.maxX > maxX) maxX = child.maxX;
    if (child.maxY > maxY) maxY = child.maxY;
  }
  node.minX = minX;
  node.minY = minY;
  node.maxX = maxX;
  node.maxY = maxY;
}

function extendBox(target: { minX: number; minY: number; maxX: number; maxY: number }, box: Box): void {
  if (box.minX < target.minX) target.minX = box.minX;
  if (box.minY < target.minY) target.minY = box.minY;
  if (box.maxX > target.maxX) target.maxX = box.maxX;
  if (box.maxY > target.maxY) target.maxY = box.maxY;
}

function rangeBox(items: readonly Box[], start: number, end: number): Box {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let index = start; index < end; index += 1) {
    const item = items[index]!;
    if (item.minX < minX) minX = item.minX;
    if (item.minY < minY) minY = item.minY;
    if (item.maxX > maxX) maxX = item.maxX;
    if (item.maxY > maxY) maxY = item.maxY;
  }
  return { minX, minY, maxX, maxY };
}

function rangeMargin(items: readonly Box[], start: number, end: number): number {
  const box = rangeBox(items, start, end);
  return box.maxX - box.minX + (box.maxY - box.minY);
}

function boxArea(box: Box): number {
  return (box.maxX - box.minX) * (box.maxY - box.minY);
}

function enlargedArea(target: Box, addition: Box): number {
  return (
    (Math.max(target.maxX, addition.maxX) - Math.min(target.minX, addition.minX)) *
    (Math.max(target.maxY, addition.maxY) - Math.min(target.minY, addition.minY))
  );
}

function intersectionArea(left: Box, right: Box): number {
  const minX = Math.max(left.minX, right.minX);
  const minY = Math.max(left.minY, right.minY);
  const maxX = Math.min(left.maxX, right.maxX);
  const maxY = Math.min(left.maxY, right.maxY);
  return Math.max(0, maxX - minX) * Math.max(0, maxY - minY);
}

function compareMinX(left: Box, right: Box): number {
  return left.minX - right.minX || left.maxX - right.maxX;
}

function compareMinY(left: Box, right: Box): number {
  return left.minY - right.minY || left.maxY - right.maxY;
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function captureEntry<Id extends string>(value: unknown): { readonly id: Id; readonly bounds: WorldBounds } {
  if (!isRecord(value)) throw new TypeError('SpatialIndex entry must be an object.');
  const id = value.id;
  if (typeof id !== 'string') throw new TypeError('SpatialIndex entry.id must be a string.');
  if (id.length === 0) throw new RangeError('SpatialIndex entry.id must be a non-empty string.');
  const bounds = captureBounds(value.bounds, 'entry.bounds');
  return { id: id as Id, bounds };
}

function captureBounds(value: unknown, label: string): WorldBounds {
  if (!isRecord(value)) throw new TypeError(`SpatialIndex ${label} must be an object.`);
  const minX = captureFiniteNumber(value.minX, `${label}.minX`);
  const minY = captureFiniteNumber(value.minY, `${label}.minY`);
  const maxX = captureFiniteNumber(value.maxX, `${label}.maxX`);
  const maxY = captureFiniteNumber(value.maxY, `${label}.maxY`);
  if (minX > maxX) throw new RangeError(`SpatialIndex ${label}.minX must not exceed maxX.`);
  if (minY > maxY) throw new RangeError(`SpatialIndex ${label}.minY must not exceed maxY.`);
  return { minX, minY, maxX, maxY };
}

function capturePoint(value: unknown): { readonly x: number; readonly y: number } {
  if (!isRecord(value)) throw new TypeError('SpatialIndex point must be an object.');
  return {
    x: captureFiniteNumber(value.x, 'point.x'),
    y: captureFiniteNumber(value.y, 'point.y'),
  };
}

function captureFiniteNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`SpatialIndex ${label} must be a finite number.`);
  }
  return value === 0 ? 0 : value;
}

function withinAxisTolerance(coord: number, min: number, max: number, tolerance: number): boolean {
  if (coord < min) return exactDiffWithin(min, coord, tolerance);
  if (coord > max) return exactDiffWithin(coord, max, tolerance);
  return true;
}

// Exact check for (high - low) <= tolerance where high > low and tolerance >= 0 are finite float64s.
function exactDiffWithin(high: number, low: number, tolerance: number): boolean {
  const negLow = -low;
  const sum = high + negLow;
  if (!Number.isFinite(sum)) return false;
  if (sum < tolerance) return true;
  if (sum > tolerance) return false;
  // Dekker FastTwoSum ordered by magnitude avoids intermediate overflow near Number.MAX_VALUE.
  const error = Math.abs(high) >= Math.abs(negLow) ? negLow - (sum - high) : high - (sum - negLow);
  return error <= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
