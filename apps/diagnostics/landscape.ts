import { mix32 } from '../../packages/sim-core/random.ts';
import type { Summary } from '../../packages/sim-core/model.ts';

export function sky(seed: number, summary: Pick<Summary, 'tick' | 'season'>) {
  const roll = mix32(seed ^ Math.floor(summary.tick / 12)) % 100;
  return roll < 22 ? (summary.season === 'winter' ? 'Snow' : 'Rain') : roll < 55 ? 'Clouds' : 'Clear';
}
