import { HOURS_PER_DAY } from '../../packages/sim-core/model.ts';
import type { Snapshot } from './protocol.ts';

const LIMIT = 720;
export const TREND_COLORS = Object.freeze({
  living: '#ffc67a', births: '#a8e6a1', deaths: '#ff8a6f', shelters: '#efc4ff',
  religions: '#a3c9f4', believers: '#f4d9a3', wellFed: '#64deee',
});
export const TREND_LABELS = Object.freeze({
  living: 'Alive', births: 'Born', deaths: 'Died', shelters: 'Shelters',
  religions: 'Faiths', believers: 'People with a faith', wellFed: 'Well supplied',
});
export type TrendKey = keyof typeof TREND_COLORS;
export type TrendPoint = { tick: number } & Record<TrendKey, number>;
export const TREND_KEYS = Object.keys(TREND_COLORS) as TrendKey[];

/**
 * Trend lines are built by the observer from the snapshots it receives, so they start
 * when the island loads and pause while looking back. They are never part of a save.
 */
export class Trends {
  readonly #canvas: HTMLCanvasElement;
  readonly #ctx: CanvasRenderingContext2D;
  #points: TrendPoint[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.#canvas = canvas;
    this.#ctx = canvas.getContext('2d')!;
  }

  reset() { this.#points = []; this.draw(); }

  /** Record the live summary if it is newer than the last recorded one. */
  sample(world: Snapshot): boolean {
    const { summary } = world;
    const last = this.#points.at(-1);
    if (last && summary.tick <= last.tick) return false;
    this.#points.push({ tick: summary.tick, living: summary.living, births: summary.births, deaths: summary.deaths,
      shelters: summary.shelters, religions: summary.religions, believers: summary.believers, wellFed: summary.supplied });
    while (this.#points.length > LIMIT) this.#points.shift();
    return true;
  }

  get latest(): TrendPoint | null { return this.#points.at(-1) ?? null; }
  get length(): number { return this.#points.length; }

  draw() {
    const { width, height } = this.#canvas, ctx = this.#ctx;
    ctx.clearRect(0, 0, width, height);
    const left = 10, right = width - 10, top = 10, bottom = height - 22;
    if (this.#points.length < 2) {
      ctx.fillStyle = '#b1beb1'; ctx.font = '13px ui-monospace, SFMono-Regular, Consolas, monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('The lines begin when the island starts to play.', width / 2, height / 2 - 6);
      return;
    }
    const first = this.#points[0].tick, last = this.#points[this.#points.length - 1].tick;
    const span = Math.max(1, last - first);
    ctx.strokeStyle = '#2b3c3b'; ctx.lineWidth = 1;
    for (const share of [0, 0.5, 1]) {
      const y = top + (bottom - top) * share;
      ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke();
    }
    // Each line is scaled to its own peak, so trends are readable side by side.
    for (const key of TREND_KEYS) {
      let peak = 1;
      for (const point of this.#points) peak = Math.max(peak, point[key]);
      ctx.strokeStyle = TREND_COLORS[key]; ctx.lineWidth = key === 'living' ? 2.4 : 1.6;
      ctx.beginPath();
      for (const [index, point] of this.#points.entries()) {
        const x = left + (point.tick - first) / span * (right - left);
        const y = bottom - (point[key] / peak) * (bottom - top);
        if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.fillStyle = '#b1beb1'; ctx.font = '11px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText(`Day ${Math.floor(first / HOURS_PER_DAY) + 1}`, left, height - 6);
    ctx.textAlign = 'right';
    ctx.fillText(`Day ${Math.floor(last / HOURS_PER_DAY) + 1}`, right, height - 6);
  }
}
