import test from 'node:test';
import assert from 'node:assert/strict';
import { growVillages } from '../packages/sim-core/villages.ts';
import { sky } from '../apps/diagnostics/landscape.ts';
import { MASSIVE, LAND, MASSIVE_V15 } from '../packages/sim-core/model.ts';
import { ZONE, ecosystems, recovery, PROJECT_COST, dormant, nativeZone, zones } from '../packages/sim-core/ecosystems.ts';
import { collectMaterial, hasProject } from '../packages/sim-core/projects.ts';
import { Simulation } from '../packages/sim-core/simulation.ts';
import { generate } from '../packages/sim-core/worldgen.ts';
import { resolveConfig } from '../packages/sim-core/config.ts';
import { regions, anchor } from '../packages/sim-core/geography.ts';
import { decodeSave, encodeSave, stateDigest } from '../packages/sim-format/checkpoint.ts';

const start = Simulation.create({ size:MASSIVE }).snapshot();

test('all land has a native climate with distinct forests, springs, food and deposits', () => {
  const { biome, deposit, terrain, water, food } = start.grid;
  const samples = zones.map(() => ({ n:0, woods:0, water:0, food:0, ore:0 }));
  for (const region of regions) assert.equal(biome[anchor(region)], nativeZone(region.name));
  for (let t=0; t<terrain.length; t++) {
    if (!terrain[t]) {
      if (biome[t] || deposit[t]) assert.fail('ocean resources');
      continue;
    }
    const s=samples[biome[t]-1];
    s.n++; s.woods+=Number(terrain[t]===LAND.forest);
    s.ore+=deposit[t]; s.water+=water[t]; s.food+=food[t];
  }
  const [woods,taiga,jungle,desert,ash] = samples;
  for (const s of samples) assert.ok(s.n && s.ore && s.water && s.food);
  assert.equal(new Set(zones.map(z=>ecosystems[z].material)).size,5);
  assert.ok(jungle.woods/jungle.n > woods.woods/woods.n && woods.woods/woods.n > taiga.woods/taiga.n);
  assert.ok(jungle.water/jungle.n > 2*desert.water/desert.n);
  assert.ok(jungle.food/jungle.n > ash.food/ash.n);
  assert.equal(dormant(start.grid,anchor(regions[1]),'winter'),true);
  assert.equal(dormant(start.grid,anchor(regions[2]),'winter'),false);
  assert.ok(recovery(ZONE.woodland,'autumn',false)<recovery(ZONE.woodland,'spring',false));
});

test('villagers reach a real deposit, spend five units and unlock each inhabited project', () => {
  const game = Simulation.restore(start);
  const finished = new Set();
  for (let hour=1; hour<=120; hour++) {
    for (const event of game.step()) {
      if (event.kind !== 'project') continue;
      const a = game.inspect(event.agent);
      assert.equal(a.decision.kind,'extract');
      assert.equal(a.decision.tile,a.tile);
      assert.equal(start.grid.biome[a.tile],event.zone);
      assert.ok(start.grid.deposit[a.tile]>0);
      finished.add(event.zone);
    }
  }
  assert.deepEqual([...finished].sort(),[1,2,3,4]);
  const {grid,villages} = game.snapshot();
  let spent = 0;
  for (let t=0;t<grid.terrain.length;t++) spent+=start.grid.deposit[t]-grid.deposit[t];
  assert.equal(spent,villages.reduce((sum,v)=>sum+(v.materials??0),0));
});

test('a new channel isolates a resource and its benefit, undo restores access', () => {
  const game = Simulation.restore(start);
  const t = 100*MASSIVE+1000;
  game.intervene({type:'paint',tiles:[t,t+1,t+2],brush:'plains',radius:0});
  game.intervene({type:'paint',tiles:[t+1],brush:'ocean',radius:0},true);
  const cut = game.snapshot();
  assert.equal(cut.grid.biome[t+1],0);
  assert.equal(cut.grid.deposit[t+1],0);
  game.undo();
  const linked = game.snapshot();
  for (const state of [cut,linked]) {
    state.villages=[{center:t,materials:PROJECT_COST-1}];
    state.grid.deposit[t+2]=1;
    state.grid.biome[t]=state.grid.biome[t+2]=ZONE.volcanic;
    const worker={...state.agents[0],tile:t+2};
    assert.equal(collectMaterial(state,worker,1,()=>{}),state===linked);
    assert.equal(state.grid.deposit[t+2],state===linked?0:1);
    state.villages[0].materials=PROJECT_COST;
    assert.equal(hasProject(state,t+2,ZONE.volcanic),state===linked);
    assert.equal(collectMaterial(state,worker,1,()=>{}),false);
  }
});

