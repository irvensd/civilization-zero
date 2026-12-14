import { mix32 } from '../../packages/sim-core/random.ts';
import type { Summary } from '../../packages/sim-core/model.ts';

export function sky(seed: number, summary: Pick<Summary, 'tick' | 'season'>) {
  const roll = mix32(seed ^ Math.floor(summary.tick / 12)) % 100;
  return roll < 22 ? (summary.season === 'winter' ? 'Snow' : 'Rain') : roll < 55 ? 'Clouds' : 'Clear';
}

export function dwelling(ctx: CanvasRenderingContext2D, x: number, y: number, unit: number,
  completed: boolean, village: boolean, night: boolean) {
  ctx.save();
  ctx.translate(x, y);
  const scale = Math.max(.5, Math.min(1.65, unit / 13));
  ctx.scale(scale, scale);
  if (!completed) {
    ctx.strokeStyle = '#eed3a0'; ctx.lineWidth = 2; ctx.strokeRect(-4, -4, 8, 8);
  } else {
    if (night) {
      const glow = ctx.createRadialGradient(0, 0, 1, 0, 0, 17);
      glow.addColorStop(0, '#ffc95eaa'); glow.addColorStop(1, '#ffc95e00');
      ctx.fillStyle = glow; ctx.fillRect(-17, -17, 34, 34);
    }
    for (const offset of village ? [-7, 7, 0] : [0]) {
      ctx.save(); ctx.translate(offset, offset ? -5 : 0);
      ctx.fillStyle = '#20373199'; ctx.fillRect(-4, 0, 12, 7);
      ctx.fillStyle = '#ffe2af'; ctx.fillRect(-5, -2, 10, 7);
      ctx.fillStyle = '#80352a'; ctx.beginPath(); ctx.moveTo(-7, 0); ctx.lineTo(0, -7); ctx.lineTo(7, 0); ctx.fill();
      ctx.fillStyle = '#d96a40'; ctx.beginPath(); ctx.moveTo(-7, 0); ctx.lineTo(0, -7); ctx.lineTo(1, 0); ctx.fill();
      ctx.fillStyle = night ? '#ffb329' : '#543629'; ctx.fillRect(-2, 1, 4, 4);
      ctx.restore();
    }
  }
  ctx.restore();
}
