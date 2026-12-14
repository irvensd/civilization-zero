import { personName } from './names.ts';
import { personality } from './personality.ts';
import { FAITH_NAMES, FAITH_SIZES, FOUNDERS, FEMALE_FOUNDERS, HOURS_PER_YEAR, LAND, MAX_HEALTH, TENETS, WORLD_FAITHS, gameCapacity, woodCapacity } from './model.ts';
import type { Agent, Grid, Religion, State, WorldConfig } from './model.ts';
import { mix32, nextRandom, stream } from './random.ts';
import { neighbors, tileDistance } from './spatial.ts';

function noise(x: number, y: number, span: number, salt: number): number {
  const ix = Math.floor(x / span), iy = Math.floor(y / span);
  const fx = x % span, fy = y % span;
  const corner = (cx: number, cy: number) => mix32(salt ^ Math.imul(cx, 0x9e3779b1) ^ Math.imul(cy, 0x85ebca77)) & 255;
  const upper = corner(ix, iy) * (span - fx) + corner(ix + 1, iy) * fx;
  const lower = corner(ix, iy + 1) * (span - fx) + corner(ix + 1, iy + 1) * fx;
  return Math.floor((upper * (span - fy) + lower * fy) / (span * span));
}

function retainMainland(terrain: Uint8Array, size: number): void {
  const seen = new Uint8Array(terrain.length);
  let mainland: number[] = [];
  for (let i = 0; i < terrain.length; i++) {
    if (seen[i] || !terrain[i]) continue;
    const component = [i];
    seen[i] = 1;
    for (let cursor = 0; cursor < component.length; cursor++) {
      for (const next of neighbors(component[cursor], size)) {
        if (!seen[next] && terrain[next]) {
          seen[next] = 1;
          component.push(next);
        }
      }
    }
    if (component.length > mainland.length) mainland = component;
  }
  for (const tile of mainland) seen[tile] = 2;
  for (let i = 0; i < terrain.length; i++) if (seen[i] !== 2) terrain[i] = LAND.ocean;
}

function makeGrid(config: WorldConfig, attempt: number): Grid {
  const { seed, size, ruggedness, waterDensity, foodAbundance } = config;
  const domain = stream(seed, 0x1001 + attempt);
  const heightSeed = stream(domain, 1), moistureSeed = stream(domain, 2), stockSeed = stream(domain, 3);
  const n = size * size;
  const grid: Grid = {
    terrain: new Uint8Array(n), elevation: new Uint8Array(n), foodCap: new Uint8Array(n),
    waterCap: new Uint8Array(n), food: new Uint8Array(n), water: new Uint8Array(n), wood: new Uint8Array(n),
    soil: new Uint8Array(n), paths: new Uint8Array(n), claims: new Uint8Array(n), game: new Uint8Array(n),
  };
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const tile = y * size + x;
      const dx = 2 * x - size + 1, dy = 2 * y - size + 1;
      const falloff = Math.floor(((dx * dx + dy * dy) * 170) / (size * size));
      const broad = noise(x, y, size / 4, heightSeed) - 128;
      const detail = noise(x, y, size / 16, heightSeed ^ 0x72a9) - 128;
      const elevation = 150 + Math.floor(broad / 2) + Math.floor(detail * (20 + ruggedness) / 180) - falloff;
      grid.elevation[tile] = Math.min(255, Math.max(0, elevation));
      if (elevation >= 64) grid.terrain[tile] = LAND.plains;
    }
  }
  retainMainland(grid.terrain, size);
  for (let tile = 0; tile < n; tile++) {
    if (!grid.terrain[tile]) continue;
    const x = tile % size, y = Math.floor(tile / size);
    const moisture = noise(x, y, size / 8, moistureSeed);
    const coast = neighbors(tile, size).some(next => !grid.terrain[next]);
    const high = grid.elevation[tile] >= 158 - Math.floor(ruggedness / 3);
    const forest = !high && !coast && moisture > 126;
    grid.terrain[tile] = coast ? LAND.coast : high ? LAND.highland : forest ? LAND.forest : LAND.plains;
    grid.wood[tile] = woodCapacity(grid.terrain[tile]);
    const herd = mix32(stockSeed ^ tile ^ 0x51ee7);
    const cap = gameCapacity(grid.terrain[tile]);
    grid.game[tile] = Math.min(cap, 1 + (herd % 2) + (grid.terrain[tile] === LAND.forest ? 1 : 0));
    const forage = mix32(stockSeed ^ tile);
    const spring = mix32(stockSeed ^ tile ^ 0xa42c1291);
    const foodChance = 6 + Math.floor(foodAbundance / 2) + (forest ? 23 : high ? -4 : 0);
    const waterChance = 2 + Math.floor(waterDensity / 4) + (moisture > 150 ? 5 : 0);
    if (forage % 100 < foodChance) grid.food[tile] = grid.foodCap[tile] = 3 + ((forage >>> 8) % 6) + Math.floor(foodAbundance / 15);
    if (!coast && spring % 100 < waterChance) grid.water[tile] = grid.waterCap[tile] = 10 + ((spring >>> 8) % 10);
  }
  return grid;
}

