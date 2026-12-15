export type View = {x:number; y:number; scale:number};
export type Point = readonly [number,number];

// Screen offsets and scale use CSS pixels. Tile coordinates are independent of display density.
export function anchoredCenter(point:Point,dx:number,dy:number,scale:number):Point {
  return [point[0]-dx/scale,point[1]-dy/scale];
}

export function zoomSteps(fit:number,mobile:boolean,massive=false) {
  if(massive) {
    const street=mobile?60:76;
    return Array.from({length:6},(_,i)=>fit*(street/fit)**(i/5));
  }
  return [fit,fit*2,fit*4,fit*8,fit*16,Math.max(22*fit,mobile?60:76)];
}

export function nearestStep(steps:number[],scale:number) {
  return steps.reduce((best,s,i)=>Math.abs(Math.log(s/scale))<Math.abs(Math.log(steps[best]/scale))?i:best,0);
}

export function interpolate(from:View,to:View,fraction:number):View {
  if(fraction>=1) return to;
  if(fraction<=0) return from;
  const t=fraction*fraction*(3-2*fraction);
  // Interpolate the span in tiles so the point under the pointer stays fixed during zoom.
  const span=(1-t)/from.scale+t/to.scale;
  // Pull back briefly on long journeys instead of racing past dozens of houses at street scale.
  const distance=Math.hypot(to.x-from.x,to.y-from.y);
  const pullback=Math.max(0,distance/500-1/Math.min(from.scale,to.scale));
  return {x:from.x+(to.x-from.x)*t,y:from.y+(to.y-from.y)*t,scale:1/(span+4*t*(1-t)*pullback)};
}

export class Camera {
  view?:View;
  #transition?:{from:View;start:number;duration:number};
  get moving() {return !!this.#transition;}
  ease(duration=210) {
    if(this.view) this.#transition={from:this.view,start:performance.now(),duration};
  }
  stop() {this.#transition=undefined;}
  resolve(goal:View,time:number,instant:boolean) {
    const move=this.#transition;
    if(instant || !move || time>=move.start+move.duration) {
      this.stop();
      return this.view=goal;
    }
    return this.view=interpolate(move.from,goal,(time-move.start)/move.duration);
  }
}
