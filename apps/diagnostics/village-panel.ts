import { SAIL_SPEED } from '../../packages/sim-core/voyages.ts';
import { DOCK_COST, neighborhood, STUDY_DAYS, TIMBER_COST, vesselName, YARD_STAGES } from '../../packages/sim-core/boatbuilding.ts';
import { PROJECT_COST, ecosystems } from '../../packages/sim-core/ecosystems.ts';
import { CROP_STAGES, stage } from '../../packages/sim-core/villages.ts';
import { tileDistance } from '../../packages/sim-core/spatial.ts';
import type { Snapshot } from './protocol.ts';
import { villageAt } from './settlements.ts';

const phases={boarding:'Boarding',sailing:'At sea',landing:'Landing',arrived:'Arrived'};
const nearby=(world:Snapshot,tile:number)=>world.people.filter(p=>!p.death && tileDistance(tile,p.tile,world.size)<=7).length;

export function villagePanel(visit:(tile:number)=>void,watch:(center:number)=>void,
  destinations:(origin:number)=>{tile:number;name:string;continent:boolean}[],sail:(center:number,target:number)=>void) {
  let terrain:Uint8Array|undefined;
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
    if(world.terrain) terrain=world.terrain;
    const known=world.villages.filter(v=>v.boat?.learned).length;
    const active=world.villages.filter(v=>v.boat?.yard?.voyage && v.boat.yard.voyage.phase!=='arrived');
    const fleet=world.villages.filter(v=>v.boat?.yard?.vessel);
    const boats=fleet.length;
    const latest=active[0]??fleet.find(v=>!v.boat?.yard?.voyage)??fleet.at(-1);
    el('watch-latest').hidden=!latest;
    if(latest) {
      el('watch-latest').textContent='Follow '+latest.boat!.yard!.vessel!.name;
      el('watch-latest').onclick=()=>watch(latest.center);
    }
    el('sea-status').textContent=known ? known+(known===1?' settlement knows':' settlements know')+
      ' boatbuilding. '+active.length+' underway · '+boats+' built. Follow boats in Villages.' :
      world.biome?'Coastal hamlets can study boatbuilding. Crossing the ocean requires boats.':'People stay on connected land. Crossing the ocean requires boats.';
    const all=[...world.villages].sort((a,b)=>b.houses.length-a.houses.length);
    const v=(place!==null && villageAt(world,place)) || all.find(x=>String(x.center)===list.value) || all[0];
    el('settlement-count').textContent='Settlements · '+all.length;
    el('early-village').hidden=!!v;
    el('village-detail').hidden=!v;
    if(v) {
      const key=all.map(a=>[a.center,a.name,a.houses.length,!!a.boat?.learned,!!a.boat?.yard,!!a.boat?.yard?.vessel,a.boat?.yard?.voyage?.phase].join('/')).join('|');
      if(key!==list.dataset.key) {
        list.replaceChildren(...all.map(a=>new Option(a.name+'  ·  '+stage(a.houses.length)+(a.boat?.yard?.voyage?' · '+phases[a.boat.yard.voyage.phase]:a.boat?.yard?.vessel?' · Moored':a.boat?.yard?' · Shipyard':a.boat?.learned?' · Boatbuilding':''),String(a.center))));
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
      el('boat-project').hidden=!eco;
      if(eco && terrain) {
        const {shore,back}=neighborhood(terrain,world.size,v.center);
        const coastal=shore!==undefined;
        const boat=v.boat, learned=boat?.learned, ready=boat?.timber===TIMBER_COST;
        const progress=el('boat-progress') as HTMLProgressElement;
        const yard=boat?.yard, ship=yard?.vessel;
        el('yard-detail').hidden=!yard;
        el('boat-inventor').textContent=learned?'Inventor · '+world.people[boat.inventor!-1].name+' · Day '+(1+Math.floor(learned/24)):'';
        if(yard) {
          const cut=!back.has(yard.shore);
          const night=world.summary.tick%24<6 || world.summary.tick%24>=18;
          const dock=yard.used<DOCK_COST;
          el('boat-stage').textContent=ship?'Moored':cut?'Isolated':dock?'Building dock':yard.used===TIMBER_COST?'Ready':'Building boat';
          progress.max=TIMBER_COST;
          progress.value=yard.used;
          el('boat-task').textContent='Timber used';
          el('boat-amount').textContent=yard.used+' / '+TIMBER_COST;
          el('boat-hint').textContent=ship?'Launched on day '+(1+Math.floor(ship.launched/24))+' by '+world.people[ship.builder-1].name+'.':
            cut?'Restore a land route within six steps of the founding house.':
            YARD_STAGES[yard.used]+(night?' · Work resumes at dawn.':' · An adult can work on shore every three hours.');
          el('ship-name').textContent=ship?.name??vesselName(v.center,v.name);
          el('ship-record').textContent=ship?v.name+' · '+ship.capacity+' seats · Preparing for exploration':
            'Dock '+Math.min(yard.used,DOCK_COST)+'/'+DOCK_COST+' · Boat '+Math.max(0,yard.used-DOCK_COST)+'/'+(TIMBER_COST-DOCK_COST)+' · '+boat.timber+' logs left';
          el('visit-yard').onclick=()=>visit(yard.berth);
          const trip=yard.voyage;
          el('watch-boat').hidden=!ship;
          el('watch-boat').onclick=()=>watch(v.center);
          el('passengers').hidden=!trip;
          const orders=el('voyage-orders');
          orders.hidden=!ship || !!(trip && trip.phase!=='arrived') || world.viewing!==null || (el('mode') as HTMLSelectElement).value!=='god';
          if(!orders.hidden) {
            const target=el('sea-target') as HTMLSelectElement;
            const choices=destinations(trip?.destination??yard.shore);
            const key=choices.map(r=>r.name+r.tile).join('|');
            if(target.dataset.key!==key) {
              target.replaceChildren(...choices.map(r=>new Option(r.name+(r.continent?'':' · Island'),String(r.tile))));
              target.dataset.key=key;
            }
            (el('set-course') as HTMLButtonElement).disabled=!choices.length;
            el('set-course').onclick=()=>sail(v.center,Number(target.value));
          }
          if(trip && ship) {
            el('boat-stage').textContent=phases[trip.phase];
            el('boat-task').textContent=trip.phase==='boarding'?'Seats filled':'Water tiles sailed';
            progress.max=trip.phase==='boarding'?ship.capacity:Math.max(1,trip.course.length);
            progress.value=trip.phase==='boarding'?trip.crew.length:trip.step;
            el('boat-amount').textContent=progress.value+' / '+(trip.phase==='boarding'?ship.capacity:trip.course.length);
            const outpost=trip.phase==='arrived' && world.villages.find(x=>x.houses.includes(trip.destination));
            el('boat-hint').textContent=outpost?'Explorers reached '+trip.region+'. Their landing site belongs to '+outpost.name+'.':trip.phase==='boarding'?'Healthy adults walk to the shore and board one at a time.':
              trip.phase==='sailing'?'Bound for '+trip.region+' · About '+Math.ceil((trip.course.length-trip.step)/SAIL_SPEED)+' hours to shore.':
              trip.phase==='landing'?'Disembarking on '+trip.region+'.':'Explorers landed on '+trip.region+'. The boat is moored there.';
            el('ship-record').textContent=v.name+' · '+trip.region+' · '+trip.crew.length+' aboard';
            const names=(ids:number[])=>ids.map(id=>world.people[id-1].name).join(', ');
            el('passengers').textContent=[trip.crew.length?'Aboard · '+names(trip.crew):'',
              trip.landed.length?'Ashore · '+names(trip.landed):''].filter(Boolean).join(' · ') || 'Waiting for a crew';
          }
        } else {
          progress.max=learned?TIMBER_COST:STUDY_DAYS;
          progress.value=learned?boat.timber:boat?.studies??0;
          el('boat-stage').textContent=!coastal?'Inland':ready?'Timber ready':learned?'Discovered':n<2?'Needs a hamlet':'Studying';
          el('boat-task').textContent=learned?'Timber stored':'Study days';
          el('boat-amount').textContent=progress.value+' / '+progress.max;
          el('boat-hint').textContent=!coastal?'Needs a shore within six land steps of the founding house.':
            ready?'Waiting for daylight and an open spot along the shore.':
            learned?'Adults gather wood by day. To help, carry a log to the founding house and choose Deliver timber.':
            n<2?'Build a second home to begin studying the coast.':'Each noon a healthy, rested adult nearby can advance the design.';
        }
      }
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
