// Fixed ground observer lens and five-edge training references (world metres).
// Visual aids only: not flight physics, navigation controls, or exam scoring.
(function (root) {
  'use strict';
  const EYE_HEIGHT = 1.70;
  // 55° vertical on normal landscape. Keep a usable horizontal field in portrait;
  // the lens never zooms based on drone distance.
  function fovForAspect(aspect) {
    const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
    const requiredV = 2 * Math.atan(Math.tan(44 * Math.PI / 360) / a) * 180 / Math.PI;
    return Math.min(90, Math.max(55, requiredV));
  }
  function gazeAlpha(dt) {
    return 1 - Math.exp(-12 * Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0)));
  }
  function fiveEdgeReferences(points) {
    const route = ['M0','R1','R2','R3','R4','M0'].map(id => points[id]);
    const centre = {x:(points.R1.x+points.R4.x)/2,z:(points.R1.z+points.R2.z)/2};
    const posts = ['R1','R2','R3','R4'].map(id => {
      const p=points[id];
      return {id,x:p.x+0.75*Math.sign(p.x-centre.x),z:p.z,height:1.5};
    });
    const segments=route.slice(0,-1).map((a,i) => {
      const b=route[i+1],dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz);
      return {a,b,length,dx:dx/length,dz:dz/length};
    });
    // Outward ticks placed at true 2 m intervals; no extra obstacles on flight line.
    const ticks=segments.flatMap(seg=>{
      const mx=(seg.a.x+seg.b.x)/2,mz=(seg.a.z+seg.b.z)/2;
      let nx=-seg.dz,nz=seg.dx;
      if(nx*(mx-centre.x)+nz*(mz-centre.z)<0){nx=-nx;nz=-nz;}
      const items=[];
      for(let d=2;d<seg.length-0.05;d+=2){
        const x=seg.a.x+seg.dx*d,z=seg.a.z+seg.dz*d;
        items.push({x,z,nx,nz,d});
      }
      return items;
    });
    return {posts,ticks,segments};
  }
  root.CAAPilotView=Object.freeze({EYE_HEIGHT,fovForAspect,gazeAlpha,fiveEdgeReferences});
})(globalThis);
