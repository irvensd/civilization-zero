import { ecosystems } from '../../packages/sim-core/ecosystems.ts';
import { seasonAt } from '../../packages/sim-core/model.ts';
import type { Season } from '../../packages/sim-core/model.ts';
import type { Atlas } from './atlas.ts';
import { icon } from './art.ts';
import { environment, sky } from './landscape.ts';
import type { Weather } from './landscape.ts';
import type { Snapshot } from './protocol.ts';

export function skyPanel(atlas:Atlas,redraw:()=>void,showLandscape:()=>void) {
  const get=(id:string)=>document.getElementById(id)!;
  const panel=get('sky-panel'),button=get('weather'),live=get('sky-live');
  const season=get('sky-season') as HTMLSelectElement,light=get('sky-light') as HTMLSelectElement;
  const weather=get('sky-weather') as HTMLSelectElement,effects=get('sky-effects') as HTMLInputElement;
  let world:Snapshot|undefined;
  function render() {
    if(!world) return;
    const {seed,summary}=world;
    const preview=!!(season.value || weather.value || light.value);
    const pickSeason=season.value as Season || undefined;
    const {sunrise,sunset}=environment(seed,summary,{season:pickSeason});
    const hours:Record<string,number>={Dawn:sunrise,Noon:12,Dusk:sunset,Night:23};
    atlas.climate={season:pickSeason,weather:weather.value as Weather || undefined,hour:hours[light.value]};
    const env=environment(seed,summary,atlas.climate,atlas.localZone);
    const symbol=env.weather==='Rain'?'CloudRain':env.weather==='Snow'?'Snowflake':
      env.weather==='Clouds'?'Cloud':env.phase==='Night'?'Moon':env.phase==='Dawn'?'Sunrise':env.phase==='Dusk'?'Sunset':'Sun';
    if(button.dataset.symbol!==symbol) {
      button.dataset.symbol=symbol;
      get('sky-icon').replaceChildren(icon(symbol));
    }
    const label=env.weather==='Clear' && env.phase!=='Day'?env.phase:env.weather;
    get('weather-name').textContent=effects.checked?(preview?'Preview · ':'')+label:'Effects off';
    button.classList.toggle('preview',preview && effects.checked);
    button.title=env.weather+' · '+env.phase+' · '+env.season+' — Weather and lighting';
    live.hidden=!preview;
    const next=12*(1+Math.floor(summary.tick/12));
    const forecast=sky(seed,{tick:next,season:seasonAt(next)},atlas.localZone);
    const now=environment(seed,summary,{},atlas.localZone);
    get('forecast').textContent=(ecosystems[atlas.localZone]?.name??'Now')+' · '+now.weather+'  /  '+(next%24?'Noon':'Midnight')+' · '+forecast;
  }
  atlas.onClimateChange=render;
  function reset() {season.value=light.value=weather.value='';}
  function change() {
    atlas.effects=effects.checked;
    render();redraw();
  }
  for(const input of [season,light,weather]) input.onchange=()=>{effects.checked=true;showLandscape();change();};
  effects.onchange=()=>{if(effects.checked) showLandscape();change();};
  live.onclick=()=>{reset();effects.checked=true;change();};
  function close() {
    if(panel.hidden) return false;
    panel.hidden=true;
    button.setAttribute('aria-expanded','false');
    return true;
  }
  button.onclick=()=>{
    if(close()) return;
    panel.hidden=false;
    button.setAttribute('aria-expanded','true');
  };
  get('sky-close').onclick=()=>{close();button.focus();};
  document.addEventListener('pointerdown',e=>{
    if(e.target instanceof Node && !button.contains(e.target) && !panel.contains(e.target)) close();
  });
  return {
    close,
    update(snapshot:Snapshot) {
      if(snapshot.fresh || snapshot.viewing!==world?.viewing) {reset();close();}
      world=snapshot;render();
    }
  };
}
