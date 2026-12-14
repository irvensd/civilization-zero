import { mix32 } from '../../packages/sim-core/random.ts';
import type { Summary } from '../../packages/sim-core/model.ts';

const palettes = {
  spring: ['#123b50', '#d6c48d', '#90ad65', '#39795a', '#998f74'],
  summer: ['#113b51', '#ebcc8d', '#a4ad57', '#377051', '#998970'],
  autumn: ['#203e52', '#dec08a', '#c6a35b', '#94603d', '#9a806c'],
  winter: ['#21445c', '#bdc9c4', '#cfdddc', '#69978d', '#a3afbc'],
};

export function landscape(canvas: HTMLCanvasElement, terrain: Uint8Array, elevation: Uint8Array,
  size: number, season: Summary['season']) {
  // Cache the relief at several pixels per tile, even at island scale.
  const step = 2048 / size;
  canvas.width = canvas.height = size * step;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(step, step);
  const palette = palettes[season];
  for (let t = 0; t < terrain.length; t++) {
    const x = t % size, y = Math.floor(t / size), biome = terrain[t], h = elevation[t];
    const noise = mix32(t ^ 0x42af);
    ctx.fillStyle = biome ? palette[biome] : h > 56 ? '#3c9395' : h > 46 ? '#287582' : h > 30 ? '#1a556b' : palette[0];
    ctx.fillRect(x, y, 1, 1);
    const slope = ((elevation[t + size] ?? h) + (elevation[t + 1] ?? h) -
      (elevation[t - size] ?? h) - (elevation[t - 1] ?? h));
    ctx.fillStyle = slope > 0 ? '#fff5be' : '#102737';
    ctx.globalAlpha = Math.min(.33, Math.abs(slope) / 150) + (noise % 6) / 100;
    ctx.fillRect(x, y, 1, 1);
    ctx.globalAlpha = 1;
    if (!biome && noise % 17 === 0) {
      ctx.fillStyle = '#b4faff38'; ctx.fillRect(x + .1, y + .5, .66, .09);
    } else if (biome === 1) {
      ctx.fillStyle = '#fff1c9';
      if (!terrain[t - 1]) ctx.fillRect(x, y, .18, 1);
      if (!terrain[t + 1]) ctx.fillRect(x + .82, y, .18, 1);
      if (!terrain[t - size]) ctx.fillRect(x, y, 1, .18);
      if (!terrain[t + size]) ctx.fillRect(x, y + .82, 1, .18);
    } else if (biome === 3 || (biome === 4 && noise % 3 === 0)) {
      const tree = biome === 3, mid = x + .35 + (noise % 30) / 100;
      const top = y + (noise % 18) / 100;
      const r = tree ? .34 : .49;
      ctx.fillStyle = tree ? '#123e38' : '#605d58';
      ctx.beginPath(); ctx.moveTo(mid, top); ctx.lineTo(mid + r, y + .9); ctx.lineTo(mid - r, y + .9); ctx.fill();
      ctx.fillStyle = season === 'winter' ? '#edf8ff' : !tree ? '#d7cbaa' : season === 'autumn' ? '#efac54' : '#73a95c';
      ctx.beginPath(); ctx.moveTo(mid, top); ctx.lineTo(mid, y + .8); ctx.lineTo(mid - r, y + .9); ctx.fill();
    }
  }
}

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
