const {test}=require('node:test');
const assert=require('node:assert/strict');
global.window=global;
require('../js/config.js');
require('../js/exam.js');
const rule=global.CAAExamSystem.prototype.isGpsLockedByExam;
test('formal exams keep the existing GPS restriction; single courses permit GPS practice',()=>{
 for(const [level,cfg] of Object.entries(global.CAA_CONFIG.LEVELS)){
  for(const course of cfg.courses){
   const formal=['full_exam','g1_exam','g2_exam','g3_exam'].includes(course.value);
   assert.equal(rule.call({courseId:course.value,getLevelCfg:()=>cfg}),formal&&!cfg.allowGpsInExam,level+' '+course.value);
  }
 }
});

test('zero wind disables gust and barometer drift; random direction turns smoothly',()=>{
 class Vec {constructor(x=0,y=0,z=0){this.set(x,y,z)}set(x,y,z){Object.assign(this,{x,y,z});return this}}
 global.THREE={Vector3:Vec,Quaternion:class{setFromEuler(){}},Euler:class{set(){}},MathUtils:{degToRad:d=>d*Math.PI/180,clamp:(v,a,b)=>Math.min(b,Math.max(a,v))}};
 require('../js/physics.js');
 const p=new global.DronePhysics(global.CAA_CONFIG);
 assert.equal(p.windMeanSpeed,0);
 for(let i=0;i<300;i++)p.updateEnvironment(1/60);
 assert.equal(p.currentWindSpeed,0);assert.equal(p.currentWindVec.y,0);assert.equal(p.baroDrift,0);
 p.windMeanSpeed=4;p.setRandomWindDirection(true);p.windFromDeg=359;p.randomWindTarget=10;p.randomWindRemaining=10;
 p.updateEnvironment(.5);assert.equal(p.windFromDeg,5);assert.ok(p.currentWindSpeed>0);
 p.setRandomWindDirection(false);p.windFromDeg=180;p.updateEnvironment(1);
 assert.equal(p.windFromDeg,180);
 p.windMeanSpeed=0;p.updateEnvironment(1);
 assert.equal(p.currentWindSpeed,0);assert.equal(p.currentWindVec.y,0);assert.equal(p.baroDrift,0);
});
