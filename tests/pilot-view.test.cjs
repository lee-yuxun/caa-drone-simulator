const {test}=require('node:test');
const assert=require('node:assert/strict');
global.window=global;
require('../js/config.js');require('../js/pilot-view.js');
const view=global.CAAPilotView;
const points=global.CAA_CONFIG.FIELD.RECT_POINTS;
test('eye height and fixed focal length depend only on viewport aspect',()=>{
 assert.equal(global.CAA_CONFIG.FIELD.PILOT_EYE_HEIGHT,1.7);
 assert.equal(view.EYE_HEIGHT,1.7);
 assert.equal(view.fovForAspect(16/9),55);
 assert.equal(view.fovForAspect(4/3),55);
 const mobile=view.fovForAspect(390/844);
 assert.ok(mobile>55&&mobile<=90);
 assert.equal(view.fovForAspect(390/844),mobile);
 assert.equal(view.gazeAlpha(0),0);
 assert.ok(view.gazeAlpha(1/60)>0&&view.gazeAlpha(1/60)<1);
});
test('five sides preserve configured coordinates and use true metre ticks',()=>{
 const {posts,ticks,segments}=view.fiveEdgeReferences(points);
 assert.deepEqual(segments.map(s=>s.length),[40,20,80,20,40]);
 assert.equal(posts.length,4);
 assert.ok(posts.every(p=>Math.abs(p.x)>40&&p.height===1.5&&(p.z===0||p.z===-20)));
 assert.ok(ticks.every(t=>t.d%2===0&&Math.abs(Math.hypot(t.nx,t.nz)-1)<1e-8));
 assert.ok(ticks.some(t=>t.d===14));
 assert.equal(segments[0].a,points.M0);
 assert.equal(segments.at(-1).b,points.M0);
});
