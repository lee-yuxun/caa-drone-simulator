/**
 * 極簡 Apple / 現代航拍風格抬頭顯示器（FPV Viewfinder）與俯視雷達渲染器
 */
class HudRenderer {
  constructor(osdCanvas, pipCanvas, config) {
    this.osdCanvas = osdCanvas;
    this.osdCtx = osdCanvas.getContext('2d');
    this.pipCanvas = pipCanvas;
    this.pipCtx = pipCanvas ? pipCanvas.getContext('2d') : null;
    this.fieldCfg = config.FIELD;

    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.osdCanvas.width = Math.floor(window.innerWidth * dpr);
    this.osdCanvas.height = Math.floor(window.innerHeight * dpr);
    this.osdCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (this.pipCanvas && this.pipCtx) {
      this.pipCanvas.width = Math.floor(148 * dpr);
      this.pipCanvas.height = Math.floor(148 * dpr);
      this.pipCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  static compassLabel(deg) {
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const idx = Math.round(((deg % 360) + 360) % 360 / 45) % 8;
    return dirs[idx];
  }

  static windChineseName(deg) {
    const dirs = ['北風 N', '東北風 NE', '東風 E', '東南風 SE', '南風 S', '西南風 SW', '西風 W', '西北風 NW'];
    const idx = Math.round(((deg % 360) + 360) % 360 / 45) % 8;
    return dirs[idx];
  }

  drawFpvOsd(physics, cameraMode, fpvTiltDeg, examStatus) {
    const ctx = this.osdCtx;
    const w = window.innerWidth;
    const h = window.innerHeight;
    ctx.clearRect(0, 0, w, h);

    if (cameraMode !== 'FPV') return;

    const cx = w / 2;
    const cy = h / 2;
    const whitePrimary = 'rgba(255, 255, 255, 0.9)';
    const whiteMuted = 'rgba(255, 255, 255, 0.42)';

    ctx.save();
    ctx.strokeStyle = whitePrimary;
    ctx.fillStyle = whitePrimary;
    ctx.lineWidth = 1.25;
    ctx.font = '500 12px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 6;

    // 1. 極簡中心對焦點與輕柔水平線（無繁雜戰機格線干擾）
    ctx.save();
    ctx.translate(cx, cy);
    ctx.beginPath();
    ctx.arc(0, 0, 2.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.beginPath();
    ctx.moveTo(-18, 0); ctx.lineTo(-7, 0);
    ctx.moveTo(7, 0);   ctx.lineTo(18, 0);
    ctx.stroke();

    ctx.rotate(-physics.roll);
    const pitchDeg = THREE.MathUtils.radToDeg(-physics.pitch) - fpvTiltDeg;
    const horizonY = pitchDeg * 5.2;
    if (Math.abs(horizonY) < 150) {
      ctx.strokeStyle = whiteMuted;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-72, horizonY); ctx.lineTo(-28, horizonY);
      ctx.moveTo(28, horizonY);  ctx.lineTo(72, horizonY);
      ctx.stroke();
    }
    ctx.restore();

    // 2. 上方輕量化航向刻度
    const tapeW = 180;
    const compact = w <= 1120 || window.matchMedia?.("(pointer: coarse)").matches;
    const tapeY = compact ? Math.min(h*.44, Math.max(96,document.getElementById("task-banner").getBoundingClientRect().bottom+23)) : 92;
    const hdg = physics.getHeadingDeg();
    ctx.textAlign = 'center';
    ctx.strokeStyle = whiteMuted;
    ctx.lineWidth = 1;

    for (let offset = -45; offset <= 45; offset += 15) {
      const tickDeg = Math.round((hdg + offset) / 15) * 15;
      const delta = tickDeg - hdg;
      const tx = cx + delta * 1.9;
      if (tx < cx - tapeW / 2 || tx > cx + tapeW / 2) continue;

      const normDeg = ((tickDeg % 360) + 360) % 360;
      const isMajor = normDeg % 45 === 0;
      ctx.beginPath();
      ctx.moveTo(tx, tapeY);
      ctx.lineTo(tx, tapeY - (isMajor ? 6 : 3));
      ctx.stroke();

      if (normDeg % 90 === 0) {
        const cardinal = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[normDeg];
        ctx.fillStyle = whitePrimary;
        ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
        ctx.fillText(cardinal, tx, tapeY - 10);
      }
    }

    // 3. 左右無邊框純淨數值讀數（空速 / 高度 / 油門與風向）
    const leftX = Math.max(76,cx - Math.min(185,w*.30));
    const rightX = Math.min(w-78,cx + Math.min(185,w*.30));
    const spd = physics.getGroundSpeed();
    const alt = physics.pos.y;
    const minA = (examStatus && examStatus.altBandMin) || 0.5;
    const maxA = (examStatus && examStatus.altBandMax) || 3.0;
    const altBad = physics.armed && alt > 0.25 && (alt < minA || alt > maxA);

    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.58)';
    ctx.font = '500 10.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    ctx.fillText('SPD', leftX, cy - 8);
    ctx.fillStyle = whitePrimary;
    ctx.font = '600 16px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
    ctx.fillText(`${spd.toFixed(1)} m/s`, leftX, cy + 11);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    ctx.fillText(`THR ${Math.round(physics.motorThrottle * 100)}%`, leftX, cy + 28);

    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.58)';
    ctx.font = '500 10.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    ctx.fillText('ALT', rightX, cy - 8);
    ctx.fillStyle = altBad ? '#FF453A' : whitePrimary;
    ctx.font = '600 16px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
    ctx.fillText(`${alt.toFixed(1)} m`, rightX, cy + 11);

    // 極簡相對風向小指針
    if (physics.currentWindSpeed > 0.1) {
      ctx.save();
      ctx.translate(rightX + 10, cy + 26);
      const windPushHeading = Math.atan2(physics.currentWindVec.x, -physics.currentWindVec.z);
      ctx.rotate(windPushHeading - physics.heading);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(0, 5); ctx.lineTo(0, -5); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, -7); ctx.lineTo(-2.5, -2.5); ctx.lineTo(2.5, -2.5); ctx.closePath(); ctx.fill();
      ctx.restore();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      ctx.fillText(`${physics.currentWindSpeed.toFixed(1)} m/s`, Math.min(w-58,rightX + 22), cy + 30);
    }

