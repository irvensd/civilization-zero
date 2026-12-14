export function neighbors(tile: number, size: number): number[] {
  const x = tile % size;
  const cells: number[] = [];
  if (tile >= size) cells.push(tile - size);
  if (x > 0) cells.push(tile - 1);
  if (x < size - 1) cells.push(tile + 1);
  if (tile < size * (size - 1)) cells.push(tile + size);
  return cells;
}

export function tileDistance(a: number, b: number, size: number): number {
  return Math.abs(a % size - b % size) + Math.abs(Math.floor(a / size) - Math.floor(b / size));
}
