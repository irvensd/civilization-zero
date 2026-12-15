import { zooms } from './atlas.ts';
import type { Atlas, Zoom } from './atlas.ts';
import type { Point } from './camera.ts';
import type { godTools } from './god.ts';

interface Navigation {
  atlas:Atlas;
  tools: ReturnType<typeof godTools>;
  zoom():Zoom;
  setZoom(next:Zoom):void;
  redraw():void;
  ready():boolean;
  following():boolean;
  hover(event:PointerEvent):void;
}

export function navigation({atlas,tools,zoom,setZoom,redraw,ready,following,hover}:Navigation) {
  const map=atlas.canvas;
  const mini=document.getElementById('mini')!;
  const locate=document.getElementById('locate')!;
  const hint=document.getElementById('hover-info')!;
  const touches=new Map<number,Point>();
  let drag:{start:Point;point:Point;id:number}|undefined;
  let pinch:{distance:number;scale:number;point:Point}|undefined;
  let dragged=false,miniPointer:number|undefined;
  let lastWheel=-Infinity;
  const fingers=()=>{
    const [a,b]=touches.values();
    return {x:(a[0]+b[0])/2,y:(a[1]+b[1])/2,distance:Math.max(1,Math.hypot(a[0]-b[0],a[1]-b[1]))};
  };
  function changeZoom(delta:number,x?:number,y?:number) {
    if(!ready() || pinch || tools.stroking) return;
    const next=zooms[zooms.indexOf(zoom())+delta];
    if(!next) return;
    if(x!==undefined && y!==undefined && (!following() || atlas.detached) && next!=='whole') {
      atlas.anchor(atlas.point(x,y),x,y,next);
    }
    tools.leave();
    setZoom(next);
  }
  document.getElementById('zoom-in')!.onclick=()=>changeZoom(1);
  document.getElementById('zoom-out')!.onclick=()=>changeZoom(-1);
  map.onwheel=e=>{
    e.preventDefault();
    if(!e.deltaY || performance.now()-lastWheel<90) return;
    lastWheel=performance.now();hint.hidden=true;
    changeZoom(e.deltaY<0?1:-1,e.clientX,e.clientY);
  };
  map.onpointerdown=e=>{
    if(!ready() || e.button!==0) return;
    hint.hidden=true;
    dragged=false;
    if(e.pointerType==='touch') {
      touches.set(e.pointerId,[e.clientX,e.clientY]);
      map.setPointerCapture(e.pointerId);
      if(touches.size>=2) {
        tools.abortStroke();
        drag=undefined;dragged=true;
        if(!pinch) {
          const {x,y,distance}=fingers();
          pinch={distance,scale:atlas.scale,point:atlas.point(x,y)};
        }
        return;
      }
    }
    if(tools.start(e)) { dragged=true;return; }
    if(zoom()==='whole') return;
    drag={start:[e.clientX,e.clientY],point:atlas.point(e.clientX,e.clientY),id:e.pointerId};
    map.setPointerCapture(e.pointerId);
  };
  function release(e:PointerEvent) {
    if(pinch && touches.size===2 && touches.has(e.pointerId)) {
      const {x,y}=fingers();
      atlas.anchor(pinch.point,x,y,zoom());
    }
    touches.delete(e.pointerId);
    if(pinch && touches.size<2) {
      atlas.finishPinch();
      pinch=undefined;dragged=true;
      setZoom(zoom());
    }
    if(drag?.id===e.pointerId) drag=undefined;
    if(!drag) map.classList.remove('dragging');
  }
  map.addEventListener('pointerup',release);
  map.addEventListener('pointercancel',release);
  map.addEventListener('lostpointercapture',release);
  map.onpointerleave=()=>{hint.hidden=true;tools.leave();};
  map.onpointermove=e=>{
    hint.hidden=true;
    if(!ready()) return;
    if(touches.has(e.pointerId)) touches.set(e.pointerId,[e.clientX,e.clientY]);
    if(pinch) {
      const {x,y,distance}=fingers();
      const next=atlas.pinch(pinch.point,x,y,pinch.scale*distance/pinch.distance);
      if(next!==zoom()) setZoom(next);else redraw();
      return;
    }
    if(drag && e.pointerId===drag.id) {
      if(!dragged && Math.hypot(e.clientX-drag.start[0],e.clientY-drag.start[1])<4) return;
      dragged=true;
      map.classList.add('dragging');
      atlas.camera.stop();
      atlas.anchor(drag.point,e.clientX,e.clientY,zoom(),atlas.scale);
      redraw();
      return;
    }
    if(tools.painting) { tools.move(e);return; }
    if(e.pointerType==='mouse' && !atlas.camera.moving) hover(e);
  };
  function moveMini(e:PointerEvent) {
    const box=mini.getBoundingClientRect();
    atlas.centerFraction((e.clientX-box.left)/box.width,(e.clientY-box.top)/box.height);
    redraw();
  }
  locate.onpointerdown=e=>{
    if(!ready() || e.button!==0 || tools.stroking) return;
    miniPointer=e.pointerId;
    locate.setPointerCapture(e.pointerId);
    atlas.camera.ease(300);moveMini(e);
  };
  locate.onpointermove=e=>{
    if(e.pointerId!==miniPointer || !e.buttons) return;
    atlas.camera.stop();moveMini(e);
  };
  locate.onlostpointercapture=()=>{miniPointer=undefined;};
  locate.onclick=e=>{if(!e.detail) document.getElementById('overview')!.click();};
  return {changeZoom,get dragged(){return dragged;},get pinching(){return !!pinch;}};
}
