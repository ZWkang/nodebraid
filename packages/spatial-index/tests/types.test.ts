import { test } from 'bun:test';

import { createSpatialIndex, type SpatialEntry, type SpatialIndex, type WorldBounds } from '../src';

type BrandedId = string & { readonly __brand: 'spatial-test' };

test('keeps the public SpatialIndex contract type-safe', () => {
  const verifyTypes = () => {
    const bounds: WorldBounds = { minX: -10, minY: -20, maxX: 30, maxY: 40 };
    // @ts-expect-error WorldBounds coordinates stay readonly.
    bounds.minX = 0;

    const id = 'node-1' as BrandedId;
    const entry: SpatialEntry<BrandedId> = { id, bounds };
    // @ts-expect-error SpatialEntry properties stay readonly.
    entry.id = 'node-2' as BrandedId;

    const index: SpatialIndex<BrandedId> = createSpatialIndex<BrandedId>();
    index.insert(entry);
    index.update(entry);
    index.bulkLoad([entry]);
    const hits = index.queryRect(bounds);
    const pointHits = index.queryPoint({ x: 0, y: 0 }, 4);
    // @ts-expect-error Query results stay readonly.
    hits.push(id);
    // @ts-expect-error Query results stay readonly.
    pointHits.push(id);
    // @ts-expect-error Branded IDs reject plain strings.
    index.remove('plain-string');
    const first: BrandedId | undefined = hits[0];
    void first;
  };

  void verifyTypes;
});
