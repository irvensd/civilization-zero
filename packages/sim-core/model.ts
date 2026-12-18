import type { Village } from './villages.ts';
import type { GodCommand, GodState } from './authority.ts';
import type { Social } from './personality.ts';
import { mix32 } from './random.ts';

export const MASSIVE=2048;
export const PLANET_VERSIONS = Object.freeze({ schema: 19, rules: 19, generator: 11, random: 1 });
export const MASSIVE_V18 = Object.freeze({ schema: 18, rules: 18, generator: 11, random: 1 });
export const MASSIVE_V17 = Object.freeze({ schema: 17, rules: 17, generator: 11, random: 1 });
export const MASSIVE_V16 = Object.freeze({ schema: 16, rules: 16, generator: 11, random: 1 });
export const MASSIVE_V15 = Object.freeze({ schema: 15, rules: 15, generator: 10, random: 1 });
export const VERSIONS = Object.freeze({ schema: 14, rules: 14, generator: 9, random: 1 });
export const HOURS_PER_DAY = 24;
export const DAYS_PER_YEAR = 365;
export const HOURS_PER_YEAR = HOURS_PER_DAY * DAYS_PER_YEAR;
export const FOUNDERS = 100;
export const FEMALE_FOUNDERS = 50;
export const MAX_LIVING = 1024;
// Stable person IDs span all generations, independent of the living budget.
export const MAX_PERSON_ID = 0xffffffff;
export const ADULT_AGE = 16 * HOURS_PER_YEAR;
export const BIRTH_INTERVAL = 365 * HOURS_PER_DAY;
export const SHELTER_WOOD = 4;
export const STALL_LIMIT = 16;
export const BUSINESS_LIMIT = 256;
export const FIGHT_COOLDOWN = 48;
export const PARTNER_LIMIT = 3;
export const GOVERNMENT_LIMIT = 24;
export const GOVERNMENT_MIN_RESIDENTS = 6;
export const MEMORY_LIMIT = 32;
export const ROUTE_LIMIT = 128;
export const LOAD_LIMIT = 4;
export const MAX_DEBT = 1000;
export const MAX_HEALTH = 1000;
export const MAX_TICK = 1_000_000_000;

export const LAND = Object.freeze({ ocean: 0, coast: 1, plains: 2, forest: 3, highland: 4 });
export type Resource = 'food' | 'water';
export const SEXES = ['female', 'male'] as const;
export type Sex = (typeof SEXES)[number];
export const TECHS = ['toolmaking', 'medicine', 'fire'] as const;
export type Tech = (typeof TECHS)[number];
export const LAWS = ['provision', 'shelter'] as const;
export type Law = (typeof LAWS)[number];
export const SETTLEMENT_NAMES = Object.freeze([
  'River\'s Mouth', 'Oak Hollow', 'Stone Hold', 'Salt Shore', 'High Pasture', 'Green Vale', 'Wind Cleft',
  'Deep Ford', 'Iron Bend', 'Ash Hollow', 'Wolf\'s Den', 'Fox Run', 'Bear\'s Seat', 'Hawk\'s Nest',
  'Eagle\'s Crag', 'Moss Ford', 'Pine Hold', 'Elm Rest', 'Willow\'s Weep', 'Thorn Hold', 'Golden Hill',
  'Clear Spring', 'Black Oak', 'Cold Water', 'Tall Grass', 'Old Stone', 'Swift River', 'Quiet Bend',
  'High Bridge', 'Mud Flat', 'Rock Pool', 'Goose Ford', 'Hare Run', 'Birch Hold', 'Dew Pond'
]);
/** Faiths that arrive with the founders. Anyone unaffiliated may invent a new one. */
export const WORLD_FAITHS = ['christian', 'muslim', 'hindu', 'buddhist', 'jewish'] as const;
export type WorldFaith = (typeof WORLD_FAITHS)[number];
export const FAITH_NAMES: Readonly<Record<WorldFaith, string>> = Object.freeze({
  christian: 'Christianity', muslim: 'Islam', hindu: 'Hinduism', buddhist: 'Buddhism', jewish: 'Judaism',
});
export const FAITH_SIZES: Readonly<Record<WorldFaith, number>> = Object.freeze({
  christian: 30, muslim: 25, hindu: 12, buddhist: 10, jewish: 8,
});
/** What an invented religion asks of its followers: to share, to build, to wander, or to keep. */
export const TENETS = ['share', 'shelter', 'wander', 'thrift'] as const;
export type Tenet = (typeof TENETS)[number];
export const RELIGION_LIMIT = 32;
export const SIGN_LIMIT = 256;
export const DIVINE_LIMIT = 4096;
export const DIVINE_RADIUS = 3;
export const DIVINE_COOLDOWN = 7 * HOURS_PER_DAY;
export const SIGN_MEMORY = 365 * HOURS_PER_DAY;
/** What a god may do: change conditions and leave signs. People still decide what it means. */
export const DIVINE_POWERS = ['rain', 'bounty', 'blight', 'omen'] as const;
export type Divine = (typeof DIVINE_POWERS)[number];
/** A person's own plan for the day: what they mean to get done, not what a god wants. */
export const PLAN_KINDS = ['store-food', 'store-water', 'build', 'family', 'trade', 'wander'] as const;
export type PlanKind = (typeof PLAN_KINDS)[number];
export interface Plan { kind: PlanKind; until: number }
export const CHRONICLE_LIMIT = 1200;
export const PLAN_DAYS = 1;
export const DAYS_PER_SEASON = 91;
export const SEASONS = ['spring', 'summer', 'autumn', 'winter'] as const;
export type Season = (typeof SEASONS)[number];
export const SOIL_LIMIT = 3;
export const PATH_LIMIT = 3;
export const GAME_LIMIT = 4;
export const CLAIM_RADIUS = 3;
export const INVENTED_NAMES = Object.freeze(['Sun Path', 'River Covenant', 'Stone Circle', 'Wind Song', 'Harvest Way',
  'Mountain Oath', 'Star Choir', 'Deep Water', 'Ash Garden', 'Long Road', 'First Fire', 'Salt Covenant',
  'Moon Well', 'Thunder Drum', 'Green Shoot', 'Quiet Stone', 'Dawn Chant', 'Rain Keeper', 'Iron Oath',
  'Hearth Song', 'Wanderers\u2019 Creed', 'Two Hands', 'Open Bowl', 'Night Watch']);