    ctx.restore();
  }

  drawTopDownRadar(physics, examStatus, trailPositions, trailColors, trailCount, courseId) {
    if (!this.pipCanvas || !this.pipCtx) return;
    const ctx = this.pipCtx;
    const w = 148;
    const h = 148;

    ctx.clearRect(0, 0, w, h);

    const wideRoute = courseId === 'course3' || courseId === 'course_emerg' ||
      (courseId === 'full_exam' && examStatus && examStatus.currentStage >= 4);
    const scale = wideRoute ? 1.55 : 4.6;
    const mapX = (wx) => w / 2 + wx * scale;
    const mapZ = (wz) => (wideRoute ? 110 : 116) + wz * scale;
    if (wideRoute) {
      const R=this.fieldCfg.RECT_POINTS;
      const route=[R.M0,R.R1,R.R2,R.R3,R.R4,R.M0];
      ctx.strokeStyle='rgba(255,213,74,0.9)';ctx.lineWidth=1.5;
      ctx.beginPath();route.forEach((p,i)=>i?ctx.lineTo(mapX(p.x),mapZ(p.z)):ctx.moveTo(mapX(p.x),mapZ(p.z)));ctx.stroke();
      ctx.font='10px sans-serif';ctx.textAlign='center';ctx.fillStyle='#fff';
      for(const p of route.slice(1,5))ctx.fillText(p.id,mapX(p.x),mapZ(p.z)-5);
      ctx.font='10px sans-serif';ctx.fillText('80 × 20m · 20m',w/2,35);
    }

    // 8 字雙圓細線
    const L = this.fieldCfg.LEFT_CENTER;
    const R = this.fieldCfg.RIGHT_CENTER;
    [L, R].forEach((c) => {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(mapX(c.x), mapZ(c.z), 5 * scale, 0, Math.PI * 2); ctx.stroke();
    });

    if (courseId === 'g2_exam') {
      const g2 = this.fieldCfg.G2_POINTS;
      ctx.strokeStyle = 'rgba(48, 209, 88, 0.55)';
      ctx.beginPath();
      ctx.moveTo(mapX(g2.S1.x), mapZ(g2.S1.z));
      ctx.lineTo(mapX(g2.S2.x), mapZ(g2.S2.z));
      ctx.lineTo(mapX(g2.S3.x), mapZ(g2.S3.z));
      ctx.lineTo(mapX(g2.S4.x), mapZ(g2.S4.z));
      ctx.stroke();
    } else if (courseId === 'g3_exam') {
      const poi = this.fieldCfg.G3_POI;
      ctx.strokeStyle = 'rgba(10, 132, 255, 0.55)';
      ctx.beginPath(); ctx.arc(mapX(poi.CENTER.x), mapZ(poi.CENTER.z), poi.RADIUS * scale, 0, Math.PI * 2); ctx.stroke();
    }

    // H 點
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(mapX(0), mapZ(0), 1.0 * scale, 0, Math.PI * 2);
    ctx.stroke();

    // 歷史軌跡
    if (trailCount > 1) {
      const startIdx = Math.max(0, trailCount - 260);
      for (let i = startIdx + 1; i < trailCount; i++) {
        const i0 = (i - 1) * 3;
        const i1 = i * 3;
        ctx.strokeStyle = trailColors[i1] > 0.5 ? 'rgba(255, 69, 58, 0.8)' : 'rgba(48, 209, 88, 0.8)';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(mapX(trailPositions[i0]), mapZ(trailPositions[i0 + 2]));
        ctx.lineTo(mapX(trailPositions[i1]), mapZ(trailPositions[i1 + 2]));
        ctx.stroke();
      }
    }

    // 當前目標點
    if (examStatus && examStatus.targetMarker) {
      const tm = examStatus.targetMarker;
      ctx.strokeStyle = '#30D158';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(mapX(tm.x), mapZ(tm.z), 5.5, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 無人機箭頭
    const dx = mapX(physics.pos.x);
    const dz = mapZ(physics.pos.z);
    ctx.save();
    ctx.translate(dx, dz);
    ctx.rotate(physics.heading);
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(4.2, 4.5);
    ctx.lineTo(0, 2);
    ctx.lineTo(-4.2, 4.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

window.HudRenderer = HudRenderer;
