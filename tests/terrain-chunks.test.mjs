import test from 'node:test';
import assert from 'node:assert/strict';
import { TerrainChunks } from '../apps/diagnostics/terrain-chunks.ts';

function fixture(t,budget) {
  const size=64, field=()=>new Uint8Array(size*size);
  const terrain=field().fill(2), built=new Set();
  const world={size,seed:5,food:{stock:field()},water:{stock:field(),capacity:field()},wood:field(),deposit:field()};
  const env={season:'spring',hour:12,warmth:0};
  const cache=new TerrainChunks(budget);
  let stamps=0,paints=0,allocations=0;
  const noop=()=>{};
  const brush=new Proxy({clearRect(){paints++;}},{get:(obj,key)=>obj[key]??noop});
  const original=globalThis.document;
  globalThis.document={createElement(){allocations++;return {getContext:()=>brush};}};
  t.after(()=>{if(original) globalThis.document=original;else delete globalThis.document;});
  const ctx={canvas:{width:80,height:80},drawImage(){stamps++;}};
  function draw(left=2,unit=20,resolution=20,land=terrain) {
    paints=stamps=0;
    cache.draw(ctx,world,land,built,env,left,2,unit,resolution);
    return {paints,stamps,allocations};
  }
  return {world,env,built,draw,terrain};
}

test('visible terrain blocks are reused across fractional pans, zoom and offscreen changes',t=>{
  const {world,draw}=fixture(t);
  assert.deepEqual(draw(),{stamps:1,paints:1,allocations:1});
  assert.equal(draw(2.25,21).paints,0);
  assert.equal(draw(5).paints,1);
  assert.equal(draw(5).stamps,2);
  world.wood[12]=3;
  assert.equal(draw().paints,0);
  assert.equal(draw(5).paints,1);
  assert.equal(draw(5,40,40).paints,2);
  assert.equal(draw(5).paints,0);
});

test('refresh after edits, depleted stocks, construction, seasons, shadow changes and replacement',t=>{
  const {world,env,built,draw,terrain}=fixture(t);
  draw();
  for(const edit of [
    ()=>terrain[3]=3,()=>world.water.stock[4]=8,()=>world.food.stock[2]=4,
    ()=>world.deposit[4]=5,()=>world.deposit[4]=0,()=>built.add(4),()=>built.clear(),
    ()=>env.season='winter',()=>env.warmth=.5,()=>env.hour=6
  ]) {
    edit();
    assert.equal(draw().paints,1);
    assert.equal(draw().paints,0);
  }
  assert.equal(draw(2,20,20,terrain.slice()).paints,1);
});

test('a bounded cache recycles canvases when panning across the world',t=>{
  const {draw}=fixture(t,220*220);
  for(const left of [2,10,18,26,34,42,50,2]) {
    const result=draw(left);
    assert.equal(result.paints,1);
    assert.ok(result.allocations<=4);
  }
});
