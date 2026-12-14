import { bondColor } from './relationships.ts';
import { landscape, dwelling } from './landscape.ts';
import type { Snapshot } from './protocol.ts';

export type Layer = 'people' | 'bonds' | 'lands' | 'generations' | 'faiths' | 'food' | 'water';
export type Zoom = 'whole' | 'close' | 'closer';
/** How many tiles across the map is shown at each zoom. */
export const zoomArea = (size: number, zoom: Zoom) => zoom === 'whole' ? size : zoom === 'close' ? Math.ceil(size / 3) : Math.ceil(size / 6);
export const generationColors = ['#ffc65b', '#7efeff', '#fca3fc', '#e4fc7e', '#ff907e'];
const faithColors = ['#f4a3a3', '#a3c9f4', '#b7e6a1', '#e7c3f4', '#f4d9a3', '#9fe6d6', '#f49fc4', '#c9c9f4', '#e6b08a', '#a1d4f4'];

export class Atlas {
  readonly #land = document.createElement('canvas');
  readonly #ctx: CanvasRenderingContext2D;
  #terrain: Uint8Array | null = null;
  #elevation?: Uint8Array;
  #season = '';
  #left = 0;
  #top = 0;
  #visible = 0;
  #size = 0;

  constructor(readonly canvas: HTMLCanvasElement) { this.#ctx = canvas.getContext('2d')!; }

  draw(world: Snapshot, layer: Layer, following: number | null, place: number | null, trails: ReadonlyMap<number, number[]> = new Map(), zoom: Zoom = 'close') {
    const size = world.size;
    if (world.terrain && world.terrain !== this.#terrain) {
      this.#terrain = world.terrain;
      this.#elevation = world.elevation;
      this.#season = '';
    }
    if (this.#terrain && this.#elevation && this.#season !== world.summary.season) {
      this.#season = world.summary.season;
      landscape(this.#land, this.#terrain, this.#elevation, size, world.summary.season);
    }
    const subject = following === null ? undefined : world.people[following - 1];
    // Zooming keeps the followed person or news spot in the middle; otherwise the island's middle.
    const focus = subject?.tile ?? place;
    const area = Math.min(size, zoomArea(size, zoom));
    const anchor = area >= size ? null : focus ?? size / 2 * (size + 1);
    this.#size = size;
    this.#visible = area;
    this.#left = anchor === null ? 0 : Math.max(0, Math.min(size - area, anchor % size - Math.floor(area / 2)));
    this.#top = anchor === null ? 0 : Math.max(0, Math.min(size - area, Math.floor(anchor / size) - Math.floor(area / 2)));
    const { width, height } = this.canvas;
    const unit = width / area, ctx = this.#ctx;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    const step = this.#land.width / size;
    ctx.drawImage(this.#land, this.#left * step, this.#top * step, area * step, area * step, 0, 0, width, height);
    const at = (tile: number) => [(tile % size - this.#left + .5) * unit, (Math.floor(tile / size) - this.#top + .5) * unit] as const;
    const field = layer === 'food' ? world.food : world.water;
    if (layer === 'food' || layer === 'water' || (layer === 'people' && unit >= 8)) for (let y = this.#top; y < this.#top + area; y++) for (let x = this.#left; x < this.#left + area; x++) {
      const tile = y * size + x, cap = field.capacity[tile];
      if (!cap) continue;
      const stock = field.stock[tile], left = (x - this.#left) * unit, top = (y - this.#top) * unit;
      ctx.fillStyle = layer === 'people' ? '#61dcf5' : stock === 0 ? '#ff674d' : stock * 3 <= cap ? '#ffaf6a' : layer === 'food' ? '#9ddd7f' : '#64deee';
      const inset = layer === 'people' ? unit / 4 : Math.min(1, unit / 5);
      ctx.fillRect(left + inset, top + inset, unit - inset * 2, unit - inset * 2);
    }
    if (layer === 'lands') {
      for (let y = this.#top; y < this.#top + area; y++) for (let x = this.#left; x < this.#left + area; x++) {
        const tile = y * size + x, id = world.claims[tile];
        if (!id) continue;
        const color = 'hsl(' + (id * 137 % 360) + ' 85% 70%)';
        const l = (x - this.#left) * unit, t = (y - this.#top) * unit;
        ctx.fillStyle = color; ctx.globalAlpha = .46; ctx.fillRect(l, t, unit, unit); ctx.globalAlpha = 1;
        if (world.claims[tile - size] !== id) ctx.fillRect(l, t, unit, 2);
        if (world.claims[tile + size] !== id) ctx.fillRect(l, t + unit - 2, unit, 2);
        if (world.claims[tile - 1] !== id) ctx.fillRect(l, t, 2, unit);
        if (world.claims[tile + 1] !== id) ctx.fillRect(l + unit - 2, t, 2, unit);
      }
    }
    for (const act of world.divine) {
      const [x, y] = at(act.tile);
      const color = act.power === 'rain' ? '#6fd6ff' : act.power === 'bounty' ? '#ffe08a' : act.power === 'blight' ? '#ff8a6f' : '#ffe9a8';
      ctx.strokeStyle = color; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, 7 + (unit > 6 ? unit / 2 : 4), 0, Math.PI * 2); ctx.stroke();
    }
    for (const sign of world.signs.slice(-24)) {
      const [x, y] = at(sign.tile);
      ctx.strokeStyle = '#ffe9a8'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(x - 4, y - 4); ctx.lineTo(x + 4, y + 4); ctx.moveTo(x + 4, y - 4); ctx.lineTo(x - 4, y + 4); ctx.stroke();
    }
    for (const [tile] of world.soil) {
      if (tile < this.#top * size || tile >= (this.#top + area) * size) continue;
      const [x, y] = at(tile);
      ctx.fillStyle = '#9a7b4226'; ctx.fillRect(x - unit / 2, y - unit / 2, unit, unit);
    }
    for (const [tile, wear] of world.paths) {
      const [x, y] = at(tile);
      // Roads wear in three steps; a well-worn path is drawn wider and brighter than a faint trail.
      const spread = wear >= 3 ? unit * .8 : wear === 2 ? unit * .6 : unit * .42;
      ctx.fillStyle = wear >= 3 ? '#d8b47866' : wear === 2 ? '#c8a56a4a' : '#c8a56a2a';
      ctx.fillRect(x - spread / 2, y - spread / 2, spread, spread);
    }
    if (unit >= 8 && layer === 'people') for (const [tile] of world.game) {
      const [x, y] = at(tile);
      circle(x + unit / 3, y - unit / 3, Math.max(1.2, unit / 7), '#93e08a');
    }
    const hour = world.summary.hour, night = hour >= 20 || hour < 5;
    if (night || hour < 7 || hour >= 18) {
      ctx.fillStyle = night ? '#0a143049' : '#ffab5a1a'; ctx.fillRect(0, 0, width, height);
    }
    const towns = new Set(world.governments.map(g => g.tile));
    for (const site of world.shelters) {
      const [x, y] = at(site.tile);
      if (unit < 6 && !towns.has(site.tile)) {
        if (site.completed !== null) circle(x, y, 1.8, night ? '#ffd060' : '#bd603b');
      } else dwelling(ctx, x, y, unit, site.completed !== null, towns.has(site.tile), night);
    }
    for (const shop of world.businesses) {
      if (shop.closed !== null) continue;
      const [x, y] = at(shop.tile), size = Math.max(3, unit * .5);
      ctx.fillStyle = shop.good === 'food' ? '#f3e08a' : '#8fe8f2';
      ctx.fillRect(x - size / 2, y + 1, size, size);
      ctx.strokeStyle = '#12201d'; ctx.lineWidth = 1;
      ctx.strokeRect(x - size / 2, y + 1, size, size);
    }
    function circle(x: number, y: number, radius: number, fill: string) {
      ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, radius, 0, 2 * Math.PI); ctx.fill();
    }
    for (const path of trails.values()) {
      for (const [index, tile] of path.entries()) {
        const [x, y] = at(tile);
        circle(x, y, 1.3, index === path.length - 1 ? '#ffc67a44' : '#ffc67a1e');
      }
    }
    for (const person of world.people) {
      if (person.death) continue;
      const [x, y] = at(person.tile);
      const fill = layer === 'generations' ? generationColors[(person.generation - 1) % generationColors.length] : layer === 'faiths'
        ? (person.religion === null ? '#8f9a92' : faithColors[(person.religion - 1) % faithColors.length])
        : person.sick ? '#c9f27f' : layer === 'people' ? '#ffc67a' : '#fff0d2';
      const r = layer === 'lands' ? 1.5 : anchor === null ? 3 : 4.5;
      circle(x, y, r + 1.4, '#192125'); circle(x, y, r, fill);
    }
    if (layer === 'bonds' && subject) {
      ctx.save();
      ctx.fillStyle = '#0b192993'; ctx.fillRect(0, 0, width, height);
      const [x, y] = at(subject.tile);
      for (const bond of subject.social.bonds) {
        const other = world.people[bond.id - 1];
        if (other.death) continue;
        const [tx, ty] = at(other.tile);
        ctx.strokeStyle = bondColor(bond.trust);
        ctx.lineWidth = Math.abs(bond.trust) >= 25 ? 3 : 1.5;
        ctx.setLineDash(bond.trust <= -25 ? [6, 4] : []);
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tx, ty); ctx.stroke();
        circle(tx, ty, 7, '#132429'); circle(tx, ty, 5, ctx.strokeStyle);
      }
      circle(x, y, 6, '#ffca64'); ctx.restore();
    }
    const labels: { left: number; right: number; y: number }[] = [];
    if (layer === 'lands') for (const government of world.governments) {
      const [x, y] = at(government.tile);
      ctx.strokeStyle = government.law === 'provision' ? '#a8e6a1' : '#f0d48a'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y - .5, 9, 0, Math.PI * 2); ctx.stroke();
      // The settlement's name sits beside its ring, so a glance at the map says who lives where.
      if (x < 0 || y < 0 || x > width || y > height) continue;
      ctx.font = '600 15px ui-monospace, SFMono-Regular, monospace';
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      const length = ctx.measureText(government.name).width;
      const left = x + length + 16 < width ? x + 13 : x - length - 13;
      const right = left + length;
      if (labels.some(box => Math.abs(box.y - y) < 19 && box.left < right + 6 && box.right > left - 6)) continue;
      labels.push({ left, right, y });
      ctx.lineWidth = 3; ctx.strokeStyle = '#0b1618cc'; ctx.strokeText(government.name, left, y - .5);
      ctx.fillStyle = '#f4e7c9'; ctx.fillText(government.name, left, y - .5);
    }
    if (focus !== null) {
      const [x, y] = at(focus);
      ctx.strokeStyle = subject ? '#fff5c9' : '#ffffff'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(x, y, 10, 0, Math.PI * 2); ctx.stroke();
      if (subject?.death) circle(x, y, 3.5, '#c0ada9');
    }
    ctx.strokeStyle = '#cce8d21c';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let p = 16; p < size; p += 16) {
      if (p > this.#left && p < this.#left + area) { const x = (p - this.#left) * unit + .5; ctx.moveTo(x, 0); ctx.lineTo(x, height); }
      if (p > this.#top && p < this.#top + area) { const y = (p - this.#top) * unit + .5; ctx.moveTo(0, y); ctx.lineTo(width, y); }
    }
    ctx.stroke();
    // Looking back through the log dims the whole map, so a past day never reads as today.
    if (world.viewing !== null) { ctx.fillStyle = '#2a1a3a55'; ctx.fillRect(0, 0, width, height); }
  }

  describe(tile: number, world: Snapshot) {
    const terrain = ['Ocean', 'Coast', 'Plains', 'Forest', 'Highland'][this.#terrain?.[tile] ?? 0];
    const town = world.governments[world.claims[tile] - 1];
    return [town?.name, terrain, (tile % world.size) + ', ' + Math.floor(tile / world.size),
      'Food ' + world.food.stock[tile], 'Water ' + world.water.stock[tile]].filter(Boolean).join(' · ');
  }

  findTile(event: MouseEvent): number | null {
    const bounds = this.canvas.getBoundingClientRect(), scale = bounds.width / this.#visible;
    if (!scale) return null;
    const x = Math.floor((event.clientX - bounds.left) / scale + this.#left);
    const y = Math.floor((event.clientY - bounds.top) / scale + this.#top);
    if (x < 0 || y < 0 || x >= this.#size || y >= this.#size) return null;
    const tile = y * this.#size + x;
    return this.#terrain && !this.#terrain[tile] ? null : tile;
  }

  findPerson(event: MouseEvent, world: Snapshot): number | null {
    const bounds = this.canvas.getBoundingClientRect(), scale = bounds.width / this.#visible;
    if (!scale) return null;
    let id: number | null = null, distance = 14 * 14;
    for (const person of world.people) {
      if (person.death) continue;
      const x = (person.tile % this.#size - this.#left + .5) * scale;
      const y = (Math.floor(person.tile / this.#size) - this.#top + .5) * scale;
      if (x < 0 || y < 0 || x > bounds.width || y > bounds.height) continue;
      const sq = (event.clientX - bounds.left - x) ** 2 + (event.clientY - bounds.top - y) ** 2;
      if (sq < distance) { id = person.id; distance = sq; }
    }
    return id;
  }
}
