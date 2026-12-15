import test from 'node:test';
import assert from 'node:assert/strict';
import { Moments } from '../apps/diagnostics/moments.ts';

const event={seq:1,kind:'sign',power:'rain',tile:4,tick:10};
const frame=(latest=[],tick=10)=>({latest,summary:{tick},viewing:null});

test('effects are brief, attached to the event tile and never replay on redraw or undo',()=>{
  const m=new Moments();
  m.sync(frame(),0,true);
  m.sync(frame([event]),10,true);
  assert(m.active);
  const c=new Proxy({canvas:{width:800,height:500}},{get:(obj,key)=>obj[key]??(()=>{})});
  let tile;
  m.draw(c,300,t=>{tile=t;return [100,200]},70,1);
  assert.equal(tile,4);
  m.sync(frame([event]),1000,true);
  m.draw(c,1300,()=>[100,200],70,1);
  assert(!m.active);
  m.sync(frame([event,{...event,seq:2}]),1400,true);
  assert(m.active);
  m.sync(frame([event]),1500,true);
  assert(!m.active);
});

test('suppress effects during history, skips, load and reduced motion',()=>{
  for(const snapshot of [{...frame([event]),fresh:true},{...frame([event]),viewing:10},frame([event],22)]) {
    const m=new Moments();
    m.sync(frame(),0,true);
    m.sync(snapshot,10,true);
    assert(!m.active);
  }
  for(const kind of ['shelter-built','harvest']) {
    const m=new Moments();
    m.sync(frame(),0,true);
    const state=frame([{...event,kind,food:4}]);
    m.sync(state,10,true);
    assert(m.active);
    m.sync(state,20,false);
    assert(!m.active);
  }
});
