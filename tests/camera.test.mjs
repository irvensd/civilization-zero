import test from 'node:test';
import assert from 'node:assert/strict';
import { Camera, anchoredCenter, interpolate, nearestStep, zoomSteps } from '../apps/diagnostics/camera.ts';
import { Crowd } from '../apps/diagnostics/humans.ts';

test('wheel zoom preserves the cursor through every frame including the unequal street step',()=>{
  for(const [fit,mobile] of [[1.3,true],[2.7,false],[5,false]]) {
    const stops=zoomSteps(fit,mobile);
    for(let i=1;i<stops.length;i++) {
      const anchor=[135.125,84.66],dx=145,dy=-65;
      const views=stops.slice(i-1,i+1).map(scale=>{
        const [x,y]=anchoredCenter(anchor,dx,dy,scale);
        return {x,y,scale};
      });
      for(const t of [0,.1,.5,.8,1]) {
        const view=interpolate(views[0],views[1],t);
        assert(Math.abs(view.x+dx/view.scale-anchor[0])<1e-8);
        assert(Math.abs(view.y+dy/view.scale-anchor[1])<1e-8);
      }
    }
    assert.equal(nearestStep(stops,.1),0);
    assert.equal(nearestStep(stops,10000),5);
    assert.equal(nearestStep(stops,fit*4.2),2);
  }
});

test('long trips pull back, arrive precisely, and respect interrupted or reduced motion',()=>{
  const c=new Camera(), start={x:1,y:1,scale:76},end={x:198,y:135,scale:76};
  assert(interpolate(start,end,.5).scale<10);
  assert.deepEqual(interpolate(start,end,1),end);
  c.resolve(start,0,false);
  c.ease(300);
  assert(c.moving);
  assert.equal(c.resolve(end,performance.now(),true),end);
  assert(!c.moving);
  c.ease(300);
  c.stop();
  assert.equal(c.resolve(start,performance.now(),false),start);
});

test('camera tracking ignores other walkers and discontinuous moves',()=>{
  const crowd=new Crowd();
  const world=(tick,tile)=>({summary:{tick},viewing:null,size:128,people:[{id:1,tile:35},{id:2,tile}]});
  crowd.sync(world(10,130),0,false);
  const next=world(11,131);
  crowd.sync(next,20,false);
  assert(!crowd.moving(1));
  assert(crowd.moving(2));
  crowd.sync(next,500,false);
  assert(!crowd.moving(2));
  crowd.sync(world(12,690),510,false);
  assert(!crowd.travelling);
});
