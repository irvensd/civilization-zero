import test from 'node:test';
import assert from 'node:assert/strict';
import { Simulation } from '../packages/sim-core/simulation.ts';
import { MASSIVE, MASSIVE_V18 } from '../packages/sim-core/model.ts';
import { anchor, continents, islands, geography } from '../packages/sim-core/geography.ts';
import { plotCourse, voyages, sailStep, SAIL_SPEED } from '../packages/sim-core/voyages.ts';
import { tileDistance } from '../packages/sim-core/spatial.ts';
import { decodeSave, encodeSave, stateDigest } from '../packages/sim-format/checkpoint.ts';

test('a sea route stays on cardinal water edges, cannot wrap or cross a peninsula',()=>{
  const size=14, terrain=new Uint8Array(size*size);
  const shore=29, berth=30, target=40;
  terrain[shore]=terrain[target]=1;
  for(let y=0;y<10;y++) terrain[y*size+5]=1;
  const route=plotCourse(terrain,size,shore,berth,target);
  assert.equal(route.destination,target);
  let tile=berth;
  for(const dir of route.course) {
    const next=sailStep(tile,dir,size);
    assert.equal(tileDistance(tile,next,size),1);
    assert.equal(terrain[next],0);
    tile=next;
  }
  assert.equal(tileDistance(tile,target,size),1);
  assert.ok(route.course.length>20);
  const blocked=terrain.slice();
  for(let y=10;y<size;y++) blocked[y*size+5]=1;
  assert.equal(plotCourse(blocked,size,shore,berth,target),undefined);
  assert.equal(plotCourse(terrain,size,shore,berth,shore),undefined);
});

test('boarding requires a launched boat, a reachable adult and an open seat',()=>{
  const size=32,terrain=new Uint8Array(size*size);
  const shore=330;
  terrain[shore]=terrain[shore-1]=terrain[shore+9]=1;
  const yard={shore,berth:shore+1};
  const state={config:{size},sailingAfter:0,grid:{terrain},villages:[{name:'Home',boat:{yard}}]};
  const a=Simulation.create().inspect(1);
  a.tile=shore-1;
  state.agents=[a];
  const step=t=>voyages(state,state.agents,t,()=>{});
  step(23);
  assert.equal(a.tile,shore-1);
  yard.vessel={name:'Swan',capacity:1,launched:12};
  step(24);
  assert.equal(a.tile,shore);
  assert.equal(yard.voyage.crew.length,0);
  step(25);
  assert.equal(a.tile,yard.berth);
  assert.deepEqual(yard.voyage.crew,[1]);
  step(26);
  assert.equal(yard.voyage.phase,'sailing');
});

