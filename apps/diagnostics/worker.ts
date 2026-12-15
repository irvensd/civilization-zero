import { Simulation, summarize, totalStock } from '../../packages/sim-core/simulation.ts';
import { decodeSave, encodeSave, stateDigest } from '../../packages/sim-format/checkpoint.ts';
import { HOURS_PER_YEAR, MASSIVE } from '../../packages/sim-core/model.ts';
import type { State as WorldState, WorldEvent } from '../../packages/sim-core/model.ts';
import type { Request, Reply } from './protocol.ts';

let sim: Simulation | null = null;
let latest: WorldEvent[] = [], milestones: WorldEvent[] = [];
const isMilestone = (event: WorldEvent) => event.kind !== 'resource-discovered' && event.kind !== 'resource-depleted';
let busy = false;
const send = (message: Reply) => {
  if(message.type!=='snapshot' || message.size!==MASSIVE) return postMessage(message);
  // These are detached snapshot copies. The simulation retains its own grid.
  const fields=[message.food.stock,message.food.capacity,message.water.stock,message.water.capacity,
    message.wood,message.claims];
  if (message.biome) fields.push(message.biome);
  if (message.deposit) fields.push(message.deposit);
  if (message.wildlife) fields.push(message.wildlife);
  if(message.terrain && message.elevation) fields.push(message.terrain,message.elevation);
  postMessage(message,{transfer:fields.map(a=>a.buffer as ArrayBuffer)});
};

function collect(events: WorldEvent[]) {
  if (!events.length) return;
  latest.push(...events);
  if (latest.length > 30) latest.splice(0, latest.length - 30);
  milestones.push(...events.filter(isMilestone));
  if (milestones.length <= 120) return;
  // Preserve the first occurrence of each kind as well as the newest ones.
  for (let j = 0; j < milestones.length && milestones.length > 120; j++) {
    if (milestones.findIndex(event => event.kind === milestones[j].kind) < j) milestones.splice(j--, 1);
  }
}

