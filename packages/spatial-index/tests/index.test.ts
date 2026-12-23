import { describe, expect, test } from 'bun:test';

import { createSpatialIndex, type SpatialEntry, type WorldBounds } from '../src';

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function boundsIntersect(left: WorldBounds, right: WorldBounds): boolean {
  return left.minX <= right.maxX && left.maxX >= right.minX && left.minY <= right.maxY && left.maxY >= right.minY;
}

const oracleFloatBuf = new ArrayBuffer(8);
const oracleFloatView = new DataView(oracleFloatBuf);

function toExactScaledBigInt(value: number): bigint {
  if (value === 0) return 0n;
  oracleFloatView.setFloat64(0, value, false);
  const bits = oracleFloatView.getBigUint64(0, false);
  const sign = bits >> 63n;
  const rawExp = Number((bits >> 52n) & 0x7ffn);
  const frac = bits & 0x000f_ffff_ffff_ffffn;
  const mag = rawExp === 0 ? frac : (1n << 52n) | frac;
  const shift = rawExp === 0 ? 0n : BigInt(rawExp - 1);
  const scaled = mag << shift;
  return sign === 1n ? -scaled : scaled;
}

function exactAxisWithin(coord: number, min: number, max: number, tolerance: number): boolean {
  if (coord < min) return exactOracleDiffWithin(min, coord, tolerance);
  if (coord > max) return exactOracleDiffWithin(coord, max, tolerance);
  return true;
}

// Independent BigInt dyadic oracle (in units of 2^-1074) avoiding FastTwoSum duplication.
function exactOracleDiffWithin(high: number, low: number, tolerance: number): boolean {
  return toExactScaledBigInt(high) - toExactScaledBigInt(low) <= toExactScaledBigInt(tolerance);
}

function createBruteForceOracle() {
  const entries = new Map<string, WorldBounds>();
  return {
    insert(entry: SpatialEntry<string>) {
      entries.set(entry.id, { ...entry.bounds });
    },
    update(entry: SpatialEntry<string>) {
      entries.set(entry.id, { ...entry.bounds });
    },
    remove(id: string): boolean {
      return entries.delete(id);
    },
    bulkLoad(batch: readonly SpatialEntry<string>[]) {
      for (const entry of batch) entries.set(entry.id, { ...entry.bounds });
    },
    queryRect(rect: WorldBounds): string[] {
      const result: string[] = [];
      for (const [id, bounds] of entries) {
        if (boundsIntersect(bounds, rect)) result.push(id);
      }
      return result.sort(compareIds);
    },
    queryPoint(point: Readonly<{ x: number; y: number }>, tolerance = 0): string[] {
      const result: string[] = [];
      for (const [id, bounds] of entries) {
        if (
          exactAxisWithin(point.x, bounds.minX, bounds.maxX, tolerance) &&
          exactAxisWithin(point.y, bounds.minY, bounds.maxY, tolerance)
        ) {
          result.push(id);
        }
      }
      return result.sort(compareIds);
    },
    clear() {
      entries.clear();
    },
  };
}

