import { ZONE, ecosystems } from '../../packages/sim-core/ecosystems.ts';
import { nativeTree, material } from './nature.ts';
import { mix32 } from '../../packages/sim-core/random.ts';
import { LAND } from '../../packages/sim-core/model.ts';
import type { Environment } from './landscape.ts';
import type { Snapshot } from './protocol.ts';

// Small landmarks in the close camera share the same seed, tile and stocks as the atlas.
export function ground(ctx:CanvasRenderingContext2D, world:Snapshot, terrain:Uint8Array, tile:number, x:number, y:number, unit:number, env:Environment) {
  const biome = terrain[tile];
  if (!biome) return;
  const zone=world.biome?.[tile]??0;
  const cold = !zone || ecosystems[zone].frost;
  const seed = mix32(tile ^ world.seed), winter = cold && env.season==='winter', fall = cold && env.season==='autumn';
  const r = unit/72;
  const oval = (x:number,y:number,w:number,h:number,fill:string,tilt=0) => {
    ctx.beginPath();ctx.ellipse(x,y,w,h,tilt,0,Math.PI*2);ctx.fillStyle=fill;ctx.fill();
  };
  const rock = biome===LAND.highland || biome===LAND.coast || zone===ZONE.desert && biome===LAND.plains;
  if (world.deposit?.[tile]) material(ctx,zone,x-unit*.22,y-unit*.18,unit*.46);
  for(let i=0;i<5;i++) {
    const n=mix32(seed+i), u=x+((n&255)/256-.5)*unit, v=y+(((n>>>8)&255)/256-.5)*unit;
    const s=r*(1.5+(n>>>28)*.12);
    if (rock) {
      if(i>1) continue;
      oval(u,v,1.6*s,s,'#372c325c');
      oval(u,v-s*.7,1.3*s,s*.8,'#e0d3b5a6');
      oval(u-.3*s,v-s,s*.7,s*.42,'#fff4ce8f');
    } else {
      const blade = (n&1) ? 1 : -1;
      ctx.beginPath();ctx.moveTo(u-blade*s*1.5,v-s);ctx.lineTo(u,v);ctx.lineTo(u+blade*s*.75,v-1.7*s);
      ctx.strokeStyle= winter ? '#51616688' : '#284b2180';ctx.lineWidth=r*1.2;ctx.stroke();
      if (!winter && (n>>>16)%(env.season==='spring'?4:7)===0 && world.food.stock[tile]) {
        oval(u+s*.75*blade,v-1.7*s,s*.81,s*.73,(n&1)?'#ffdf70':'#fff1df');
        oval(u+s*.75*blade,v-1.7*s,s*.4,s*.35,'#dc8335');
      }
    }
  }
  const water = world.water.stock[tile], wood=world.wood[tile], food=world.food.stock[tile];
  const pool = water && (zone===ZONE.desert && seed%4===0 || world.water.capacity[tile]>=17 || seed%9===0);
  const tree = wood && (biome===LAND.forest || seed%(zone===ZONE.desert?55:14)===0);
  const berries = food && seed%5===0 && !rock;
  if (!tree && !berries && !pool && !(rock && seed%7===0)) return;
  ctx.save();
  ctx.translate(x,y);ctx.scale(r,r);
  if(pool) {
    const size = 10+water*.55;
    ctx.save();ctx.translate(-13,14);ctx.rotate(-.21);
    oval(0,0,size+2,size*.56+1,'#56593693');
    oval(0,0,size,size*.52,'#8dd9c4');
    oval(1,-1,size*.86,size*.43,'#328895');
    oval(1,1,size*.73,size*.34,'#5bbfc2');
    oval(-4,2,4,.8,'#d6fff1');oval(3,-2,3,.55,'#d6fff1');
    for(let i=0;i<3;i++){
      oval(-size+2+i*3,-4-i*.4,1,5,'#3e642c',-.39+i*.36);
      oval(-size+1+i*3,-4, .5,3,'#9db544',-.39+i*.36);
    }
    ctx.restore();
  }
  ctx.translate(10+(seed>>>12)%20,-8+(seed>>>6)%29);
  if (tree) {
    const scale = (.61+.06*wood)*(.75+(seed>>>20)%55/100);
    ctx.scale(scale,scale);
    const side=env.hour<12?1:-1;
    oval(5+side*11*env.warmth,2,21+10*env.warmth,6,'#1c321951',side*.12);
    ctx.fillStyle='#472e22';ctx.fillRect(-4,-23,8,25);
    ctx.fillStyle='#a7683b';ctx.fillRect(-3,-20,3,21);
    if (zone && zone!==ZONE.taiga) {
      nativeTree(ctx,zone,seed,!!food && !winter,winter,fall);
    } else if(!zone && !winter && seed%4===0) {
      const spring=env.season==='spring';
      const colors=spring?['#813f5a','#d96f86','#ffabb2','#ffe2da']:
        fall?['#732c22','#c84420','#eb8125','#ffd365']:['#163a2a','#357337','#72a936','#c1de64'];
      for(const [dx,dy,size] of [[0,-36,18],[-13,-24,12],[11,-24,14],[1,-21,10]]) {
        oval(dx,dy,size,size,colors[0]);
        oval(dx-1,dy-2,size*.98,size*.91,colors[1]);
        oval(dx-3,dy-5,size*.83,size*.73,colors[2]);
        for(let i=0;i<5;i++) {
          const angle=(i+1)*.55;
          oval(dx-3+Math.cos(angle)*size*.72,dy-4-Math.sin(angle)*size*.63,3,2.5,colors[3]);
        }
      }
    } else for(let i=0;i<3;i++){
      const w=21-i*3.5, v=-7-i*13;
      ctx.beginPath();ctx.moveTo(-w,v);ctx.lineTo(0,v-30);ctx.lineTo(w,v);ctx.lineTo(w*.48,v-2);
      ctx.lineTo(w*.3,v+2);ctx.lineTo(-w*.7,v+1);ctx.closePath();
      ctx.fillStyle=fall?'#793c25':'#183f33';ctx.fill();
      ctx.beginPath();ctx.moveTo(-w,v-2);ctx.lineTo(0,v-30);ctx.lineTo(w*.66,v-7);
      ctx.lineTo(-w*.08,v-12);ctx.lineTo(w*.12,v-5);ctx.lineTo(-w*.64,v-9);ctx.closePath();
      ctx.fillStyle=winter?'#cfe2da':fall?'#d88033':(seed&1?'#438249':'#387458');ctx.fill();
      ctx.beginPath();ctx.moveTo(-w*.79,v-6);ctx.lineTo(0,v-30);ctx.lineTo(-w*.2,v-14);ctx.closePath();
      ctx.fillStyle=winter?'#fff':fall?'#ffbe57':'#96bd5e';ctx.fill();
    }
  } else if (berries) {
    oval(2,3,14,5,'#29451d66');
    for(const i of [-1,1,0]){
      oval(i*7,i?-3:-8,7,7,'#36572a');oval(i*7-1,i?-5:-10,6,5,'#649137');
      oval(i*7-2,i?-7:-12,4,2,'#9ab748');
    }
    for(let i=0;i<Math.min(6,food);i++) {
      const u=i*4-10, v=-4-(mix32(i+tile)%9);
      oval(u,v,2.2,2.4,'#783228');oval(u-.5,v-1,1.65,1.6,['#ff7960','#ff6654','#ffd059','#ffbb3a','#de8348','#bc8fff'][zone]);
    }
  } else if(rock) {
    oval(4,0,13,5,'#382c3659');
    oval(0,-5,10,7,'#5a5351');oval(-2,-8,8,5,'#9f9887');oval(-4,-10,5,2,'#d1c5a7');
  }
  ctx.restore();
}
