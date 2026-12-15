import { PROJECT_COST, ecosystems } from '../../packages/sim-core/ecosystems.ts';
import { CROP_STAGES, stage } from '../../packages/sim-core/villages.ts';
import { tileDistance } from '../../packages/sim-core/spatial.ts';
import type { Snapshot } from './protocol.ts';
import { villageAt } from './settlements.ts';

const nearby=(world:Snapshot,tile:number)=>world.people.filter(p=>!p.death && tileDistance(tile,p.tile,world.size)<=7).length;

export function villagePanel(visit:(tile:number)=>void) {
  const el=(id:string)=>document.getElementById(id)!;
  const list=el('village-list') as HTMLSelectElement;
  list.onchange=()=>visit(Number(list.value));
  el('visit-village').onclick=()=>visit(Number(list.value));

  function rows(id:string,items:[number,string,string][],empty:string) {
    const box=el(id);
    const key=JSON.stringify([items,empty]);
    if(box.dataset.key===key) return;
    box.dataset.key=key;
    box.textContent=items.length?'':empty;
    for(const [tile,label,detail] of items) {
      const item=document.createElement('button'), status=document.createElement('span');
      item.type='button'; item.onclick=()=>visit(tile);
      status.textContent=detail+'  ›'; item.append(label,status);
      box.append(item);
    }
  }
  return {update(world:Snapshot,place:number|null) {
    const all=[...world.villages].sort((a,b)=>b.houses.length-a.houses.length);
    const v=(place!==null && villageAt(world,place)) || all.find(x=>String(x.center)===list.value) || all[0];
    el('settlement-count').textContent='Settlements · '+all.length;
    el('early-village').hidden=!!v;
    el('village-detail').hidden=!v;
    if(v) {
      const key=all.map(a=>[a.center,a.name,a.houses.length].join('/')).join('|');
      if(key!==list.dataset.key) {
        list.replaceChildren(...all.map(a=>new Option(a.name+'  ·  '+stage(a.houses.length),String(a.center))));
        list.dataset.key=key;
      }
      list.value=String(v.center);
      const n=v.houses.length, next=[2,5,10].find(t=>t>n);
      el('village-stage').textContent='Founded day '+(1+Math.floor(v.founded/24))+' · '+v.roads.length+' road links'+
        (next?' · '+(next-n)+(next-n===1?' home':' homes')+' to '+stage(next).toLowerCase():'');
      el('v-homes').textContent=String(n);
      el('v-locals').textContent=String(nearby(world,v.center));
      el('v-food').textContent=String(v.harvested);
      const eco=ecosystems[world.biome?.[v.center]??0];
      el('local-project').hidden=!eco;
      if (eco) {
        const done=v.materials===PROJECT_COST;
        el('project-name').textContent=eco.project;
        el('project-amount').textContent=done?'Complete':eco.material+' · '+(v.materials??0)+'/'+PROJECT_COST;
        (el('project-progress') as HTMLProgressElement).value=v.materials??0;
        el('project-benefit').textContent=done ? eco.benefit : 'Gather '+eco.material.toLowerCase()+' within six land steps of the founding house. '+eco.benefit;
      }
      el('v-season').textContent=world.summary.season==='winter' && (!eco || eco.frost)?'Winter · dormant':v.farms.filter(f=>f.growth===3).length+' ripe';
      rows('plots',v.farms.map((f,i)=>[f.tile,'Field '+(i+1),CROP_STAGES[f.growth]]),'Waiting for a farmer and open land.');
    }
    const sites=world.shelters.filter(s=>s.completed===null).sort((a,b)=>b.wood-a.wood);
    el('building-count').textContent=sites.length+' sites';
    rows('building-sites',sites.map(s=>[s.tile,['Site','Foundation','Timber frame','Rafters'][s.wood]+' · '+s.wood+'/4',
      s.tile%world.size+', '+Math.floor(s.tile/world.size)]),'No unfinished homes.');
  }};
}
