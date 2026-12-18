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
  if(message.type!=='snapshot') return postMessage(message);
  const fields=Object.values(message.map.grid ?? message.map.patch);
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

async function publish(world: Simulation, fresh = false, view: { state: WorldState; tick: number } | null = null, reset = false, feedback?: string) {
  const history=view?.state;
  const full=history ? {
    state:history, summary:summarize(history), map:{grid:history.grid},
    totals:{foodCap:totalStock(history.grid.foodCap),waterCap:totalStock(history.grid.waterCap)}
  } : fresh || reset ? world.frame(true) : null;
  const digest = full?.map.grid && (fresh || full.state.config.size!==MASSIVE)
    ? await stateDigest({...full.state,grid:full.map.grid}) : '';
  const {state,summary,map,totals}=full ?? world.displayFrame();
  const people=full ? full.state.agents.map(({memory,goal,discoveries,...person})=>person) : state.agents;
  send({ type:'snapshot', summary, digest, seed:state.config.seed,
    size: state.config.size, people, latest, milestones,
    map, foodCapacity:totals.foodCap, waterCapacity:totals.waterCap,
    villages:state.villages??[], shelters: state.shelters, businesses: state.businesses, governments: state.governments, religions: state.religions, signs: state.signs,
    chronicle: state.chronicle.slice(-400),
    fresh, god: state.god, canUndo: world.canUndo, feedback,
    divine: state.divine.slice(-8).flatMap((act): WorldState['divine'] => {
      if (act.power !== 'god') return [act];
      return act.command.type === 'sign' ? [{ tick: act.tick, tile: act.tile, power: act.command.power }] : [];
    }),
    history: world.history(), viewing: view ? view.tick : null, liveTick: world.tick });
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
        else if(action.action==='board') feedback=a.decision?.reason==='sailing'?'Aboard. Press Play to sail.':'No seat available.';
        else if(action.action==='shipyard') feedback=a.decision?.outcome==='applied'?
          (events.some(e=>e.kind==='boat-launched' && e.agent===a.id)?'Boat launched and moored.':'Shipyard work completed. Next shift in three hours.'):
          'Bring a healthy adult to a connected dock during daylight, three hours after the last shift.';
        else if(action.action==='deliver') feedback=a.decision?.outcome==='applied'?'Timber delivered to the founding house.':'Bring wood to a coastal founding house that has learned boatbuilding.';
        else if (action.action === 'extract' && a.decision?.outcome === 'applied') feedback='Local material gathered for the settlement';
        else if (a.decision?.outcome === 'unavailable') {
          feedback = action.action === 'extract' ? 'An adult needs a deposit within six land steps of an unfinished village project.'
            : action.action === 'build' ? 'Carry wood to an unfinished site. A second builder must help finish it.'
            : action.action === 'chop' ? 'Find a tree and leave room for wood.'
            : action.action === 'eat' || action.action === 'drink' ? 'Pack empty. Use Supply first.'
            : 'No stock here or your pack is full.';
        }
      }
      await publish(sim, false, null, false, feedback);
    } else if (request.command === 'undo' && sim) {
      sim.undo();
      const log = sim.recentEvents();
      latest = log.slice(-30);
      milestones = log.filter(isMilestone).slice(-120);
      await publish(sim, false, null, false, 'Last intervention undone');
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
