const {test,before}=require('node:test');
const assert=require('node:assert/strict');
let Physics,cfg;
before(async()=>{
  global.THREE=await import('three');
  global.window=global;
  require('../js/config.js');require('../js/physics.js');
  Physics=global.DronePhysics;cfg=global.CAA_CONFIG;
});
const neutral={throttle:0,yaw:0,pitch:0,roll:0,throttleType:'center'};
function hover(fps,mode,wind,seconds=30){
  const p=new Physics(cfg);
  p.pos.y=5;p.setFlightMode(mode);p.setArmed(true);
  p.windMeanSpeed=wind;p.windFromDeg=90;
  let drift=0,alt=0;
  for(let i=0;i<fps*seconds;i++){
    p.step(1/fps,neutral);
    drift=Math.max(drift,Math.hypot(p.pos.x,p.pos.z));
    alt=Math.max(alt,Math.abs(p.pos.y-5));
  }
  return {p,drift,alt};
}
test('GPS holds in wind, ATTI retains natural drift',()=>{
  const calm=hover(60,'GPS',0), wind=hover(60,'GPS',4), strong=hover(60,'GPS',7);
  assert.ok(calm.drift<0.01);
  assert.ok(wind.drift<0.65, '4 m/s drift '+wind.drift);
  assert.ok(strong.drift<2, '7 m/s drift '+strong.drift);
  assert.ok(wind.alt<0.15);
  assert.ok(hover(60,'ATTI',4,5).drift>8);
});
test('control integration is consistent across display refresh rates',()=>{
  const runs=[30,60,120].map(f=>hover(f,'GPS',4));
  for(const r of runs)assert.ok(r.p.pos.distanceTo(runs[0].p.pos)<0.015);
});
test('GPS brakes after stick release; field boundary does not retain outward speed',()=>{
  const p=new Physics(cfg);p.pos.y=5;p.setFlightMode('GPS');p.setArmed(true);
  for(let i=0;i<120;i++)p.step(1/60,{...neutral,pitch:0.6});
  assert.ok(p.pos.z<-2);
  for(let i=0;i<600;i++)p.step(1/60,neutral);
  assert.ok(p.getGroundSpeed()<0.08);
  p.setFlightMode('ATTI');p.pos.x=65;p.vel.x=10;
  p.step(1/60,neutral);assert.ok(p.pos.x<=65 && p.vel.x<=0);
});
test('gust onset is smooth and zero wind is exactly still',()=>{
  const p=new Physics(cfg);p.windMeanSpeed=5;p.windFromDeg=0;
  p.updateEnvironment(1/120);
  assert.ok(p.gustState.length()<0.12);
  p.windMeanSpeed=0;p.updateEnvironment(1/120);
  assert.equal(p.currentWindSpeed,0);assert.equal(p.currentWindVec.y,0);
});
test('procedural detail is repeatable and seamless in longitude',()=>{
  require('../js/scene-detail.js');const d=global.CAASceneDetail;
  assert.equal(d.random(42)(),d.random(42)());
  for(const v of [0,.17,.5,.92])assert.ok(Math.abs(d.cloudDensity(0,v)-d.cloudDensity(1,v))<1e-9);
});