export const CAUSES = ['hunger', 'thirst', 'multiple', 'old-age', 'violence', 'illness', 'judgment'] as const;
export type Cause = (typeof CAUSES)[number];
export type Action = 'extract' | 'consume' | 'gather' | 'move' | 'rest' | 'wait' | 'share' | 'collect-wood' | 'build'
  | 'attack' | 'trade' | 'steal' | 'stock' | 'withdraw';
export type Reason = 'outpost' | 'embark' | 'sailing' | 'landfall' | 'shipyard' | 'boatbuilding' | 'reserves' | 'exploration' | 'known-resource' | 'need' | 'fatigue' | 'idle' | 'help' | 'shelter' | 'family' | 'village'
  | 'illness' | 'desperation' | 'revenge' | 'business' | 'sign';
export type Outcome = 'applied' | 'unavailable';

export interface WorldConfig { villagesAfter?: number; socialAfter: number; populationLimit: number; seed: number; size: 128 | 256 | 512 | typeof MASSIVE; ruggedness: number; foodAbundance: number; waterDensity: number; replenishment: number }
export interface Observation { tile: number; seen: number; visits: number; food: number; water: number; game: number; waterSource: boolean }
export interface Intent { kind: Action; reason: Reason; score: number; tile: number; resource: Resource | null; target?: number }
/** Partners consent to each other; how many they accept depends on their openness. */
export interface Agent {
  social: Social;
  id: number; name: string; tile: number; sex: Sex; curiosity: number; thrift: number; temper: number; genius: number; openness: number;
  religion: number | null;
  hunger: number; thirst: number; fatigue: number; health: number; food: number; water: number; wood: number;
  sick: number; severity: number; lastFight: number | null; grudge: number | null;
  goal: number | null; discoveries: number; memory: Observation[];
  decision: (Intent & { outcome: Outcome; tick: number }) | null;
  death: { tick: number; cause: Cause } | null;
  born: number; initialAge: number; generation: number; parents: [number, number] | null;
  partners: number[]; pairedAt: number | null; lastBirth: number | null; home: number | null; plan: Plan | null;
}

export interface Shelter { tile: number; wood: number; builders: number[]; completed: number | null }
/** A settlement that chose a leader and a rule for how residents help each other. */
export interface Government { id: number; tile: number; leader: number; formed: number; law: Law; name: string }
/** A faith, either one the founders carried or one that someone made up. */
export interface Religion { id: number; name: string; kind: WorldFaith | 'invented'; founder: number; founded: number; tenet: Tenet }
export interface Totals { food: number; water: number }
/** A divine act is logged with its tick so replay reproduces the world exactly. */
export type DivineAct = { tick: number; power: Divine; tile: number }
  | { tick: number; power: 'god'; tile: number; command: GodCommand };
