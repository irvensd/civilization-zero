import test from 'node:test';
import assert from 'node:assert/strict';
import { environment, sky } from '../apps/diagnostics/landscape.ts';
import { atmosphere, showers } from '../apps/diagnostics/atmosphere.ts';

const day={season:'spring',hour:6,tick:78};
test('daylight follows the island clock and daylight lasts longer in summer',()=>{
  const view=(hour,season='spring')=>environment(42,{season,hour,tick:72+hour});
  assert.equal(view(6).phase,'Dawn');
  assert.equal(view(18).phase,'Dusk');
  assert.equal(view(0).darkness,1);
  assert.equal(view(12).darkness,0);
  assert.ok(view(6,'summer').darkness<view(6,'winter').darkness);
  for(let hour=0;hour<24;hour++) {
    const env=view(hour);
    assert.ok(env.darkness>=0 && env.darkness<=1);
    assert.equal(env.weather,sky(42,{tick:72+hour,season:'spring'}));
    assert.equal(env.wind,view(hour<12?0:12).wind);
  }
});

test('visual overrides are reversible and independent from simulation time',()=>{
  const original=Object.freeze({...day});
  const actual=environment(42,original);
  const override=environment(42,original,{weather:'Snow',season:'winter',hour:23});
  assert.equal(override.weather,'Snow');
  assert.equal(override.phase,'Night');
  assert.equal(override.season,'winter');
  assert.deepEqual(original,day);
  assert.deepEqual(environment(42,original),actual);
});

test('local rain follows the intervention on the live and historical timelines',()=>{
  const divine=[{power:'rain',tick:76,tile:8},{power:'rain',tick:79,tile:20},{power:'omen',tick:78,tile:4}];
  const tiles=tick=>showers({summary:{tick},divine}).map(a=>a.tile);
  assert.deepEqual(tiles(75),[]);
  assert.deepEqual(tiles(76),[8]);
  assert.deepEqual(tiles(78),[8]);
  assert.deepEqual(tiles(79),[20]);
  assert.deepEqual(tiles(82),[]);
});

test('particles draw repeatable frames, animate with time, and stay finite at small sizes',()=>{
  function frame(weather,season,t) {
    const commands=[];
    const c=new Proxy({canvas:{width:360,height:480},createRadialGradient:()=>({addColorStop(){}})},{
      get:(obj,key)=>obj[key]??((...values)=>{assert(values.every(Number.isFinite));commands.push([key,...values]);})
    });
    atmosphere(c,t,environment(42,day,{season,weather,hour:22}),2,128,[[22,43,255]],[[150,50]],true);
    return commands;
  }
  for(const [weather,season] of [['Snow','winter'],['Clouds','autumn'],['Rain','spring'],['Clear','summer']]) {
    const first=frame(weather,season,0);
    assert.deepEqual(first,frame(weather,season,0));
    assert.notDeepEqual(first,frame(weather,season,1));
  }
});
