import { mix32 } from '../../packages/sim-core/random.ts';
import type { Summary } from '../../packages/sim-core/model.ts';

export function sky(seed: number, summary: Pick<Summary, 'tick' | 'season'>) {
  const roll = mix32(seed ^ Math.floor(summary.tick / 12)) % 100;
  return roll < 22 ? (summary.season === 'winter' ? 'Snow' : 'Rain') : roll < 55 ? 'Clouds' : 'Clear';
}

export type Weather = ReturnType<typeof sky>;
export interface Preview {
  hour?:number;
  season?:Summary['season'];
  weather?:Weather;
}

export function environment(seed:number, summary:Pick<Summary,'season'|'hour'|'tick'>, preview:Preview={}) {
  const season=preview.season??summary.season;
  const hour=preview.hour??summary.hour;
  const weather=preview.weather??sky(seed,{season,tick:summary.tick});
  const sunrise={spring:6,summer:5,autumn:6,winter:7}[season];
  const sunset=24-sunrise;
  const elevation=Math.min(hour-sunrise,sunset-hour);
  const darkness=Math.max(0,Math.min(1,(1-elevation)/3));
  const warmth=Math.max(0,1-Math.abs(elevation)/3)*(weather==='Clear'?1:.36);
  const phase=elevation<=-2?'Night':elevation>=2?'Day':hour<12?'Dawn':'Dusk';
  const windSeed=mix32(seed^Math.floor(summary.tick/12)^0x59d82);
  const wind=(windSeed&1?1:-1)*(.45+windSeed%50/100)*(weather==='Rain'?1.6:1);
  return {season,hour,weather,wind,phase,darkness,warmth,sunrise,sunset};
}
export type Environment=ReturnType<typeof environment>;
