export interface WorldBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface SpatialEntry<Id extends string = string> {
  readonly id: Id;
  readonly bounds: WorldBounds;
}

export interface SpatialIndex<Id extends string = string> {
  insert(entry: SpatialEntry<Id>): void;
  update(entry: SpatialEntry<Id>): void;
  remove(id: Id): boolean;
  bulkLoad(entries: readonly SpatialEntry<Id>[]): void;
  queryRect(rect: WorldBounds): readonly Id[];
  queryPoint(point: Readonly<{ x: number; y: number }>, tolerance?: number): readonly Id[];
  clear(): void;
}
