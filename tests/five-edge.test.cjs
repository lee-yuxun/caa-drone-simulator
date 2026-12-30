
const {test}=require('node:test');
const assert=require('node:assert/strict');
global.window=global;
global.THREE={MathUtils:{clamp:(v,a,b)=>Math.min(b,Math.max(a,v)),radToDeg:r=>r*180/Math.PI}};
require('../js/config.js');require('../js/exam.js');
const cfg=global.CAA_CONFIG, Exam=global.CAAExamSystem;
const mk=()=>new Exam(cfg,null);
function fake(){
 return {pos:{x:0,y:1.5,z:0},vel:{x:0,y:0,z:0},heading:0,speed:0,armed:true,flightMode:'ATTI',windMeanSpeed:0,currentWindSpeed:0,getHeadingDeg(){return this.heading},getGroundSpeed(){return this.speed},setArmed(v){this.armed=v},setFlightMode(m){this.flightMode=m}};
}
const set=(p,x,y,z,heading=0,speed=0)=>Object.assign(p,{pos:{x,y,z},heading,speed});
const tick=(e,p,n=1)=>{for(let i=0;i<n;i++)e.update(.1,p)};
const enter=(e,p)=>{e.selectCourse('course3');tick(e,p,10);assert.equal(e.steps[e.stepIndex].fiveEdgeHover,true);tick(e,p,55);assert.equal(e.steps[e.stepIndex].fiveEdgeLeg,1);};
test('five-edge route is Home–four corners–Home with 20m middle legs and moving slope bounds',()=>{
 const e=mk(),p=fake(); enter(e,p);
 const legs=e.steps.filter(x=>x.fiveEdgeLeg);
 assert.deepEqual(legs.map(s=>[s.x,s.alt,s.z]),[[40,20,0],[40,20,-20],[-40,20,-20],[-40,20,0],[0,1.5,0]]);
 assert.equal(e.getStepAltBounds(legs[0],{x:20,z:0}).target,10.75);
 assert.equal(e.getStepAltBounds(legs[4],{x:-20,z:0}).target,10.75);
 assert.equal(e.getStepAltBounds(legs[1],{x:40,z:-10}).target,20);
 assert.equal(e.getStepAltBounds(legs[4]).violMax,2);
});
test('correctly traversed five legs and home hover complete without landing or violations',()=>{
 const e=mk(),p=fake();enter(e,p);
 for(const leg of e.steps.filter(x=>x.fiveEdgeLeg)){
  const c=leg.corridor;
  for(let k=0;k<=40;k++){
   if(e.steps[e.stepIndex]!==leg)break;
   const t=k/40;set(p,c.ax+(c.bx-c.ax)*t,leg.fromAlt+(leg.alt-leg.fromAlt)*t,c.az+(c.bz-c.az)*t,leg.legHeading,3);tick(e,p);
  }
 }
 assert.equal(e.steps[e.stepIndex].fiveEdgeFinish,true);
 set(p,0,1.5,0,0);tick(e,p,55);
 assert.equal(e.completed,true);assert.equal(e.score,100);assert.equal(e.disqualified,false);assert.equal(e.violationCount,0);assert.equal(p.armed,true);
 assert.ok(e.segmentGrades.every(g=>g.grade!=='失格'));
});
test('cannot skip ascent at old 1.5m altitude or finish at 20m over H',()=>{
 const e=mk(),p=fake();enter(e,p);
 set(p,40,1.5,0,90,0);tick(e,p);
 assert.equal(e.steps[e.stepIndex].fiveEdgeLeg,1);
 set(p,40,20,0,90,0);tick(e,p);
 assert.equal(e.steps[e.stepIndex].fiveEdgeLeg,2);
 e.stepIndex=e.steps.findIndex(s=>s.fiveEdgeLeg===5);e.refreshStepStatus();
 set(p,0,20,0,90,0);tick(e,p);assert.equal(e.steps[e.stepIndex].fiveEdgeLeg,5);
 set(p,0,1.5,0,90,0);tick(e,p);assert.ok(e.steps[e.stepIndex].fiveEdgeFinish);
});
test('emergency training and full exam share corrected route',()=>{
 const e=mk();
 e.selectCourse('course_emerg');
 assert.ok(e.steps.some(s=>s.fiveEdgeLeg===1 && s.x===40 && s.alt===20));
 assert.ok(e.steps.some(s=>s.type==='emerg_trigger' && s.alt===20));
 e.selectCourse('full_exam');
 assert.deepEqual(e.steps.filter(s=>s.stage===4&&s.fiveEdgeLeg).map(s=>s.alt),[20,20,20,20,1.5]);
 assert.ok(e.steps.some(s=>s.stage===4&&s.fiveEdgeFinish));
});