test('a v18 ship takes its original named passengers across the ocean, including after reload',async()=>{
  const start=Simulation.create({size:MASSIVE}).snapshot();
  delete start.sailingAfter;
  const old=Simulation.restore(start);
  while(old.tick<215) old.step();
  const legacy=await encodeSave(old.snapshot());
  assert.deepEqual(JSON.parse(legacy).versions,MASSIVE_V18);
  const state=await decodeSave(legacy);
  assert.equal(state.sailingAfter,215);
  const port=state.villages.find(v=>v.boat?.yard?.vessel);
  const {shore,berth}=port.boat.yard;
  const {ids}=geography(state.grid.terrain);
  let game=Simulation.restore(state);
  const read=()=>game.displayFrame().state.villages.find(v=>v.center===port.center).boat.yard.voyage;
  game.frame();
  const boarded=[],landed=[];
  let previous=berth, saved=false;
  for(let i=0;i<190;i++) {
    const events=game.step();
    const trip=read();
    if(!trip) continue;
    assert.equal(ids[trip.tile],0);
    assert.ok(tileDistance(previous,trip.tile,MASSIVE)<=SAIL_SPEED);
    previous=trip.tile;
    for(const id of trip.crew) {
      assert.equal(game.inspect(id).tile,trip.tile);
      assert.equal(game.inspect(id).decision.reason,'sailing');
    }
    const local=events.filter(e=>e.vessel===port.boat.yard.vessel.name);
    assert.ok(local.filter(e=>e.kind==='boarded'||e.kind==='landfall').length<=1);
    for(const event of local) {
      if(event.kind==='boarded') {
        assert.equal(event.tile,berth);
        boarded.push(event.agent);
      }
      if(event.kind==='landfall') {
        assert.equal(game.inspect(event.agent).tile,trip.destination);
        assert.equal(tileDistance(trip.destination,trip.tile,MASSIVE),1);
        landed.push(event.agent);
      }
    }
    if(trip.step>50 && !saved) {
      saved=true;
      const text=await encodeSave(game.snapshot());
      const corrupt=JSON.parse(text);
      corrupt.payload.villages.find(v=>v.center===port.center).boat.yard.voyage.crew.pop();
      await assert.rejects(decodeSave(JSON.stringify(corrupt)),/without a boat/);
      game=Simulation.restore(await decodeSave(text));
      game.frame();
      assert.throws(()=>game.intervene({type:'teleport',id:trip.crew[0],tile:shore}),/lands/);
      assert.throws(()=>game.intervene({type:'paint',tiles:[trip.tile],brush:'forest',radius:0}),/protected/);
    }
    if(trip.phase==='arrived') break;
  }
  const done=read();
  assert.ok(saved && boarded.length>=2 && boarded.length<=4);
  assert.deepEqual(landed,boarded);
  assert.equal(done.phase,'arrived');
  assert.notEqual(ids[shore],ids[done.destination]);
  assert.ok(continents.some(c=>ids[anchor(c)]===ids[done.destination]));
  const arrived=game.snapshot();
  assert.equal(await stateDigest(Simulation.replay(arrived).snapshot()),await stateDigest(arrived));

  // A second expedition must depart from the new shore, not the original village.
  game.intervene({type:'voyage',tile:port.center,destination:anchor(islands[3])},true);
  const next=read();
  assert.equal(next.start,done.tile);
  assert.equal(next.origin,done.destination);
  assert.equal(next.region,islands[3].name);
  game.undo();
  assert.deepEqual(read(),done);
  for(let hour=0;hour<48;hour++) game.step();
  const colony=game.snapshot();
  assert.ok(colony.shelters.some(s=>s.tile===done.destination && s.completed && s.builders.length>=2));
  assert.ok(colony.villages.some(v=>v.houses.includes(done.destination)));
});

test('a possessed explorer can board a commissioned voyage but cannot walk off mid-ocean',()=>{
  const state=Simulation.create().snapshot(), {size}=state.config;
  const a=state.agents[0], shore=a.tile, berth=shore+1, target=shore+8;
  state.grid.terrain.fill(0);
  state.grid.terrain[shore]=state.grid.terrain[target]=2;
  state.agents=[a];
  state.tick=100;
  state.sailingAfter=0;
  state.villages=[{center:shore,name:'Port',houses:[],roads:[],farms:[],boat:{yard:{shore,berth,
    vessel:{launched:75,name:'Pearl',owner:shore,builder:1,capacity:4}}}}];
  const game=Simulation.restore(state);
  game.intervene({type:'voyage',tile:shore,destination:target});
  game.intervene({type:'person',id:1,action:'possess'});
  const order=action=>game.intervene({type:'order',id:1,action});
  assert.ok(order('board').some(e=>e.kind==='boarded'));
  assert.equal(game.inspect(1).tile,berth);
  assert.throws(()=>order('west'),/Aboard/);
  assert.throws(()=>game.intervene({type:'teleport',id:1,tile:target}),/lands/);
  for(let i=0;i<4;i++) game.step();
  assert.equal(game.inspect(1).tile,target);
  assert.equal(game.snapshot().god.controlled,1);
});