function chooseSpawns(grid: Grid, config: WorldConfig, attempt: number): number[] | null {
  const { size, seed } = config;
  let land = 0;
  const candidates: number[] = [];
  for (let tile = 0; tile < grid.terrain.length; tile++) {
    if (!grid.terrain[tile]) continue;
    land++;
    if (grid.waterCap[tile]) candidates.push(tile);
  }
  if (land < size * size / 5) return null;
  const salt = stream(seed, 0x2001 + attempt);
  candidates.sort((a, b) => mix32(salt ^ a) - mix32(salt ^ b) || a - b);
  const centers: number[] = [];
  const all: number[] = [];
  for (const tile of candidates) {
    if (centers.some(center => tileDistance(center, tile, size) < Math.floor(size / 6))) continue;
    const area = [tile], distances = new Map([[tile, 0]]);
    let food = 0, water = 0;
    for (let i = 0; i < area.length; i++) {
      const cell = area[i], d = distances.get(cell)!;
      food += grid.food[cell];
      water += grid.water[cell];
      if (d === 8) continue;
      for (const next of neighbors(cell, size)) {
        if (grid.terrain[next] && !distances.has(next)) {
          distances.set(next, d + 1);
          area.push(next);
        }
      }
    }
    if (area.length < 25 || food < 16 || water < 22) continue;
    // Multi-source distances inside the reachable neighborhood, not through ocean.
    function distanceToStock(stock: Uint8Array): Map<number, number> {
      const queue = area.filter(cell => stock[cell] > 0);
      const distance = new Map(queue.map(cell => [cell, 0]));
      for (let i = 0; i < queue.length; i++) {
        const cell = queue[i];
        for (const next of neighbors(cell, size)) {
          if (distances.has(next) && !distance.has(next)) {
            distance.set(next, distance.get(cell)! + 1);
            queue.push(next);
          }
        }
      }
      return distance;
    }
    const foodDistance = distanceToStock(grid.food), waterDistance = distanceToStock(grid.water);
    const eligible = area.filter(cell => foodDistance.get(cell)! <= 3 && waterDistance.get(cell)! <= 3);
    if (eligible.length < 25) continue;
    // Spread the neighborhood rather than putting all founders in the first BFS ring.
    const spawn: number[] = [];
    const separation = new Map(eligible.map(cell => [cell, Number.MAX_SAFE_INTEGER]));
    while (spawn.length < 25) {
      const best = eligible.reduce((a, b) => separation.get(b)! > separation.get(a)! ? b : a);
      spawn.push(best);
      separation.set(best, -1);
      for (const cell of eligible) {
        separation.set(cell, Math.min(separation.get(cell)!, tileDistance(cell, best, size)));
      }
    }
    centers.push(tile);
    all.push(...spawn);
    if (all.length === FOUNDERS) return all;
  }
  return null;
}

export function generate(config: WorldConfig): State {
  let founderRandomState = stream(config.seed, 0x3001);
  function roll(max: number): number {
    founderRandomState = nextRandom(founderRandomState);
    return founderRandomState % max;
  }
  for (let attempt = 0; attempt < 16; attempt++) {
    const grid = makeGrid(config, attempt);
    const spawns = chooseSpawns(grid, config, attempt);
    if (!spawns) continue;
    // The founders arrive with a mix of faiths; the rest hold none and may invent their own.
    const order = [...Array(FOUNDERS).keys()].sort((a, b) => mix32(config.seed ^ a ^ 0x5eed) - mix32(config.seed ^ b ^ 0x5eed) || a - b);
    const religions: Religion[] = [], faithOf: (number | null)[] = new Array(FOUNDERS).fill(null);
    let assigned = 0;
    for (const kind of WORLD_FAITHS) {
      const id = religions.length + 1;
      religions.push({ id, name: FAITH_NAMES[kind], kind, founder: order[assigned] + 1, founded: 0,
        tenet: TENETS[mix32(config.seed ^ id ^ 0xfa17) % TENETS.length] });
      for (let i = 0; i < FAITH_SIZES[kind]; i++) faithOf[order[assigned + i]] = id;
      assigned += FAITH_SIZES[kind];
    }
    const agents: Agent[] = spawns.map((tile, i) => ({
      social: personality(config.seed, i + 1), id: i + 1, name: personName(i + 1, config.seed, i < FEMALE_FOUNDERS ? 'female' : 'male'), tile, sex: i < FEMALE_FOUNDERS ? 'female' : 'male',
      curiosity: roll(101), thrift: roll(101), genius: roll(101), openness: roll(101), religion: faithOf[i],
      hunger: 40 + roll(110), thirst: 40 + roll(145), fatigue: roll(80), health: MAX_HEALTH,
      temper: mix32(config.seed ^ Math.imul(i + 1, 0x7feb352d) ^ 0x7e3a) % 101,
      food: 2, water: 2, wood: 0, sick: 0, severity: 0, lastFight: null, grudge: null,
      goal: null, discoveries: 0, memory: [], decision: null, death: null,
      born: 0, initialAge: (18 + mix32(config.seed ^ (i + 1) ^ 0x1697) % 11) * HOURS_PER_YEAR,
      generation: 1, parents: null, partners: [], pairedAt: null, lastBirth: null, home: null, plan: null,
    }));
    const initial = {
      food: FOUNDERS * 2 + grid.food.reduce((sum, value) => sum + value, 0),
      water: FOUNDERS * 2 + grid.water.reduce((sum, value) => sum + value, 0),
    };
    const game = grid.game.reduce((sum, units) => sum + units, 0);
    return { config, tick: 0, nextEvent: 1, founderRandomState, grid, agents, shelters: [], businesses: [], tech: [], religions, governments: [],
      tallies: { fights: 0, thefts: 0, trades: 0 }, divine: [], signs: [], chronicle: [],
      ledger: { initial, regrown: { food: 0, water: 0 }, granted: { food: 0, water: 0 }, hunted: { food: 0, water: 0 },
        consumed: { food: 0, water: 0 }, lost: { food: 0, water: 0 }, woodRegrown: 0, woodLost: 0,
        game: { initial: game, regrown: 0, lost: 0 }, gameHunted: 0 } };
  }
  throw new Error('No viable founder neighborhoods after 16 deterministic attempts. Try raising food abundance or fresh-water density.');
}