export interface Sign { tile: number; tick: number }
/** A stall at a shelter. It swaps one unit of its good for one unit of the other resource. */
export interface Business {
  id: number; owner: number; tile: number; good: Resource; stock: Totals;
  founded: number; closed: number | null; trades: number; lastTrade: number;
}
export interface Tallies { fights: number; thefts: number; trades: number }
export interface Ledger {
  initial: Totals; regrown: Totals; granted: Totals; hunted: Totals; consumed: Totals; lost: Totals;
  woodRegrown: number; woodLost: number;
  game: { initial: number; regrown: number; lost: number }; gameHunted: number;
}
export interface Grid {
  biome?: Uint8Array; deposit?: Uint8Array;
  terrain: Uint8Array; elevation: Uint8Array; foodCap: Uint8Array; waterCap: Uint8Array; food: Uint8Array; water: Uint8Array; wood: Uint8Array;
  soil: Uint8Array; paths: Uint8Array; claims: Uint8Array; game: Uint8Array;
}
export type EventFact =
  | { kind:'boarded' | 'departed' | 'landfall'; agent:number; tile:number; name:string; vessel:string; region:string }
  | { kind:'yard-started' | 'dock-built' | 'boat-launched'; agent:number; tile:number; name:string; vessel:string }
  | { kind:'boatbuilding' | 'timber-ready'; agent:number; tile:number; name:string }
  | { kind: 'project'; tile: number; agent: number; name: string; zone: number }
  | { kind: 'resource-discovered' | 'resource-depleted'; agent: number; tile: number; resource: Resource }
  | { kind: 'death'; agent: number; tile: number; cause: Cause }
  | { kind: 'shared'; agent: number; tile: number; recipient: number; resource: Resource }
  | { kind: 'village-growth'; tile: number; name: string; houses: number }
  | { kind: 'harvest'; tile:number; name:string; food:number }
  | { kind: 'shelter-built'; agent: number; tile: number; builders: number[] }
  | { kind: 'family-formed'; agent: number; tile: number; partner: number }
  | { kind: 'birth'; agent: number; tile: number; parents: [number, number]; generation: number }
  | { kind: 'fight'; agent: number; tile: number; target: number; winner: number; resource: Resource | null; motive: 'robbery' | 'revenge' }
  | { kind: 'theft'; agent: number; tile: number; business: number; owner: number; resource: Resource }
  | { kind: 'fell-ill'; agent: number; tile: number }
  | { kind: 'business-opened'; agent: number; tile: number; business: number; good: Resource }
  | { kind: 'business-closed'; agent: number; tile: number; business: number; good: Resource; why: 'no-customers' | 'owner-died' }
  | { kind: 'business-inherited'; agent: number; tile: number; business: number; good: Resource; from: number }
  | { kind: 'trade'; agent: number; tile: number; business: number; owner: number; resource: Resource }
  | { kind: 'tech-discovered'; agent: number; tile: number; tech: Tech }
  | { kind: 'religion-founded'; agent: number; tile: number; religion: number; name: string; from?: number | null }
  | { kind: 'converted'; agent: number; tile: number; religion: number; name: string }
  | { kind: 'miracle'; tile: number; message: string; agent?: number }
  | { kind: 'sign'; power: Divine; tile: number; food: number; water: number }
  | { kind: 'government-formed'; agent: number; tile: number; law: Law };
export type WorldEvent = EventFact & { tick: number; seq: number };
export interface Summary {
  tick: number; year: number; day: number; hour: number; living: number; deaths: number; deathsBy: Record<Cause, number>;
  females: number; males: number; sick: number; supplied: number; births: number; generation: number; shelters: number;
  businesses: number; businessesFounded: number; technologies: number; governments: number; religions: number; believers: number;
  season: Season; game: number; nextSign: number;
  fights: number; thefts: number; trades: number; populationLimit: number; atCapacity: boolean; onLand: Totals; carried: Totals; stored: Totals;
}
export interface State {
  boatbuildingAfter?:number;
  shipyardsAfter?:number;
  sailingAfter?:number;
  config: WorldConfig; tick: number; nextEvent: number; founderRandomState: number; grid: Grid; agents: Agent[];
  ledger: Ledger; shelters: Shelter[]; businesses: Business[]; tech: Tech[]; religions: Religion[]; governments: Government[]; tallies: Tallies;
  villages?: Village[]; god?: GodState; divine: DivineAct[]; signs: Sign[]; chronicle: WorldEvent[];
}

export function ageAt(agent: Pick<Agent, 'born' | 'initialAge'>, tick: number): number { return agent.initialAge + tick - agent.born; }
export function seasonAt(tick: number): Season {
  const day = Math.floor(tick / HOURS_PER_DAY) % DAYS_PER_YEAR;
  return SEASONS[Math.min(3, Math.floor(day / DAYS_PER_SEASON))];
}
export function gameCapacity(terrain: number): number {
  return terrain === LAND.forest ? GAME_LIMIT : terrain === LAND.plains ? 3 : terrain === LAND.coast ? 2 : terrain === LAND.highland ? 1 : 0;
}
export function woodCapacity(terrain: number): number { return terrain === LAND.forest ? 6 : terrain === LAND.plains ? 2 : 0; }
export const otherResource = (resource: Resource): Resource => resource === 'food' ? 'water' : 'food';
/** Monogamous at low openness, up to three partners at high openness. */
export function partnerCapacity(openness: number): number { return 1 + Math.floor(Math.max(0, Math.min(100, openness)) / 40); }
/** A settlement's name is drawn from a fixed list, seeded by its location and founding tick. */
export function settlementName(seed: number, tile: number, formed: number): string {
  const roll = mix32(seed ^ Math.imul(tile, 0x9e3779b1) ^ Math.imul(formed, 0x85ebca77));
  return SETTLEMENT_NAMES[roll % SETTLEMENT_NAMES.length];
}
