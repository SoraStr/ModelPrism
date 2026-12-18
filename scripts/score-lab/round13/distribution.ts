// Keep grouping independent of CSV writers. The same route may resolve to a
// shared identity, but an unscored row must never become a zero observation.
export function groupByReference<T extends { route: string; same: { scored: boolean } | null }>(
  rows: readonly T[],
  resolve: (route: string) => string = (route) => route,
) {
  const groups = new Map<string, { rows: T[]; scores: NonNullable<T["same"]>[] }>();
  for (const row of rows) {
    const id = resolve(row.route);
    let group = groups.get(id);
    if (!group) {
      group = { rows: [], scores: [] };
      groups.set(id, group);
    }
    group.rows.push(row);
    if (row.same?.scored) group.scores.push(row.same);
  }
  return groups;
}