test('original Massive saves retain generator 10 and replay without retroactive ecosystems', async () => {
  const old = generate(resolveConfig({size:MASSIVE}),false);
  const text = await encodeSave(old);
  assert.deepEqual(JSON.parse(text).versions,MASSIVE_V15);
  const decoded = await decodeSave(text);
  assert.equal(decoded.grid.biome,undefined);
  assert.equal(await stateDigest(Simulation.replay(decoded).snapshot()),await stateDigest(old));
});

test('local forecasts follow the biome through winter and stay fixed for half a day', () => {
  const forecast = zone=>Array.from({length:120},(_,i)=>sky(42,{tick:i*12,season:'winter'},zone));
  assert.ok(forecast(ZONE.taiga).includes('Snow'));
  for(const id of [ZONE.rainforest,ZONE.volcanic,ZONE.desert]) assert.ok(!forecast(id).includes('Snow'));
  const rain=zone=>forecast(zone).filter(w=>w==='Rain').length;
  assert.ok(rain(ZONE.rainforest)>rain(ZONE.desert));
  for(const id of zones) assert.equal(sky(42,{tick:12,season:'spring'},id),sky(42,{tick:23,season:'spring'},id));
});

// A controlled household fixture isolates the effects of each completed project.
function household(zone) {
  const state=Simulation.create().snapshot(), a=state.agents[0];
  const tile=a.tile;
  state.agents=[a];
  state.grid.biome=state.grid.terrain.map(t=>t ? zone : 0);
  state.grid.deposit=new Uint8Array(state.grid.terrain.length);
  state.grid.terrain[tile]=LAND.plains;
  state.grid.foodCap[tile]=state.grid.food[tile]=10;
  state.shelters=[{tile,completed:1,wood:4,builders:[1]}];
  state.villages=[{name:'Hill',founded:1,houses:[tile],farms:[],roads:[],center:tile,materials:5,harvested:0,lastHarvest:null}];
  return state;
}

test('a possessed adult extracts a real unit and obsidian tools improve manual foraging', () => {
  const state=household(ZONE.volcanic), tile=state.agents[0].tile;
  state.grid.deposit[tile]=1;
  state.villages[0].materials=4;
  state.agents[0].food=0;
  const game=Simulation.restore(state);
  game.intervene({type:'person',action:'possess',id:1});
  const events=game.intervene({type:'order',action:'extract',id:1});
  assert.ok(events.some(e=>e.kind==='project'));
  assert.equal(game.snapshot().grid.deposit[tile],0);
  game.intervene({type:'order',action:'forage',id:1});
  assert.equal(game.inspect(1).food,2);
  assert.equal(game.snapshot().grid.food[tile],8);
});

test('salt improves a meal and herbs reduce sick time only near the appropriate project', () => {
  function effects(zone) {
    const state=household(zone);
    Object.assign(state.agents[0],{hunger:500,sick:15,severity:2});
    const game=Simulation.restore(state);
    game.intervene({type:'person',action:'possess',id:1});
    game.intervene({type:'order',action:'eat',id:1});
    return game.inspect(1);
  }
  const preserved=effects(ZONE.desert), herbs=effects(ZONE.rainforest);
  assert.equal(herbs.hunger-preserved.hunger,40);
  assert.equal(preserved.sick,14);
  assert.equal(herbs.sick,13);
});

test('clay speeds dry fields, iron increases harvests and tropical fields bear fruit in winter', () => {
  function farm(zone,growth,tick) {
    const state=household(zone), v=state.villages[0], tile=v.center;
    const plot={tile,growth,harvests:0,planted:2};
    v.farms=[plot];
    state.grid.food[tile]=state.grid.water[tile]=0;
    growVillages(state,state.agents,tick,()=>{},new Set());
    return [plot.growth,v.harvested];
  }
  assert.deepEqual(farm(ZONE.woodland,0,30),[1,0]);
  assert.deepEqual(farm(ZONE.taiga,0,30),[0,0]);
  assert.deepEqual(farm(ZONE.taiga,3,30),[0,6]);
  assert.deepEqual(farm(ZONE.taiga,3,24*300),[3,0]);
  assert.deepEqual(farm(ZONE.rainforest,3,24*300),[0,4]);
});
