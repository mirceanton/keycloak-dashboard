/**
 * Split an ordered list into `columns` contiguous runs, choosing cut points
 * that minimize the tallest run (linear partition). The vertical column
 * layout uses this to keep alphabetical reading order while balancing
 * column heights. Runs are padded with empty arrays up to `columns`.
 */
export function partitionColumns<T>(items: T[], columns: number, height: (item: T) => number): T[][] {
  const n = items.length;
  const k = Math.max(1, Math.min(columns, n));
  const prefix = [0];
  for (const item of items) prefix.push(prefix[prefix.length - 1]! + height(item));
  const best: number[][] = Array.from({ length: k + 1 }, () => Array<number>(n + 1).fill(Infinity));
  const cut: number[][] = Array.from({ length: k + 1 }, () => Array<number>(n + 1).fill(0));
  best[0]![0] = 0;
  for (let c = 1; c <= k; c++) {
    for (let i = 1; i <= n; i++) {
      for (let j = c - 1; j < i; j++) {
        const value = Math.max(best[c - 1]![j]!, prefix[i]! - prefix[j]!);
        if (value < best[c]![i]!) {
          best[c]![i] = value;
          cut[c]![i] = j;
        }
      }
    }
  }
  const runs: T[][] = [];
  let end = n;
  for (let c = k; c >= 1; c--) {
    const start = cut[c]![end]!;
    runs.unshift(items.slice(start, end));
    end = start;
  }
  while (runs.length < columns) runs.push([]);
  return runs;
}
