import { LAND, MASSIVE } from './model.ts';
import type { Grid, Season } from './model.ts';
import { continents, regions } from './geography.ts';
import { mix32 } from './random.ts';

export const ZONE = { woodland: 1, taiga: 2, rainforest: 3, desert: 4, volcanic: 5 } as const;
export const PROJECT_COST = 5;
export const PROJECT_RADIUS = 6;
export const zones = Object.values(ZONE);

interface Ecosystem {
  name: string; food: string; tree: string; animal: string; material: string;
  project: string; benefit: string; climate: string;
  habitats: [string,string,string,string];
  // Local thresholds and offsets applied to the same moisture, food and water fields.
  treeLine: number; woodland: number; foodChance: number; waterChance: number;
  herdSpacing: number; woodDays: number; frost: boolean;
}

export const ecosystems: Record<number, Ecosystem> = {
  [ZONE.woodland]: {
    name: 'Temperate woods', food: 'Wild apples', tree: 'Oak', animal: 'Deer', material: 'Clay',
    project: 'Clay cisterns', benefit: 'Dry fields grow as fast as watered fields.',
    climate: 'Gentle rains feed oak groves. Apples regrow fastest in autumn.',
    habitats: ['Sandy shore','Meadow','Oak grove','Limestone ridge'],
    treeLine: 163, woodland: 107, foodChance: 7, waterChance: 4, herdSpacing: 73, woodDays: 9, frost: true,
  },
  [ZONE.taiga]: {
    name: 'Alpine taiga', food: 'Cloudberries', tree: 'Spruce', animal: 'Moose', material: 'Iron ore',
    project: 'Iron sickles', benefit: 'Each harvest can yield two extra food.',
    climate: 'Snow covers the peaks. Slow regrowth makes berries scarce in winter.',
    habitats: ['Fjord','Tundra','Spruce forest','Snow peak'],
    treeLine: 128, woodland: 116, foodChance: -9, waterChance: 1, herdSpacing: 86, woodDays: 14, frost: true,
  },
  [ZONE.rainforest]: {
    name: 'Rainforest', food: 'Mangoes', tree: 'Teak', animal: 'Tapirs', material: 'Healing herbs',
    project: 'Herb garden', benefit: 'Sick residents nearby recover twice as fast.',
    climate: 'Heavy rains keep springs full. Teak and fruit regrow throughout winter.',
    habitats: ['Mangroves','Floodplain','Teak jungle','Cloud forest'],
    treeLine: 174, woodland: 76, foodChance: 13, waterChance: 14, herdSpacing: 110, woodDays: 6, frost: false,
  },
  [ZONE.desert]: {
    name: 'Desert oases', food: 'Dates', tree: 'Acacia', animal: 'Gazelles', material: 'Rock salt',
    project: 'Salt stores', benefit: 'Preserved meals relieve 40 extra hunger nearby.',
    climate: 'Water and acacias cluster around oases. Summer heat raises thirst.',
    habitats: ['Salt flat','Dunes','Oasis','Sandstone mesa'],
    treeLine: 159, woodland: 191, foodChance: -13, waterChance: -14, herdSpacing: 135, woodDays: 19, frost: false,
  },
  [ZONE.volcanic]: {
    name: 'Volcanic hills', food: 'Figs', tree: 'Juniper', animal: 'Ibex', material: 'Obsidian',
    project: 'Obsidian tools', benefit: 'Foragers nearby can gather one extra food.',
    climate: 'Dark ridges surround fertile ash valleys. Springs stay open all year.',
    habitats: ['Black sand','Ash valley','Juniper grove','Basalt ridge'],
    treeLine: 121, woodland: 144, foodChance: 2, waterChance: -5, herdSpacing: 98, woodDays: 12, frost: false,
  },
};

// A climate is attached to the land, independent of changing political or walking boundaries.
const nativeZones:Record<string,number> = {
  Avelor: 1, Thalara: 2, Koru: 3, Serevan: 4, Meridia: 5,
  Driftwood: 1, 'The Finch': 1, Alva: 3, Nacre: 2, Luma: 5, Saffron: 4,
  Aster: 3, Orris: 3, Tern: 2, Vela: 4, Silva: 1, 'Far Haven': 5,
};
export const nativeZone = (name: string) => nativeZones[name];
export function nearestZone(tile:number) {
  let best = Infinity, zone = nativeZone(continents[0].name);
  for (const region of regions) {
    const [x,y] = region.ridges[0];
    const distance = (tile % MASSIVE - x)**2 + (Math.floor(tile / MASSIVE) - y)**2;
    if (distance < best) { best = distance; zone = nativeZone(region.name); }
  }
  return zone;
}

// A few small outcrops occur away from the preferred habitat. Stocks are finite.
export function depositAt(zone:number, terrain:number, wet:boolean, roll:number) {
  const favored = zone === ZONE.woodland ? wet || terrain === LAND.coast
    : zone === ZONE.taiga || zone === ZONE.volcanic ? terrain === LAND.highland
    : zone === ZONE.rainforest ? terrain === LAND.forest : terrain === LAND.coast || !wet && terrain === LAND.plains;
  return roll % (favored ? 12 : 36) === 0 ? 3 + (mix32(roll) % 6) : 0;
}

export function recovery(zone:number, season:Season, water:boolean) {
  if (zone === ZONE.rainforest) return water ? 60 : 72;
  if (zone === ZONE.desert) return season === 'summer' ? 215 : water ? 150 : 130;
  if (zone === ZONE.volcanic) return water ? 100 : 90;
  if (zone === ZONE.woodland && !water && season === 'autumn') return 55;
  const normal = season === 'spring' ? 80 : season === 'summer' ? 100 : season === 'autumn' ? 130 : 300;
  return zone === ZONE.taiga && !water ? normal + 50 : normal;
}

export function dormant(grid:Grid, tile:number, season:Season) {
  return season === 'winter' && (!grid.biome || ecosystems[grid.biome[tile]]?.frost !== false);
}
