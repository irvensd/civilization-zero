import type { Grid } from '../../packages/sim-core/model.ts';
import type { Patch } from '../../packages/sim-core/changes.ts';
import type { Village } from '../../packages/sim-core/villages.ts';
import type { GodCommand, GodState } from '../../packages/sim-core/authority.ts';
import type { Agent, Business, DivineAct, Divine, Government, Religion, Shelter, Sign, Summary, WorldEvent } from '../../packages/sim-core/model.ts';
export type Request =
  | { command: 'new' }
  | { command: 'advance'; ticks: number }
  | { command: 'divine'; power: Divine; tile: number }
  | { command: 'god'; action: GodCommand }
  | { command: 'undo' }
  | { command: 'verify' }
  | { command: 'save' }
  | { command: 'load'; text: string }
  | { command: 'rewind'; tick: number };

export type PersonView = Omit<Agent, 'memory' | 'goal' | 'discoveries'>;
export type Field = { totalCapacity:number; stock: Uint8Array; capacity: Uint8Array };
export type Snapshot = { type: 'snapshot'; seed: number; size: number; summary: Summary; digest: string;
  depositChanges:[number,number][];
  fresh: boolean; god?: GodState; canUndo: boolean; feedback?: string;
  villages: Village[]; wood: Uint8Array; biome?: Uint8Array; deposit?: Uint8Array; wildlife?: Uint8Array; terrain?: Uint8Array; elevation?: Uint8Array; claims: Uint8Array; food: Field; water: Field; people: PersonView[]; shelters: Shelter[]; businesses: Business[]; governments: Government[]; religions: Religion[]; signs: Sign[];
  chronicle: WorldEvent[];
  paths: [number, number][]; soil: [number, number][]; game: [number, number][]; divine: DivineAct[];
  latest: WorldEvent[]; milestones: WorldEvent[]; history: number[]; viewing: number | null; liveTick: number };
export type Frame = Omit<Snapshot,'depositChanges'|'terrain'|'elevation'|'food'|'water'|'wood'|'claims'|'biome'|'deposit'|'wildlife'|'paths'|'soil'|'game'> & {
  foodCapacity:number; waterCapacity:number;
  map:{grid:Grid;patch?:never}|{patch:Patch;grid?:never};
};
export type Reply = Frame | { type: 'error'; message: string; restart: boolean }
  | { type: 'verified'; matches: boolean; digest:string }
  | { type: 'saved'; text: string; tick: number; seed: number; size: number; people: number };
