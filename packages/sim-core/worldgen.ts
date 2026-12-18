import { ZONE, depositAt, ecosystems, nativeZone } from './ecosystems.ts';
import { continents, islands, regions, landIndex, anchor } from './geography.ts';
import { personName } from './names.ts';
import { personality } from './personality.ts';
import { FAITH_NAMES, FAITH_SIZES, FOUNDERS, FEMALE_FOUNDERS, HOURS_PER_YEAR, LAND, MASSIVE, MAX_HEALTH, TENETS, WORLD_FAITHS, gameCapacity, woodCapacity } from './model.ts';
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

// A ridge uses the same grid corners for many adjacent samples. Compute
// each corner once and keep the original integer interpolation order.
function noiseField(span:number,salt:number,size:number=MASSIVE) {
  const stride=Math.ceil(size/span)+1;
  const corners=new Uint8Array(stride*stride);
  for(let y=0;y<stride;y++) for(let x=0;x<stride;x++) {
    corners[y*stride+x]=mix32(salt ^ Math.imul(x,0x9e3779b1) ^ Math.imul(y,0x85ebca77));
  }
  return (x:number,y:number)=>{
    const cx=Math.floor(x/span),cy=Math.floor(y/span),i=cy*stride+cx;
    const fx=x-cx*span,fy=y-cy*span;
    const upper=corners[i]*(span-fx)+corners[i+1]*fx;
    const lower=corners[i+stride]*(span-fx)+corners[i+stride+1]*fx;
    return Math.floor((upper*(span-fy)+lower*fy)/(span*span));
  };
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

function planet(grid:Grid,salt:number) {
  const size=MASSIVE;
  const large=[noiseField(96,salt),noiseField(32,salt^0x45b2)];
  const little=[noiseField(24,salt),noiseField(9,salt^0x45b2)];
  const fineAt=noiseField(8,salt^0xb13);
  for(const r of regions) {
    const [broadAt,roughAt]=islands.includes(r)?little:large;
    for(const [cx,cy,rx,ry,lean] of r.ridges) {
      const padding=Math.ceil(rx*1.32+ry*Math.abs(lean)*1.32);
      for(let y=Math.max(1,Math.floor(cy-ry*1.32));y<Math.min(size-1,cy+ry*1.32);y++) {
        for(let x=Math.max(1,cx-padding);x<Math.min(size-1,cx+padding);x++) {
          const distance=((x-cx-(y-cy)*lean)/rx)**2+((y-cy)/ry)**2;
          if(distance>1.67) continue;
          const broad=broadAt(x,y)-128;
          const rough=roughAt(x,y)-128;
          const fine=fineAt(x,y)-128;
          const h=Math.floor(169-113*distance+.40*broad+.25*rough+.12*fine);
          const t=y*size+x;
          grid.elevation[t]=Math.min(255,Math.max(grid.elevation[t],h));
          if(h>=64) grid.terrain[t]=LAND.plains;
        }
      }
    }
  }
  // Trim loose coastal pixels while retaining every named island.
  const {ids}=landIndex(grid.terrain,size);
  const keep=new Set(regions.map(r=>ids[anchor(r)]));
  if(keep.has(0) || keep.size!==regions.length) return null;
  for(let i=0;i<ids.length;i++) if(ids[i] && !keep.has(ids[i])) {
    grid.terrain[i]=LAND.ocean;
    ids[i]=0;
  }
  return ids;
}

function makeGrid(config: WorldConfig, attempt: number, regional: boolean) {
  const { seed, size, ruggedness, waterDensity, foodAbundance } = config;
  const domain = stream(seed, 0x1001 + attempt);
  const heightSeed = stream(domain, 1), moistureSeed = stream(domain, 2), stockSeed = stream(domain, 3);
  const n = size * size;
  const grid: Grid = {
    terrain: new Uint8Array(n), elevation: new Uint8Array(n), foodCap: new Uint8Array(n),
    waterCap: new Uint8Array(n), food: new Uint8Array(n), water: new Uint8Array(n), wood: new Uint8Array(n),
    soil: new Uint8Array(n), paths: new Uint8Array(n), claims: new Uint8Array(n), game: new Uint8Array(n),
  };
  const landIds = size === MASSIVE ? planet(grid, heightSeed) : undefined;
  if (landIds === null) return null;
  const climates = new Map<number, number>();
  if (regional && landIds) {
    grid.biome = new Uint8Array(n);
    grid.deposit = new Uint8Array(n);
    for (const region of regions) climates.set(landIds[anchor(region)], nativeZone(region.name));
  }
  if (!landIds) {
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
  }
  const moistureAt=noiseField(size===MASSIVE?52:size/8,moistureSeed,size);
  for (let tile = 0; tile < n; tile++) {
    if (!grid.terrain[tile]) continue;
    const x = tile % size, y = Math.floor(tile / size);
    const moisture = moistureAt(x,y);
    // Both generators leave the outermost ring as ocean.
    const coast = !grid.terrain[tile-1] || !grid.terrain[tile+1] ||
      !grid.terrain[tile-size] || !grid.terrain[tile+size];
    const zone = regional && landIds ? climates.get(landIds[tile])! : 0;
    const local = ecosystems[zone];
    const high = grid.elevation[tile] >= (local?.treeLine ?? (158 - Math.floor(ruggedness / 3)));
    const forest = !high && !coast && moisture > (local?.woodland ?? 126);
    grid.terrain[tile] = coast ? LAND.coast : high ? LAND.highland : forest ? LAND.forest : LAND.plains;
    grid.wood[tile] = woodCapacity(grid.terrain[tile]);
    const herd = mix32(stockSeed ^ tile ^ 0x51ee7);
    const cap = gameCapacity(grid.terrain[tile]);
    grid.game[tile] = size===MASSIVE && herd % (local?.herdSpacing ?? 97) !== 0 ? 0 : Math.min(cap, 1 + (herd % 2) + (grid.terrain[tile] === LAND.forest ? 1 : 0));
    const forage = mix32(stockSeed ^ tile);
    const spring = mix32(stockSeed ^ tile ^ 0xa42c1291);
    let foodChance = 6 + Math.floor(foodAbundance / 2) + (forest ? 23 : high ? -4 : 0);
    let waterChance = 2 + Math.floor(waterDensity / 4) + (moisture > 150 ? 5 : 0);
    if (local) {
      foodChance += local.foodChance;
      waterChance += local.waterChance;
      if (zone === ZONE.desert && forest) { waterChance += 64; foodChance += 31; }
      if (zone === ZONE.volcanic) foodChance += high ? -15 : 25;
    }
    if (forage % 100 < foodChance) grid.food[tile] = grid.foodCap[tile] = 3 + ((forage >>> 8) % 6) + Math.floor(foodAbundance / 15);
    if (!coast && spring % 100 < waterChance) grid.water[tile] = grid.waterCap[tile] = 10 + ((spring >>> 8) % 10);
    if (grid.biome && grid.deposit) {
      grid.biome[tile] = zone;
      grid.deposit[tile] = depositAt(zone, grid.terrain[tile], !!grid.waterCap[tile], mix32(stockSeed ^ tile ^ 0x10668));
    }
  }
  return { grid, landIds };
}

function chooseSpawns(grid: Grid, config: WorldConfig, attempt: number, ids?: Uint32Array): number[] | null {
  const { size, seed } = config;
  let land = 0;
  const candidates: number[] = [];
  const camps = ids ? continents.slice(0, 4).map(r => ids[anchor(r)]) : [];
  if (ids) {
    // Prefer fresh water within three tiles of the coast on each founding continent.
    const groups = camps.map(() => [] as number[]);
    for (let tile = 0; tile < ids.length; tile++) {
      if (!grid.waterCap[tile] || grid.terrain[tile] === LAND.highland) continue;
      const group = camps.indexOf(ids[tile]);
      if (group < 0) continue;
      if ([tile-3, tile+3, tile+size*3, tile-size*3].some(t => grid.terrain[t] === LAND.coast)) {
        groups[group].push(tile);
      }
    }
    for (const group of groups) {
      group.sort((a,b) => mix32(seed^a) - mix32(seed^b));
      candidates.push(...group);
    }
  } else {
    for (let tile = 0; tile < grid.terrain.length; tile++) {
      if (!grid.terrain[tile]) continue;
      land++;
      if (grid.waterCap[tile]) candidates.push(tile);
    }
    if (land < size * size / 5) return null;
    const salt = stream(seed, 0x2001 + attempt);
    candidates.sort((a, b) => mix32(salt ^ a) - mix32(salt ^ b) || a - b);
  }
  const centers: number[] = [];
  const all: number[] = [];
  for (const tile of candidates) {
    if (ids && ids[tile] !== camps[centers.length]) continue;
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
    if (all.length === FOUNDERS) {
      // Founder IDs 1–50 are women, 51–100 are men. Distribute both groups.
      return size===MASSIVE ? [...all.filter((_,i)=>i%2===0),...all.filter((_,i)=>i%2===1)] : all;
    }
  }
  return null;
}

export function generate(config: WorldConfig, regional = config.size === MASSIVE): State {
  let founderRandomState = stream(config.seed, 0x3001);
  function roll(max: number): number {
    founderRandomState = nextRandom(founderRandomState);
    return founderRandomState % max;
  }
  for (let attempt = 0; attempt < 16; attempt++) {
    const generated = makeGrid(config, attempt, regional);
    if (!generated) continue;
    const { grid, landIds } = generated;
    const spawns = chooseSpawns(grid, config, attempt, landIds);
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
    const initial={food:FOUNDERS*2,water:FOUNDERS*2};
    let game=0;
    for(let t=0;t<grid.food.length;t++) {
      initial.food+=grid.food[t];
      initial.water+=grid.water[t];
      game+=grid.game[t];
    }
    return { ...(grid.biome?{boatbuildingAfter:0,shipyardsAfter:0,sailingAfter:0}:{}),config, tick: 0, nextEvent: 1, founderRandomState, grid, agents, shelters: [], businesses: [], tech: [], religions, governments: [],
      tallies: { fights: 0, thefts: 0, trades: 0 }, divine: [], signs: [], chronicle: [],
      ledger: { initial, regrown: { food: 0, water: 0 }, granted: { food: 0, water: 0 }, hunted: { food: 0, water: 0 },
        consumed: { food: 0, water: 0 }, lost: { food: 0, water: 0 }, woodRegrown: 0, woodLost: 0,
        game: { initial: game, regrown: 0, lost: 0 }, gameHunted: 0 } };
  }
  throw new Error('No viable founder neighborhoods after 16 deterministic attempts. Try raising food abundance or fresh-water density.');
}