async function advance(world: Simulation, ticks: number, record: boolean) {
  for (let i = 0; i < ticks; i++) {
    const events = world.step();
    if (record) collect(events);
    if (i % 16 === 15) await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
}

const sparse = (values: Uint8Array, min: number) => {
  const list: [number, number][] = [];
  for (let tile = 0; tile < values.length; tile++) if (values[tile] >= min) list.push([tile, values[tile]]);
  return list;
};

async function publish(world: Simulation, fresh = false, view: { state: WorldState; tick: number } | null = null, terrainChanged = false, feedback?: string) {
  const state = view?.state ?? world.snapshot();
  const summary = summarize(state);
  send({ type: 'snapshot', summary, digest: state.config.size===MASSIVE && !fresh ? '' : await stateDigest(state), seed: state.config.seed,
    size: state.config.size, people: state.agents.map(({ memory, goal, discoveries, ...person }) => person), latest, milestones,
    food: { totalCapacity:totalStock(state.grid.foodCap), stock: state.grid.food, capacity: state.grid.foodCap }, water: { totalCapacity:totalStock(state.grid.waterCap), stock: state.grid.water, capacity: state.grid.waterCap },
    biome:state.grid.biome, deposit:state.grid.deposit,
    villages:state.villages??[], wood: state.grid.wood, claims: state.grid.claims, shelters: state.shelters, businesses: state.businesses, governments: state.governments, religions: state.religions, signs: state.signs,
    chronicle: state.chronicle.slice(-400), paths: sparse(state.grid.paths, 1), soil: sparse(state.grid.soil, 2), game: state.grid.biome ? [] : sparse(state.grid.game,3),
    // Transfer the layer directly. Each camera only needs a few hundred visible cells.
    wildlife: state.grid.biome ? state.grid.game : undefined,
    fresh, god: state.god, canUndo: world.canUndo, feedback,
    divine: state.divine.slice(-8).flatMap((act): WorldState['divine'] => {
      if (act.power !== 'god') return [act];
      return act.command.type === 'sign' ? [{ tick: act.tick, tile: act.tile, power: act.command.power }] : [];
    }),
    history: world.history(), viewing: view ? view.tick : null, liveTick: world.tick,
    ...(fresh || terrainChanged || view ? { terrain: state.grid.terrain, elevation: state.grid.elevation } : {}) });
}

self.onmessage = async (message: MessageEvent<Request>) => {
  if (busy) return;
  busy = true;
  const request = message.data;
  try {
    if (!request || typeof request !== 'object') throw new Error('Invalid request');
    if (request.command === 'new') {
      const world = Simulation.create({size:MASSIVE,seed:42,populationLimit:512});
      latest = [];
      milestones = [];
      await publish(world,true);
      sim = world;
    } else if (request.command === 'advance' && sim) {
      if (!Number.isInteger(request.ticks) || request.ticks < 1 || request.ticks > HOURS_PER_YEAR) throw new Error('Invalid time jump');
      await advance(sim, request.ticks, true);
      await publish(sim);
    } else if (request.command === 'divine' && sim) {
      if (!['rain', 'bounty', 'blight', 'omen'].includes(request.power)) throw new Error('Unknown sign');
      if (!Number.isInteger(request.tile) || request.tile < 0) throw new Error('Invalid sign location');
      collect(sim.act(request.power, request.tile));
      await publish(sim);
    } else if (request.command === 'god' && sim) {
      const action = request.action;
      const events = sim.intervene(action, true);
      collect(events);
      const last = events.at(-1);
      let feedback = last?.kind === 'miracle' ? last.message : undefined;
      if (action.type === 'smite') feedback = sim.inspect(action.id)!.name + ' has died · Undo or revive to restore life';
      if (action.type === 'order') {
        const a = sim.inspect(action.id)!;
        if (a.death) feedback = a.name + ' died. Choose Revive to bring them back.';
        else if (action.action === 'extract' && a.decision?.outcome === 'applied') feedback='Local material gathered for the settlement';
        else if (a.decision?.outcome === 'unavailable') {
          feedback = action.action === 'extract' ? 'An adult needs a deposit within six land steps of an unfinished village project.'
            : action.action === 'build' ? 'Carry wood to an unfinished site. A second builder must help finish it.'
            : action.action === 'chop' ? 'Find a tree and leave room for wood.'
            : action.action === 'eat' || action.action === 'drink' ? 'Pack empty. Use Supply first.'
            : 'No stock here or your pack is full.';
        }
      }
      await publish(sim, false, null, action.type === 'paint' && !['spring','orchard','herd'].includes(action.brush), feedback);
    } else if (request.command === 'undo' && sim) {
      sim.undo();
      const log = sim.snapshot().chronicle;
      latest = log.slice(-30);
      milestones = log.filter(isMilestone).slice(-120);
      await publish(sim, false, null, true, 'Last intervention undone');
    } else if (request.command === 'verify' && sim) {
      const saved = sim.snapshot();
      if (saved.tick > 25_000) throw new Error('Preview replay is limited to 25,000 ticks; use the CLI for longer runs.');
      const replay = Simulation.replay(saved);
      const digest=await stateDigest(saved);
      send({ type: 'verified', matches: await stateDigest(replay.snapshot())===digest, digest });
    } else if (request.command === 'save' && sim) {
      const state = sim.snapshot();
      send({ type: 'saved', text: await encodeSave(state), tick: state.tick, seed: state.config.seed,
        size: state.config.size, people: state.agents.length });
    } else if (request.command === 'load') {
      const state = await decodeSave(request.text);
      const world = Simulation.restore(state);
      latest = [];
      milestones = [];
      await publish(world, true);
      sim = world;
    } else if (request.command === 'rewind' && sim) {
      if (!Number.isInteger(request.tick) || request.tick < 0) throw new Error('Invalid time.');
      // Looking back never changes the live world: build a read-only view from the nearest kept snapshot.
      if (request.tick === sim.tick) { await publish(sim, false, null, true); return; }
      const state = sim.viewAt(request.tick);
      if (!state) throw new Error('No saved history reaches that far back.');
      await publish(sim, false, { state, tick: request.tick });
    } else throw new Error('Generate a world first.');
  } catch (error) {
    let restart = !sim;
    if (sim) try { void sim.tick; } catch { restart = true; sim = null; }
    send({ type: 'error', message: error instanceof Error ? error.message : 'Simulation failed.', restart });
  } finally { busy = false; }
};
