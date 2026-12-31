// Deterministic, tileable procedural detail. No external textures or licensed game assets.
(function (root) {
  'use strict';
  function random(seed) {
    let state = seed >>> 0;
    return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
  }
  const smooth = t => t*t*(3-2*t);
  function hash(x,y,seed) {
    let h = Math.imul(x ^ seed, 374761393) ^ Math.imul(y, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  }
  function noise(x,y,period,seed=1) {
    const ix=Math.floor(x), iy=Math.floor(y), fx=smooth(x-ix), fy=smooth(y-iy);
    const wrap=n=>((n%period)+period)%period;
    const a=hash(wrap(ix),wrap(iy),seed), b=hash(wrap(ix+1),wrap(iy),seed);
    const c=hash(wrap(ix),wrap(iy+1),seed), d=hash(wrap(ix+1),wrap(iy+1),seed);
    return (a+(b-a)*fx)*(1-fy)+(c+(d-c)*fx)*fy;
  }
  function cloudDensity(u,v) {
    const n=0.56*noise(u*8,v*8,8,41)+0.29*noise(u*16,v*16,16,73)+0.15*noise(u*32,v*32,32,19);
    return smooth(Math.max(0,Math.min(1,(n-0.48)/0.35)));
  }
  root.CAASceneDetail=Object.freeze({random,noise,cloudDensity});
})(globalThis);
