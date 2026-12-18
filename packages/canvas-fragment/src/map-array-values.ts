// Input arrays must not control validation through map, iterator or species hooks.
export function mapArrayValues<Value>(values: readonly unknown[], project: (value: unknown) => Value): Value[] {
  const length = +values.length;
  const mapped: Value[] = [];
  for (const index of Array.prototype.keys.call({ length })) {
    mapped.push(project(values[index]));
  }
  return mapped;
}
