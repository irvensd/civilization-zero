import type { Snapshot } from './protocol.ts';

export type Layer = 'people' | 'faiths' | 'food' | 'water';
export type Zoom = 'whole' | 'close' | 'closer';
/** How many tiles across the map is shown at each zoom. */
export const zoomArea = (size: number, zoom: Zoom) => zoom === 'whole' ? size : zoom === 'close' ? Math.ceil(size / 3) : Math.ceil(size / 6);
const colors = ['#163236', '#998761', '#768255', '#3e654f', '#807d77'];
const faithColors = ['#f4a3a3', '#a3c9f4', '#b7e6a1', '#e7c3f4', '#f4d9a3', '#9fe6d6', '#f49fc4', '#c9c9f4', '#e6b08a', '#a1d4f4'];

export class Atlas {
  readonly #land = document.createElement('canvas');
  readonly #ctx: CanvasRenderingContext2D;
  #terrain: Uint8Array | null = null;
  #left = 0;
  #top = 0;
  #visible = 0;
  #size = 0;

  constructor(readonly canvas: HTMLCanvasElement) { this.#ctx = canvas.getContext('2d')!; }

  draw(world: Snapshot, layer: Layer, following: number | null, place: number | null, trails: ReadonlyMap<number, number[]> = new Map(), zoom: Zoom = 'close') {
    const size = world.size;
    if (world.terrain) {
      this.#terrain = world.terrain;
      this.#land.width = this.#land.height = size;
      const base = this.#land.getContext('2d')!;
      for (let tile = 0; tile < world.terrain.length; tile++) {
        const x = tile % size, y = Math.floor(tile / size), land = world.terrain[tile];
        base.fillStyle = colors[land];
        base.fillRect(x, y, 1, 1);
        if (land) {
          base.fillStyle = ['#ffffff12', '#00000021', '#0000000a'][(Math.imul(tile, 0x9e3779b1) >>> 28) % 3];
          base.fillRect(x, y, 1, 1);
        }
      }
    }
    const subject = following === null ? undefined : world.people[following - 1];
    // Zooming keeps the followed person or news spot in the middle; otherwise the island's middle.
    const focus = subject?.tile ?? place;
    const area = Math.min(size, zoomArea(size, zoom));
    const anchor = area >= size ? null : focus ?? Math.floor((size * size - 1) / 2);
    this.#size = size;
    this.#visible = area;
    this.#left = anchor === null ? 0 : Math.max(0, Math.min(size - area, anchor % size - Math.floor(area / 2)));
    this.#top = anchor === null ? 0 : Math.max(0, Math.min(size - area, Math.floor(anchor / size) - Math.floor(area / 2)));
    const { width, height } = this.canvas;
    const unit = width / area, ctx = this.#ctx;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.#land, this.#left, this.#top, area, area, 0, 0, width, height);
    const at = (tile: number) => [(tile % size - this.#left + .5) * unit, (Math.floor(tile / size) - this.#top + .5) * unit] as const;
    const field = layer === 'food' ? world.food : world.water;
    if (layer !== 'faiths') for (let y = this.#top; y < this.#top + area; y++) for (let x = this.#left; x < this.#left + area; x++) {
      const tile = y * size + x, cap = field.capacity[tile];
      if (!cap) continue;
      const stock = field.stock[tile], left = (x - this.#left) * unit, top = (y - this.#top) * unit;
      ctx.fillStyle = layer === 'people' ? '#58c1cb' : stock === 0 ? '#ff674d' : stock * 3 <= cap ? '#ffaf6a' : layer === 'food' ? '#9ddd7f' : '#64deee';
      const inset = layer === 'people' ? unit / 4 : Math.min(1, unit / 5);
      ctx.fillRect(left + inset, top + inset, unit - inset * 2, unit - inset * 2);
    }
    for (const site of world.shelters) {
      const [x, y] = at(site.tile);
      ctx.beginPath(); ctx.moveTo(x, y - 6); ctx.lineTo(x + 6, y - .5); ctx.lineTo(x + 4, y - .5);
      ctx.lineTo(x + 4, y + 5); ctx.lineTo(x - 4, y + 5); ctx.lineTo(x - 4, y - .5); ctx.lineTo(x - 6, y - .5); ctx.closePath();
      ctx.fillStyle = site.completed === null ? '#958eab' : '#efc4ff'; ctx.fill();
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
    for (const [tile] of world.game) {
      const [x, y] = at(tile);
      circle(x + unit / 3, y - unit / 3, Math.max(1.2, unit / 7), '#93e08a');
    }
    for (const government of world.governments) {
      const [x, y] = at(government.tile);
      ctx.strokeStyle = government.law === 'provision' ? '#a8e6a166' : '#f0d48a66'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(x, y - .5, unit * 3, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = government.law === 'provision' ? '#a8e6a1' : '#f0d48a'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y - .5, 9, 0, Math.PI * 2); ctx.stroke();
      // The settlement's name sits beside its ring, so a glance at the map says who lives where.
      if (unit >= 2.5) {
        const [x, y] = at(government.tile);
        if (x < 0 || y < 0 || x > width + 120 || y > height) continue;
        ctx.font = '600 11px ui-monospace, SFMono-Regular, monospace';
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 3; ctx.strokeStyle = '#0b1618cc'; ctx.strokeText(government.name, x + 13, y - .5);
        ctx.fillStyle = '#f4e7c9'; ctx.fillText(government.name, x + 13, y - .5);
      }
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
      const fill = layer === 'faiths'
        ? (person.religion === null ? '#8f9a92' : faithColors[(person.religion - 1) % faithColors.length])
        : person.sick ? '#c9f27f' : layer === 'people' ? '#ffc67a' : '#fff0d2';
      circle(x, y, anchor === null ? 2.3 : 3.5, fill);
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
    // Evening and night fall over the island; the map keeps its detail but the light changes.
    const hour = world.summary.hour;
    if (hour >= 20 || hour < 5) { ctx.fillStyle = '#0a143066'; ctx.fillRect(0, 0, width, height); }
    else if (hour < 7 || hour >= 18) { ctx.fillStyle = '#ffab5a1a'; ctx.fillRect(0, 0, width, height); }
    // Looking back through the log dims the whole map, so a past day never reads as today.
    if (world.viewing !== null) { ctx.fillStyle = '#2a1a3a55'; ctx.fillRect(0, 0, width, height); }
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
