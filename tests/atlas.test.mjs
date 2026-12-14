import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Atlas, zooms } from '../apps/diagnostics/atlas.ts';
import { Simulation } from '../packages/sim-core/simulation.ts';

test('the journal, dialogs and toolbar expose every control exactly once', () => {
  const html = readFileSync('index.html','utf8');
  const source = readFileSync('apps/diagnostics/main.ts','utf8');
  const ids = Array.from(html.matchAll(/\bid="([^"]+)"/g), match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [,id] of source.matchAll(/\bget(?:<\w+>)?\('([\w-]+)'\)/g)) {
    assert(ids.includes(id), 'Missing control ' + id);
  }
  for (const [,id] of html.matchAll(/(?:data-view|data-page|data-open|data-copy|aria-labelledby)="([^"]+)"/g)) {
    assert(ids.includes(id), 'Missing section ' + id);
  }
});

test('fit, focus, pan and hit-testing agree across screen sizes', () => {
  // No browser needed. Record the positions sent to the canvas and click those same pixels in CSS space.
  const dots = [];
  const context = new Proxy({
    createImageData: (w,h) => ({data:new Uint8ClampedArray(w*h*4)}),
    arc: (x,y,r) => { if (r<=5) dots.push([x,y]); }
  }, {get:(obj,key)=>obj[key] ?? (()=>{})});
  const canvas = {getContext:()=>context};
  globalThis.document = {createElement:()=>canvas};
  const atlas = new Atlas(canvas);
  const {grid,agents} = Simulation.create({size:256,seed:42}).snapshot();
  const target = agents[0];
  const snapshot = {size:256,terrain:grid.terrain,elevation:grid.elevation,people:[target],
    summary:{season:'spring',hour:12},viewing:null,divine:[],signs:[],paths:[],soil:[],game:[],
    shelters:[],businesses:[],governments:[],water:{stock:grid.water,capacity:grid.waterCap}};
  for(const [w,h,dpr] of [[1440,900,1],[1280,720,1.5],[390,844,3],[844,390,2]]) {
    Object.assign(globalThis,{innerWidth:w,innerHeight:h,devicePixelRatio:dpr});
    const width = w>940 ? w-360 : w, height=h-(w<700?106:74);
    canvas.getBoundingClientRect=()=>({left:0,top:h-height,width,height});
    const check=(zoom,focus)=>{
      dots.length=0;
      atlas.draw(snapshot,'people',focus,null,new Map(),zoom);
      const [x,y]=dots.at(-1);
      const clientX=x*width/canvas.width,clientY=y*height/canvas.height+h-height;
      assert(clientX>=0 && clientX<width && clientY>=h-height && clientY<h);
      assert.equal(atlas.findTile({clientX,clientY}),target.tile);
      assert.equal(atlas.findPerson({clientX,clientY},snapshot),target.id);
      return clientX;
    };
    atlas.reset();
    check('whole',null);
    for(const zoom of zooms.slice(1)) {
      const center=check(zoom, target.id);
      assert(Math.abs(center-width/2)<.01);
      atlas.pan(23,15);
      assert(Math.abs(check(zoom,null)-center-23)<.01);
    }
  }
});

test('Walk to takes the shortest connected route and never crosses open water', async () => {
  const { walkingRoute } = await import('../apps/diagnostics/atlas.ts');
  const land = new Uint8Array(49);
  for (const i of [8,9,10,17,24,23,22,26]) land[i]=2;
  assert.deepEqual(walkingRoute(land,7,8,22),[9,10,17,24,23,22]);
  assert.equal(walkingRoute(land,7,8,26),null);
  assert.deepEqual(walkingRoute(land,7,8,8),[]);
});