function createPrng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('@nodebraid/spatial-index', () => {
  test('returns empty frozen arrays on empty index and handles negative and zero-area bounds', () => {
    const index = createSpatialIndex<string>();
    const emptyRect = index.queryRect({ minX: -100, minY: -100, maxX: 100, maxY: 100 });
    expect(emptyRect).toEqual([]);
    expect(Object.isFrozen(emptyRect)).toBe(true);
    expect(index.queryPoint({ x: 0, y: 0 })).toEqual([]);
    expect(index.remove('missing')).toBe(false);

    index.insert({ id: 'neg', bounds: { minX: -50, minY: -40, maxX: -10, maxY: -5 } });
    index.insert({ id: 'point', bounds: { minX: -10, minY: -5, maxX: -10, maxY: -5 } });
    index.insert({ id: 'hline', bounds: { minX: -20, minY: 0, maxX: 20, maxY: 0 } });
    index.insert({ id: 'vline', bounds: { minX: 0, minY: -20, maxX: 0, maxY: 20 } });
    index.insert({ id: 'Z-upper', bounds: { minX: -15, minY: -15, maxX: 15, maxY: 15 } });
    index.insert({ id: 'a-lower', bounds: { minX: -15, minY: -15, maxX: 15, maxY: 15 } });

    // Canonical UTF-16 order puts 'Z-upper' before 'a-lower' (unlike localeCompare).
    expect(index.queryPoint({ x: -10, y: -5 })).toEqual(['Z-upper', 'a-lower', 'neg', 'point']);
    expect(index.queryPoint({ x: 0, y: 0 })).toEqual(['Z-upper', 'a-lower', 'hline', 'vline']);
    expect(index.queryRect({ minX: 0, minY: 0, maxX: 0, maxY: 0 })).toEqual(['Z-upper', 'a-lower', 'hline', 'vline']);
    expect(index.queryPoint({ x: -5, y: 0 }, 5)).toEqual(['Z-upper', 'a-lower', 'hline', 'neg', 'point', 'vline']);
  });

  test('supports incremental insert, update, remove, upsert, and clear', () => {
    const index = createSpatialIndex<string>();
    index.insert({ id: 'n1', bounds: { minX: 0, minY: 0, maxX: 10, maxY: 10 } });
    index.insert({ id: 'n2', bounds: { minX: 100, minY: 100, maxX: 120, maxY: 120 } });
    // Duplicate insert updates existing entry without duplicating ID.
    index.insert({ id: 'n1', bounds: { minX: 20, minY: 20, maxX: 30, maxY: 30 } });
    expect(index.queryPoint({ x: 5, y: 5 })).toEqual([]);
    expect(index.queryPoint({ x: 25, y: 25 })).toEqual(['n1']);

    // Update no-op and update move.
    index.update({ id: 'n1', bounds: { minX: 20, minY: 20, maxX: 30, maxY: 30 } });
    expect(index.queryPoint({ x: 25, y: 25 })).toEqual(['n1']);
    index.update({ id: 'n1', bounds: { minX: 105, minY: 105, maxX: 115, maxY: 115 } });
    expect(index.queryPoint({ x: 25, y: 25 })).toEqual([]);
    expect(index.queryPoint({ x: 110, y: 110 })).toEqual(['n1', 'n2']);

    // Update on absent ID inserts cleanly.
    index.update({ id: 'n3', bounds: { minX: 108, minY: 108, maxX: 112, maxY: 112 } });
    expect(index.queryPoint({ x: 110, y: 110 })).toEqual(['n1', 'n2', 'n3']);

    expect(index.remove('n2')).toBe(true);
    expect(index.remove('n2')).toBe(false);
    expect(index.queryPoint({ x: 110, y: 110 })).toEqual(['n1', 'n3']);

    index.clear();
    expect(index.queryRect({ minX: -1000, minY: -1000, maxX: 1000, maxY: 1000 })).toEqual([]);
    expect(index.remove('n1')).toBe(false);
  });

  test('bulkLoad validates atomically, deduplicates by last entry, and merges cleanly', () => {
    const index = createSpatialIndex<string>();
    index.insert({ id: 'keep', bounds: { minX: 0, minY: 0, maxX: 10, maxY: 10 } });

    expect(() =>
      index.bulkLoad([
        { id: 'valid', bounds: { minX: 1, minY: 1, maxX: 2, maxY: 2 } },
        { id: 'bad', bounds: { minX: Number.NaN, minY: 0, maxX: 5, maxY: 5 } },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      index.bulkLoad([
        { id: 'valid', bounds: { minX: 1, minY: 1, maxX: 2, maxY: 2 } },
        { id: '', bounds: { minX: 0, minY: 0, maxX: 5, maxY: 5 } },
      ]),
    ).toThrow(RangeError);
    // Index must remain unchanged after atomic bulkLoad rejection.
    expect(index.queryRect({ minX: -10, minY: -10, maxX: 20, maxY: 20 })).toEqual(['keep']);

    index.bulkLoad([
      { id: 'dup', bounds: { minX: 0, minY: 0, maxX: 5, maxY: 5 } },
      { id: 'dup', bounds: { minX: 50, minY: 50, maxX: 60, maxY: 60 } },
      { id: 'keep', bounds: { minX: 55, minY: 55, maxX: 65, maxY: 65 } },
    ]);
    expect(index.queryPoint({ x: 2, y: 2 })).toEqual([]);
    expect(index.queryPoint({ x: 56, y: 56 })).toEqual(['dup', 'keep']);
  });

  test('validates bounds, points, tolerances, and IDs at public boundaries', () => {
    const index = createSpatialIndex<string>();
    expect(() => index.insert({ id: 'a', bounds: { minX: 10, minY: 0, maxX: 5, maxY: 10 } })).toThrow(RangeError);
    expect(() => index.insert({ id: 'a', bounds: { minX: 0, minY: 10, maxX: 10, maxY: 5 } })).toThrow(RangeError);
    expect(() => index.insert({ id: 'a', bounds: { minX: Infinity, minY: 0, maxX: Infinity, maxY: 1 } })).toThrow(
      RangeError,
    );
    expect(() => index.insert({ id: 123 as never, bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 } })).toThrow(TypeError);
    expect(() => index.insert({ id: '', bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 } })).toThrow(RangeError);
    expect(() => index.update({ id: '', bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 } })).toThrow(RangeError);
    expect(() => index.insert(null as never)).toThrow(TypeError);
    expect(() => index.remove(123 as never)).toThrow(TypeError);
    expect(() => index.remove('')).toThrow(RangeError);
    expect(() => index.queryRect({ minX: 5, minY: 0, maxX: 2, maxY: 1 })).toThrow(RangeError);
    expect(() => index.queryRect({ minX: 0, minY: Number.NaN, maxX: 2, maxY: 1 })).toThrow(RangeError);
    expect(() => index.queryPoint({ x: Number.NaN, y: 0 })).toThrow(RangeError);
    expect(() => index.queryPoint({ x: 0, y: 0 }, -1)).toThrow(RangeError);
    expect(() => index.queryPoint({ x: 0, y: 0 }, Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => index.bulkLoad(null as never)).toThrow(TypeError);
  });

  test('differential fuzz test matches brute-force scan 100% across mixed workloads', () => {
    const scenarios = [
      { seed: 101, steps: 800, poolSize: 80, spread: 500, zeroAreaRate: 0.2 },
      { seed: 202, steps: 800, poolSize: 200, spread: 2000, zeroAreaRate: 0.35 },
      // Stress identical overlapping zero-area coordinates to test leaf splits and removals.
      { seed: 303, steps: 600, poolSize: 60, spread: 2, zeroAreaRate: 0.8 },
    ] as const;

    for (const scenario of scenarios) {
      const rand = createPrng(scenario.seed);
      const index = createSpatialIndex<string>();
      const oracle = createBruteForceOracle();
      const ids = Array.from({ length: scenario.poolSize }, (_, i) => `item-${String(i).padStart(3, '0')}`);

      const randomBounds = (): WorldBounds => {
        const minX = Math.round((rand() - 0.5) * scenario.spread * 2);
        const minY = Math.round((rand() - 0.5) * scenario.spread * 2);
        if (rand() < scenario.zeroAreaRate) {
          const kind = Math.floor(rand() * 3);
          return {
            minX,
            minY,
            maxX: kind === 1 ? minX + Math.round(rand() * 40) : minX,
            maxY: kind === 2 ? minY + Math.round(rand() * 40) : minY,
          };
        }
        return {
          minX,
          minY,
          maxX: minX + Math.round(rand() * 120),
          maxY: minY + Math.round(rand() * 120),
        };
      };

      for (let step = 0; step < scenario.steps; step += 1) {
        const op = rand();
        if (op < 0.25) {
          const id = ids[Math.floor(rand() * ids.length)]!;
          const entry = { id, bounds: randomBounds() };
          index.insert(entry);
          oracle.insert(entry);
        } else if (op < 0.48) {
          const id = ids[Math.floor(rand() * ids.length)]!;
          const entry = { id, bounds: randomBounds() };
          index.update(entry);
          oracle.update(entry);
        } else if (op < 0.65) {
          const id = ids[Math.floor(rand() * ids.length)]!;
          expect(index.remove(id)).toBe(oracle.remove(id));
        } else if (op < 0.72) {
          const count = Math.floor(rand() * 30);
          const batch: SpatialEntry<string>[] = [];
          for (let j = 0; j < count; j += 1) {
            batch.push({ id: ids[Math.floor(rand() * ids.length)]!, bounds: randomBounds() });
          }
          index.bulkLoad(batch);
          oracle.bulkLoad(batch);
        } else if (op < 0.74) {
          index.clear();
          oracle.clear();
        } else if (op < 0.87) {
          const rect = randomBounds();
          expect(index.queryRect(rect)).toEqual(oracle.queryRect(rect));
        } else {
          const point = {
            x: Math.round((rand() - 0.5) * scenario.spread * 2),
            y: Math.round((rand() - 0.5) * scenario.spread * 2),
          };
          const tolerance = rand() < 0.4 ? 0 : Math.round(rand() * 40);
          expect(index.queryPoint(point, tolerance)).toEqual(oracle.queryPoint(point, tolerance));
        }
      }
      const everything = { minX: -1e6, minY: -1e6, maxX: 1e6, maxY: 1e6 };
      expect(index.queryRect(everything)).toEqual(oracle.queryRect(everything));
    }
  });

  test('matches brute-force scan on 5,000 bulk-loaded entries with incremental moves', () => {
    const rand = createPrng(9999);
    const index = createSpatialIndex<string>();
    const oracle = createBruteForceOracle();
    const initial: SpatialEntry<string>[] = [];
    for (let i = 0; i < 5000; i += 1) {
      const x = (i % 100) * 180 - 9000;
      const y = Math.floor(i / 100) * 120 - 3000;
      initial.push({
        id: `node-${String(i).padStart(4, '0')}`,
        bounds: { minX: x, minY: y, maxX: x + 120, maxY: y + 60 },
      });
    }
    index.bulkLoad(initial);
    oracle.bulkLoad(initial);

    for (let i = 0; i < 100; i += 1) {
      const id = `node-${String(Math.floor(rand() * 5000)).padStart(4, '0')}`;
      const x = (rand() - 0.5) * 18000;
      const y = (rand() - 0.5) * 6000;
      const entry = { id, bounds: { minX: x, minY: y, maxX: x + 120, maxY: y + 60 } };
      index.update(entry);
      oracle.update(entry);
    }
    for (let i = 0; i < 50; i += 1) {
      const x = (rand() - 0.5) * 18000;
      const y = (rand() - 0.5) * 6000;
      const rect = { minX: x, minY: y, maxX: x + 600, maxY: y + 400 };
      expect(index.queryRect(rect)).toEqual(oracle.queryRect(rect));
      expect(index.queryPoint({ x, y }, 15)).toEqual(oracle.queryPoint({ x, y }, 15));
    }

    // Small bulkLoad on large index exercises incremental merge path.
    const extra = [
      { id: 'node-0000', bounds: { minX: -9999, minY: -9999, maxX: -9900, maxY: -9900 } },
      { id: 'node-extra', bounds: { minX: -9950, minY: -9950, maxX: -9920, maxY: -9920 } },
    ];
    index.bulkLoad(extra);
    oracle.bulkLoad(extra);
    expect(index.queryRect({ minX: -10000, minY: -10000, maxX: -9800, maxY: -9800 })).toEqual(
      oracle.queryRect({ minX: -10000, minY: -10000, maxX: -9800, maxY: -9800 }),
    );
  });

  test('condenses multi-level trees down to empty and handles extreme finite coordinates', () => {
    const index = createSpatialIndex<string>();
    const ids: string[] = [];
    for (let i = 0; i < 320; i += 1) {
      const id = `c-${String(i).padStart(3, '0')}`;
      ids.push(id);
      index.insert({ id, bounds: { minX: i * 10, minY: -i * 5, maxX: i * 10 + 4, maxY: -i * 5 + 4 } });
    }
    for (let i = 0; i < ids.length; i += 1) {
      expect(index.remove(ids[i]!)).toBe(true);
      if (i % 40 === 0) {
        expect(index.queryRect({ minX: -10000, minY: -10000, maxX: 10000, maxY: 10000 })).toEqual(ids.slice(i + 1));
      }
    }
    expect(index.queryRect({ minX: -10000, minY: -10000, maxX: 10000, maxY: 10000 })).toEqual([]);

    index.insert({ id: 'huge', bounds: { minX: -1e200, minY: -1e200, maxX: 1e200, maxY: 1e200 } });
    index.insert({ id: 'neg-zero', bounds: { minX: -0, minY: -0, maxX: 0, maxY: 0 } });
    expect(index.queryPoint({ x: 0, y: 0 })).toEqual(['huge', 'neg-zero']);
    expect(index.queryPoint({ x: 1e308, y: 0 }, 1e308)).toEqual(['huge', 'neg-zero']);
  });

  test('bulkLoad captures length once, rejects invalid/coercible Proxy lengths and sparse arrays without mutation', () => {
    const index = createSpatialIndex<string>();
    index.insert({ id: 'seed', bounds: { minX: 0, minY: 0, maxX: 10, maxY: 10 } });

    const nonNumberLengths: unknown[] = ['1', '0', '', null, undefined, false, 1n, Symbol('length')];
    for (const badLength of nonNumberLengths) {
      const proxy = new Proxy([{ id: 'x', bounds: { minX: 20, minY: 20, maxX: 30, maxY: 30 } }], {
        get(target, prop, receiver) {
          if (prop === 'length') return badLength;
          return Reflect.get(target, prop, receiver);
        },
      });
      expect(() => index.bulkLoad(proxy)).toThrow(TypeError);
    }

    let valueOfCalls = 0;
    const coercibleLength = {
      valueOf() {
        valueOfCalls += 1;
        return 1;
      },
    };
    const coercibleProxy = new Proxy([{ id: 'x', bounds: { minX: 20, minY: 20, maxX: 30, maxY: 30 } }], {
      get(target, prop, receiver) {
        if (prop === 'length') return coercibleLength;
        return Reflect.get(target, prop, receiver);
      },
    });
    expect(() => index.bulkLoad(coercibleProxy)).toThrow(TypeError);
    expect(valueOfCalls).toBe(0);

    const badNumericLengths = [-1, -0.5, 0.5, Number.NaN, Number.POSITIVE_INFINITY, 0x1_0000_0000];
    for (const badLength of badNumericLengths) {
      const proxy = new Proxy([{ id: 'x', bounds: { minX: 20, minY: 20, maxX: 30, maxY: 30 } }], {
        get(target, prop, receiver) {
          if (prop === 'length') return badLength;
          return Reflect.get(target, prop, receiver);
        },
      });
      expect(() => index.bulkLoad(proxy)).toThrow(RangeError);
    }

    const sparse: SpatialEntry<string>[] = [];
    sparse.length = 1;
    const inheritedEntry: SpatialEntry<string> = { id: 'proto', bounds: { minX: 20, minY: 20, maxX: 30, maxY: 30 } };
    const hadOwnZero = Object.hasOwn(Array.prototype, 0);
    const previousZeroDescriptor = Object.getOwnPropertyDescriptor(Array.prototype, 0);
    Object.defineProperty(Array.prototype, 0, {
      value: inheritedEntry,
      configurable: true,
      writable: true,
    });
    try {
      expect(() => index.bulkLoad(sparse)).toThrow(TypeError);
    } finally {
      if (hadOwnZero && previousZeroDescriptor) {
        Object.defineProperty(Array.prototype, 0, previousZeroDescriptor);
      } else {
        delete (Array.prototype as unknown as Record<number, unknown>)[0];
      }
    }

    // Prior state stays completely unchanged after all rejected bulkLoad calls.
    expect(index.queryRect({ minX: -100, minY: -100, maxX: 100, maxY: 100 })).toEqual(['seed']);

    // Proxy returning changing length must only have length read once.
    let lengthReads = 0;
    const singleReadProxy = new Proxy(
      [
        { id: 'first', bounds: { minX: 20, minY: 20, maxX: 30, maxY: 30 } },
        { id: 'second', bounds: { minX: 40, minY: 40, maxX: 50, maxY: 50 } },
      ],
      {
        get(target, prop, receiver) {
          if (prop === 'length') {
            lengthReads += 1;
            return lengthReads === 1 ? 1 : 2;
          }
          return Reflect.get(target, prop, receiver);
        },
      },
    );
    index.bulkLoad(singleReadProxy);
    expect(lengthReads).toBe(1);
    expect(index.queryRect({ minX: -100, minY: -100, maxX: 100, maxY: 100 })).toEqual(['first', 'seed']);
  });

  test('queryPoint uses exact closed-interval distance without float64 outward-rounding false positives', () => {
    const index = createSpatialIndex<string>();
    const base = 2 ** 53;

    // Populate >16 entries so multi-level BranchNode broad-phase traversal is also exercised.
    for (let i = 0; i < 18; i += 1) {
      index.insert({
        id: `filler-${String(i).padStart(2, '0')}`,
        bounds: { minX: i * 100, minY: i * 100, maxX: i * 100 + 10, maxY: i * 100 + 10 },
      });
    }
    index.insert({ id: 'box-left', bounds: { minX: base - 10, minY: 0, maxX: base, maxY: 10 } });
    index.insert({ id: 'box-right', bounds: { minX: base + 2, minY: 0, maxX: base + 10, maxY: 10 } });
    index.insert({ id: 'y-low', bounds: { minX: 0, minY: base - 10, maxX: 10, maxY: base } });
    index.insert({ id: 'y-high', bounds: { minX: 0, minY: base + 2, maxX: 10, maxY: base + 10 } });

    // X-axis: exact distance is 2 (> 1 and > 1.5), even though (base + 2) - 1 rounds to base and base + 1.5 rounds to base + 2.
    expect(index.queryPoint({ x: base + 2, y: 5 }, 1)).toEqual(['box-right']);
    expect(index.queryPoint({ x: base, y: 5 }, 1.5)).toEqual(['box-left']);
    expect(index.queryPoint({ x: base + 2, y: 5 }, 2)).toEqual(['box-left', 'box-right']);
    expect(index.queryPoint({ x: base, y: 5 }, 2)).toEqual(['box-left', 'box-right']);

    // Y-axis: symmetric ULP false-positive rejection and exact-distance inclusion.
    expect(index.queryPoint({ x: 5, y: base + 2 }, 1)).toEqual(['y-high']);
    expect(index.queryPoint({ x: 5, y: base }, 1.5)).toEqual(['y-low']);
    expect(index.queryPoint({ x: 5, y: base + 2 }, 2)).toEqual(['y-high', 'y-low']);
    expect(index.queryPoint({ x: 5, y: base }, 2)).toEqual(['y-high', 'y-low']);

    // Discriminating FastTwoSum error > 0 case (passes broad-phase, fails naive float64 subtraction):
    // exact (base - (-0.5)) = base + 0.5 > base, while float64 base - (-0.5) rounds down to base.
    const roundingIndex = createSpatialIndex<string>();
    roundingIndex.insert({ id: 'at-base', bounds: { minX: base, minY: 0, maxX: base, maxY: 0 } });
    expect(roundingIndex.queryPoint({ x: -0.5, y: 0 }, base)).toEqual([]);
    expect(roundingIndex.queryPoint({ x: 0.5, y: 0 }, base)).toEqual(['at-base']);

    // Extreme opposite-sign coordinates near ±Number.MAX_VALUE exercise both FastTwoSum magnitude-ordering
    // branches (|high| >= |low| and |low| > |high|) with sum === tolerance and error === +1 > 0, plus ±1e308 overflow.
    const extreme = createSpatialIndex<string>();
    extreme.insert({ id: 'neg-max', bounds: { minX: -Number.MAX_VALUE, minY: 0, maxX: -Number.MAX_VALUE, maxY: 0 } });
    extreme.insert({ id: 'pos-max', bounds: { minX: Number.MAX_VALUE, minY: 0, maxX: Number.MAX_VALUE, maxY: 0 } });
    extreme.insert({ id: 'neg-e308', bounds: { minX: -1e308, minY: 1e308, maxX: -1e308, maxY: 1e308 } });
    extreme.insert({ id: 'pos-e308', bounds: { minX: 1e308, minY: -1e308, maxX: 1e308, maxY: -1e308 } });
    // Exact distance from x=1 to -MAX_VALUE is MAX_VALUE + 1 > MAX_VALUE (must exclude neg-max; |low| > |high| branch).
    expect(extreme.queryPoint({ x: 1, y: 0 }, Number.MAX_VALUE)).toEqual(['neg-e308', 'pos-e308', 'pos-max']);
    // Exact distance from x=-1 to +MAX_VALUE is MAX_VALUE + 1 > MAX_VALUE (must exclude pos-max; |high| > |low| branch).
    expect(extreme.queryPoint({ x: -1, y: 0 }, Number.MAX_VALUE)).toEqual(['neg-e308', 'neg-max', 'pos-e308']);
    expect(extreme.queryPoint({ x: 0, y: 0 }, Number.MAX_VALUE)).toEqual([
      'neg-e308',
      'neg-max',
      'pos-e308',
      'pos-max',
    ]);
    // Exact distance between ±1e308 is 2e308 > MAX_VALUE (sum overflows to +Infinity -> must exclude opposite corner).
    expect(extreme.queryPoint({ x: 1e308, y: -1e308 }, Number.MAX_VALUE)).toEqual(['pos-e308', 'pos-max']);
  });
});
