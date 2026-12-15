import test from 'node:test';
import assert from 'node:assert/strict';
import { Surfaces } from '../apps/diagnostics/surfaces.ts';
import { MASSIVE } from '../packages/sim-core/model.ts';

test('the map is usable before painting, and only the newest terrain job can replace it',t=>{
  const original={document:globalThis.document,OffscreenCanvas:globalThis.OffscreenCanvas};
  t.after(()=>Object.assign(globalThis,original));
  const jobs=[];
  let previews=0,refreshes=0,closed=0;
  globalThis.OffscreenCanvas=class {};
  globalThis.document={createElement:()=>({getContext:()=>({
    createImageData:()=>({data:new Uint8ClampedArray(16)}),
    putImageData:()=>previews++
  })})};
  const surfaces=new Surfaces();
  surfaces.createWorker=()=>{
    const job={terminate(){this.stopped=true;},postMessage(input){this.input=input;}};
    jobs.push(job);
    return job;
  };
  const paint=season=>surfaces.paint({
    terrain:Uint8Array.of(0,1,2,3),elevation:Uint8Array.of(0,70,90,110),size:MASSIVE,season
  },()=>refreshes++);
  const bitmap=id=>({id,close(){closed++;}});
  const finish=(job,id)=>job.onmessage({data:{land:bitmap(id),ground:bitmap(id+1)}});
  paint('spring');
  assert.equal(surfaces.closeup,surfaces.land);
  paint('winter');
  assert.equal(previews,2);
  assert.equal(jobs[0].stopped,true);
  assert.equal(jobs[1].input.season,'winter');
  finish(jobs[0],1);
  assert.equal(closed,2);
  assert.equal(refreshes,0);
  finish(jobs[1],3);
  assert.equal(surfaces.land.id,3);
  assert.equal(surfaces.closeup.id,4);
  assert.equal(refreshes,1);
  assert.equal(closed,2);
  assert.equal(jobs[1].stopped,true);
  paint('summer');
  assert.equal(closed,4);
});
