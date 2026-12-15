import { ZONE } from '../../packages/sim-core/ecosystems.ts';
import { mix32 } from '../../packages/sim-core/random.ts';
import type { Summary } from '../../packages/sim-core/model.ts';

export function sky(seed: number, summary: Pick<Summary, 'tick' | 'season'>, zone=0) {
  // Forecast the same twelve-hour block that the renderer displays.
  const roll = mix32(seed ^ Math.floor(summary.tick / 12) ^ Math.imul(zone,0x9e3779b1)) % 100;
  if (zone===ZONE.rainforest) return roll < 58 ? 'Rain' : roll < 84 ? 'Clouds' : 'Clear';
  if (zone===ZONE.desert) return roll < 4 ? 'Rain' : roll < 16 ? 'Clouds' : 'Clear';
  if (zone===ZONE.volcanic) return roll < 19 ? 'Rain' : roll < 54 ? 'Clouds' : 'Clear';
  if (zone===ZONE.taiga) return roll < 38 ? (summary.season==='summer'?'Rain':'Snow') : roll<65?'Clouds':'Clear';
  return roll < 22 ? (summary.season === 'winter' ? 'Snow' : 'Rain') : roll < 55 ? 'Clouds' : 'Clear';
}

export type Weather = ReturnType<typeof sky>;
export interface Preview {
  hour?:number;
  season?:Summary['season'];
  weather?:Weather;
}

export function environment(seed:number, summary:Pick<Summary,'season'|'hour'|'tick'>, preview:Preview={}, zone=0) {
  const season=preview.season??summary.season;
  const hour=preview.hour??summary.hour;
  const weather=preview.weather??sky(seed,{season,tick:summary.tick},zone);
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
