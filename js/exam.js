/**
 * 台灣民航局（CAA）AC 107-005D 無人多旋翼機術科測驗引導、重大違失一票否決與逐段評等引擎
 * 涵蓋：
 *  - 定點四面停懸、側面懸停及前進後退、8 字水平圓、高度保持五邊飛行、緊急處置（突發緊急返航）
 *  - 高級 G1（10m 夜航儀表）、G2（3m 農噴投擲）、G3（8m POI 興趣點環繞）與全流程連貫模擬考
 *  - 四大重大違失直接淘汰（飛越後方安全線、碰撞角錐、中途觸地、機頭偏差 >60° 逾 1 秒）與逐段誤差評等
 */
class CAAExamSystem {
  constructor(config, audio, callbacks = {}) {
    this.cfg = config;
    this.fieldCfg = config.FIELD;
    this.examCfg = config.EXAM;
    this.levelsCfg = config.LEVELS;
    this.audio = audio;
    this.callbacks = callbacks;

    this.levelId = 'pro';
    this.courseId = 'course1';
    this.steps = [];
    this.stepIndex = 0;

    this.remainingSec = this.examCfg.DURATION_SEC;
    this.timerRunning = false;
    this.elapsedCourseSec = 0;

    this.hoverTimer = 0;
    this.lastWholeHoverSec = 0;
    this.headingDevTimer = 0;
    this.fig8StallTimer = 0;
    this.calloutTimer = 0;
    this.calloutText = '';

    this.score = 100;
    this.violationCount = 0;
    this.violationCooldown = 0;
    this.completed = false;
    this.disqualified = false;
    this.currentStage = 1;
    this.totalStages = 1;
    this.payloadDropped = false;

    this.stageStats = {};
    this.segmentGrades = [];
    this.curSegMetrics = this.createEmptySegMetrics();

    this.status = {
      isCompliant: true,
      violationText: '',
      windSafetyAlert: false,
      windSafetyText: '',
      hoverProgress: 0,
      hoverRequired: 0,
      hoverRemainSec: 0,
      stepBadge: '',
      stepTitle: '',
      stepDesc: '',
      calloutText: '',
      targetMarker: null,
      lateralError: 0,
      isFullExam: false,
      currentStage: 1,
      totalStages: 1,
      isSpraying: false,
      payloadDropped: false,
      altBandMin: 0.5,
      altBandMax: 3.0
    };

    this.selectCourse('course1');
  }

  createEmptySegMetrics() {
    return { maxLatErr: 0, maxAltErr: 0, violations: 0, stalled: false };
  }

  createStageStatsForLevel() {
    const isPro = this.levelId === 'pro';
    const stats = {
      1: { name: '定點起降與四面停懸', violations: 0, timeSec: 0, done: false },
      2: { name: '側面懸停及前進後退', violations: 0, timeSec: 0, done: false },
      3: { name: '8 字水平圓',         violations: 0, timeSec: 0, done: false },
      4: { name: '高度保持五邊飛行',   violations: 0, timeSec: 0, done: false }
    };
    if (isPro) {
      stats[5] = { name: '緊急處置：突發返航', violations: 0, timeSec: 0, done: false };
    }
    return stats;
  }

  getLevelCfg() {
    return this.levelsCfg[this.levelId] || this.levelsCfg.pro;
  }

  setLevel(levelId) {
    if (!this.levelsCfg[levelId]) return;
    this.levelId = levelId;
    this.steps = this.buildCourseSteps(this.courseId);
    this.resetExamState();
  }

  static angleDiffDeg(a, b) {
    const d = ((a - b + 540) % 360) - 180;
    return Math.abs(d);
  }

  static distPointToSegment2D(px, pz, ax, az, bx, bz) {
    const vx = bx - ax;
    const vz = bz - az;
    const wx = px - ax;
    const wz = pz - az;
    const lenSq = vx * vx + vz * vz;
    if (lenSq < 1e-6) return Math.hypot(px - ax, pz - az);
    const t = THREE.MathUtils.clamp((wx * vx + wz * vz) / lenSq, 0, 1);
    return Math.hypot(px - (ax + t * vx), pz - (az + t * vz));
  }

  selectCourse(courseId) {
    this.courseId = courseId;
    this.steps = this.buildCourseSteps(courseId);
    this.resetExamState();
  }

  triggerCallout(text, duration = 2.5) {
    this.calloutText = text;
    this.calloutTimer = duration;
  }

  resetExamState() {
    this.stepIndex = 0;
    this.remainingSec = this.examCfg.DURATION_SEC;
    this.timerRunning = false;
    this.elapsedCourseSec = 0;
    this.hoverTimer = 0;
    this.lastWholeHoverSec = 0;
    this.headingDevTimer = 0;
    this.fig8StallTimer = 0;
    this.calloutTimer = 0;
    this.calloutText = '';
    this.score = 100;
    this.violationCount = 0;
    this.violationCooldown = 0;
    this.completed = false;
    this.disqualified = false;
    this.currentStage = 1;
    this.payloadDropped = false;
    this.stageStats = this.createStageStatsForLevel();
    this.totalStages = Object.keys(this.stageStats).length;
    this.segmentGrades = [];
    this.curSegMetrics = this.createEmptySegMetrics();
    this.refreshStepStatus();
  }

  getStepAltBounds(step) {
    const target = (step && step.alt > 0.5) ? step.alt : 1.5;
    if (target >= 9.5) {
      return { target: 10.0, idealMin: 8.6, idealMax: 11.4, violMin: 7.2, violMax: 13.2 };
    }
    if (target >= 7.0) {
      return { target: 8.0, idealMin: 6.8, idealMax: 9.2, violMin: 5.8, violMax: 10.8 };
    }
    if (target >= 2.6) {
      return { target: 3.0, idealMin: 2.3, idealMax: 3.7, violMin: 1.8, violMax: 4.6 };
    }
    const strict = this.levelId === 'pro';
    return {
      target: 1.5,
      idealMin: 1.0,
      idealMax: 2.0,
      violMin: strict ? 0.6 : 0.5,
      violMax: strict ? 2.8 : 3.0
    };
  }

  buildSubjectSteps(subjectKey, isPartOfFullExam = false, stageNum = 1, isFinalStage = true) {
    const H = this.fieldCfg.H_POS;
    const C = this.fieldCfg.CONES;
    const R = this.fieldCfg.RECT_POINTS;
    const G1 = this.fieldCfg.G1_POINTS;
    const G2 = this.fieldCfg.G2_POINTS;
    const G3 = this.fieldCfg.G3_POI;
    const lv = this.getLevelCfg();

    const makeLandingStep = (titlePrefix) => {
      if (isPartOfFullExam && !isFinalStage) {
        return {
          type: 'stage_land', stage: stageNum,
          title: `${titlePrefix}檢核降落回 H 點`,
          desc: '平穩觸地完成本科檢核，接著直接推油門起飛進入下一科目',
          x: H.x, z: H.z, alt: 0.0, radius: lv.landRadius, phase: 'landing'
        };
      }
      return {
        type: 'land', stage: stageNum,
        title: '定點降落於 H 點圓圈內',
        desc: '對準 H 點白色圓圈平穩下降觸地，口誦「結束」完成測驗',
        x: H.x, z: H.z, alt: 0.0, radius: lv.landRadius, phase: 'landing'
      };
    };

    // --- 高級 G1：10m 視距外 / 夜航儀表導引任務 ---
    if (subjectKey === 'g1_exam') {
      return [
        {
          type: 'takeoff', stage: 1,
          title: 'G1 起飛至 10m 任務高度',
          desc: '口誦「3、2、1、Go」，以 ATTI 配合 OSD 爬升至 10m',
          x: H.x, z: H.z, alt: G1.ALT, phase: 'takeoff'
        },
        {
          type: 'hover', stage: 1,
          title: 'G1 儀表定點：10m 停懸 3 秒',
          desc: '保持機頭朝北，依靠儀表於 H 點上方 10m 停懸 3 秒',
          x: H.x, z: H.z, alt: G1.ALT, heading: 0, headingTol: 28, duration: 3.0, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1,
          title: '儀表導引 (1/3)：飛越航點 N1',
          desc: '維持 10m 高度穿越東北方光門 N1 (+10, -12)',
          x: G1.W1.x, z: G1.W1.z, alt: G1.ALT, radius: 2.1,
          corridor: { mode: 'seg', ax: 0, az: 0, bx: G1.W1.x, bz: G1.W1.z }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1,
          title: '儀表導引 (2/3)：飛越遠端點 N2',
          desc: '飛往北端航點 N2 (0, -20)，維持 10m 穩定高度',
          x: G1.W2.x, z: G1.W2.z, alt: G1.ALT, radius: 2.1,
          corridor: { mode: 'seg', ax: G1.W1.x, az: G1.W1.z, bx: G1.W2.x, bz: G1.W2.z }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1,
          title: '儀表導引 (3/3)：飛越返場點 N3',
          desc: '飛往西側航點 N3 (-10, -12) 切入返場線',
          x: G1.W3.x, z: G1.W3.z, alt: G1.ALT, radius: 2.1,
          corridor: { mode: 'seg', ax: G1.W2.x, az: G1.W2.z, bx: G1.W3.x, bz: G1.W3.z }, phase: 'cruise'
        },
        {
          type: 'hover', stage: 1,
          title: 'G1 返場對正：H 點 10m 停懸 3 秒',
          desc: '返回 H 點正上方 10m 停懸 3 秒準備下降',
          x: H.x, z: H.z, alt: G1.ALT, heading: 0, headingTol: 35, duration: 3.0,
          corridor: { mode: 'seg', ax: G1.W3.x, az: G1.W3.z, bx: 0, bz: 0 }, phase: 'cruise'
        },
        makeLandingStep('G1')
      ];
    }

    // --- 高級 G2：3m 農噴柵格與定點投擲任務 ---
    if (subjectKey === 'g2_exam') {
      return [
        {
          type: 'takeoff', stage: 1,
          title: 'G2 起飛至 3.0m 農噴高度',
          desc: '爬升至 3.0m 作業高度',
          x: H.x, z: H.z, alt: G2.ALT, phase: 'takeoff'
        },
        {
          type: 'waypoint', stage: 1,
          title: '進入農噴起點 S1 (+6, -3.5)',
          desc: '維持 3.0m 高度飛抵右側噴灑起點 S1',
          x: G2.S1.x, z: G2.S1.z, alt: G2.ALT, radius: 1.5,
          corridor: { mode: 'seg', ax: 0, az: 0, bx: G2.S1.x, bz: G2.S1.z }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1, spraying: true,
          title: '第一道噴灑：S1 → S2 (+6, -16)',
          desc: '保持 3m 等高直線北飛噴灑至 S2',
          x: G2.S2.x, z: G2.S2.z, alt: G2.ALT, radius: 1.5,
          corridor: { mode: 'seg', ax: G2.S1.x, az: G2.S1.z, bx: G2.S2.x, bz: G2.S2.z }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1, spraying: false,
          title: '4m 行距換行：S2 → S3 (+2, -16)',
          desc: '暫停噴灑，橫移 4 公尺切換至第二道 S3',
          x: G2.S3.x, z: G2.S3.z, alt: G2.ALT, radius: 1.5,
          corridor: { mode: 'seg', ax: G2.S2.x, az: G2.S2.z, bx: G2.S3.x, bz: G2.S3.z }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1, spraying: true,
          title: '第二道噴灑：S3 → S4 (+2, -4.5)',
          desc: '開啟噴灑水霧，沿第二道南飛至 S4',
          x: G2.S4.x, z: G2.S4.z, alt: G2.ALT, radius: 1.5,
          corridor: { mode: 'seg', ax: G2.S3.x, az: G2.S3.z, bx: G2.S4.x, bz: G2.S4.z }, phase: 'cruise'
        },
        {
          type: 'hover', stage: 1, dropOnComplete: true,
          title: '定點投擲：標靶上方 3m 停懸 5 秒',
          desc: '於左側投擲圓靶 (-6.5, -10) 正上方 3m 停懸 5 秒投放',
          x: G2.DROP.x, z: G2.DROP.z, alt: G2.ALT, heading: 0, headingTol: 180, duration: 5.0,
          corridor: { mode: 'seg', ax: G2.S4.x, az: G2.S4.z, bx: G2.DROP.x, bz: G2.DROP.z }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1,
          title: '投擲完成返場：返回 H 點上方',
          desc: '保持 3m 高度返航至 H 點正上方',
          x: H.x, z: H.z, alt: G2.ALT, radius: 1.5,
          corridor: { mode: 'seg', ax: G2.DROP.x, az: G2.DROP.z, bx: 0, bz: 0 }, phase: 'cruise'
        },
        makeLandingStep('G2')
      ];
    }

    // --- 高級 G3：8m 人群上空 / 興趣點 POI 機頭朝心環繞 ---
    if (subjectKey === 'g3_exam') {
      const poiCorridor = { mode: 'poi', cx: G3.CENTER.x, cz: G3.CENTER.z, r: G3.RADIUS };
      return [
        {
          type: 'takeoff', stage: 1,
          title: 'G3 起飛至 8.0m 安全高度',
          desc: '以 ATTI 模式爬升至 8m',
          x: H.x, z: H.z, alt: G3.ALT, phase: 'takeoff'
        },
        {
          type: 'hover', stage: 1,
          title: '切入興趣點軌道：南側點停懸 3 秒',
          desc: '於 (0, -4) 高度 8m 對準中央興趣點停懸 3 秒',
          x: G3.SOUTH.x, z: G3.SOUTH.z, alt: G3.ALT, heading: 0, headingTol: 26, duration: 3.0,
          corridor: { mode: 'seg', ax: 0, az: 0, bx: G3.SOUTH.x, bz: G3.SOUTH.z }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1,
          title: 'POI 鎖心環繞 (1/4)：飛往西側點',
          desc: '左橫滾配右偏航，保持鏡頭對準中央目標台',
          x: G3.WEST.x, z: G3.WEST.z, alt: G3.ALT, radius: 1.9,
          corridor: poiCorridor, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1,
          title: 'POI 鎖心環繞 (2/4)：飛往北側點',
          desc: '機頭持續朝向圓心（朝南 180°）',
          x: G3.NORTH.x, z: G3.NORTH.z, alt: G3.ALT, radius: 1.9,
          corridor: poiCorridor, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1,
          title: 'POI 鎖心環繞 (3/4)：飛往東側點',
          desc: '機頭持續朝向圓心（朝西 270°）',
          x: G3.EAST.x, z: G3.EAST.z, alt: G3.ALT, radius: 1.9,
          corridor: poiCorridor, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1,
          title: 'POI 鎖心環繞 (4/4)：返回南側點完成 360°',
          desc: '回到南側起點完成完整一圈環繞拍攝',
          x: G3.SOUTH.x, z: G3.SOUTH.z, alt: G3.ALT, radius: 1.9,
          corridor: poiCorridor, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1,
          title: 'G3 返場：退回 H 點上方 (8m)',
          desc: '保持 8m 返航至 H 點上方準備下降',
          x: H.x, z: H.z, alt: G3.ALT, radius: 1.8,
          corridor: { mode: 'seg', ax: G3.SOUTH.x, az: G3.SOUTH.z, bx: 0, bz: 0 }, phase: 'cruise'
        },
        makeLandingStep('G3')
      ];
    }

    // --- 基本級必考：側面懸停及前進後退 (AC 107-005D) ---
    if (subjectKey === 'course_side') {
      return [
        {
          type: 'takeoff', stage: stageNum,
          title: isPartOfFullExam ? '第二科起飛：側面懸停及進退' : '自 H 點起飛至 1 ~ 2 公尺',
          desc: '爬升至 1.0~2.0m 高度穩定停懸',
          x: H.x, z: H.z, alt: 1.5, phase: 'takeoff'
        },
        {
          type: 'hover', stage: stageNum,
          title: '轉向側面（090° 東）停懸 2 秒',
          desc: '原地轉機頭朝右（090° 東），呈現側面姿態穩定 2 秒',
          x: H.x, z: H.z, alt: 1.5, heading: 90, duration: 2.0, phase: 'cruise'
        },
        {
          type: 'hover', stage: stageNum, fixedHeading: 90,
          title: '側面移動至左前 P3 (-5, -3) 停懸 5 秒',
          desc: '保持機頭朝東（偏差勿逾 60°），側飛至 P3 上方停懸滿 5 秒',
          x: C.P3.x, z: C.P3.z, alt: 1.5, heading: 90, duration: 5.0,
          corridor: { mode: 'seg', ax: 0, az: 0, bx: C.P3.x, bz: C.P3.z, loose: true }, phase: 'cruise'
        },
        {
          type: 'hover', stage: stageNum, fixedHeading: 90,
          title: '側面移動至右前 P7 (+5, -3) 停懸 5 秒',
          desc: '保持機頭朝東，沿 P3↔P7 白線側向直飛至 P7 停懸滿 5 秒',
          x: C.P7.x, z: C.P7.z, alt: 1.5, heading: 90, duration: 5.0,
          corridor: { mode: 'seg', ax: C.P3.x, az: C.P3.z, bx: C.P7.x, bz: C.P7.z, loose: true }, phase: 'cruise'
        },
        {
          type: 'hover', stage: stageNum, fixedHeading: 90,
          title: '側面返回 H 點上方並回正（000° 北）',
          desc: '側飛返回 H 點上方後，將機頭轉回正北（000°）停懸 1.5 秒',
          x: H.x, z: H.z, alt: 1.5, heading: 0, duration: 1.5,
          corridor: { mode: 'seg', ax: C.P7.x, az: C.P7.z, bx: 0, bz: 0, loose: true }, phase: 'cruise'
        },
        makeLandingStep('側面懸停進退')
      ];
    }

    // --- 基本級必考：緊急處置程序（五邊突發緊急返航迫降） ---
    if (subjectKey === 'course_emerg') {
      return [
        {
          type: 'takeoff', stage: stageNum,
          title: isPartOfFullExam ? '第五科起飛：五邊航線與緊急處置' : '起飛至 1 ~ 2 公尺進入五邊航線',
          desc: '爬升至 1.0~2.0m 準備進入五邊飛行（途中將隨機觸發緊急狀況）',
          x: H.x, z: H.z, alt: 1.5, phase: 'takeoff'
        },
        {
          type: 'waypoint', stage: stageNum,
          title: '五邊進場：H → M0 (0, -3)',
          desc: '前飛進入 P3↔P7 延伸線中心點 M0',
          x: R.M0.x, z: R.M0.z, alt: 1.5, radius: 1.4,
          corridor: { mode: 'seg', ax: 0, az: 0, bx: R.M0.x, bz: R.M0.z }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: stageNum,
          title: '五邊第一邊：M0 → R1 (+8, -3)',
          desc: '沿 P3↔P7 延伸白線向右橫越飛往 R1',
          x: R.R1.x, z: R.R1.z, alt: 1.5, radius: 1.45,
          corridor: { mode: 'seg', ax: R.M0.x, az: R.M0.z, bx: R.R1.x, bz: R.R1.z }, phase: 'cruise'
        },
        {
          type: 'emerg_trigger', stage: stageNum,
          title: '五邊第二邊巡航：R1 → R2',
          desc: '沿東側航道穩定北上巡航',
          x: 8.0, z: -10.5, alt: 1.5, radius: 2.0,
          corridor: { mode: 'seg', ax: R.R1.x, az: R.R1.z, bx: R.R2.x, bz: R.R2.z }, phase: 'cruise'
        },
        {
          type: 'emerg_react', stage: stageNum,
          title: '突發狀況：緊急返航！（3 秒內減速穩住機身）',
          desc: '口誦「3、2、1、Go」！立即收緩油門/推桿穩住姿態確認高度位置',
          x: 8.0, z: -10.5, alt: 1.5, reactLimit: 3.5, phase: 'cruise'
        },
        {
          type: 'emerg_land', stage: stageNum,
          title: '緊急迫降：降落於 8 字內圈或 H 起降點',
          desc: '自主判斷高度與安全路線，直接迫降於 8 字左/右內圈（半徑 3m）或 H 圈內！',
          x: 5.0, z: -8.0, alt: 0.0, phase: 'landing'
        }
      ];
    }

    // --- 基本級科目一：定點起降與四面停懸 ---
    if (subjectKey === 'course1') {
      return [
        {
          type: 'takeoff', stage: stageNum,
          title: '自 H 點起飛至 1 ~ 2 公尺',
          desc: '按 Space 啟動，輕推 W 起飛穩定於 H 點上方 1.0~2.0m',
          x: H.x, z: H.z, alt: 1.5, phase: 'takeoff'
        },
        {
          type: 'hover', stage: stageNum,
          title: '機頭朝外（000° 北）停懸 5 秒',
          desc: '保持高度 1~2m 與 H 點上方定點停懸 5 秒',
          x: H.x, z: H.z, alt: 1.5, heading: 0, duration: 5.0, phase: 'cruise'
        },
        {
          type: 'hover', stage: stageNum,
          title: '順時針 90° 右側停懸（090° 東）5 秒',
          desc: '按 D 順時針轉 90° 朝東，維持定點停懸 5 秒',
          x: H.x, z: H.z, alt: 1.5, heading: 90, duration: 5.0, phase: 'cruise'
        },
        {
          type: 'hover', stage: stageNum,
          title: '順時針 180° 對向停懸（180° 南）5 秒',
          desc: '機頭朝向考生（左右操控相反），停懸 5 秒',
          x: H.x, z: H.z, alt: 1.5, heading: 180, duration: 5.0, phase: 'cruise'
        },
        {
          type: 'hover', stage: stageNum,
          title: '順時針 270° 左側停懸（270° 西）5 秒',
          desc: '機頭朝西對抗側風，維持 H 點上方停懸 5 秒',
          x: H.x, z: H.z, alt: 1.5, heading: 270, duration: 5.0, phase: 'cruise'
        },
        {
          type: 'hover', stage: stageNum,
          title: '回正機頭朝外（000° 北）停懸 5 秒',
          desc: '轉回正北完成四面循環，停懸 5 秒準備降落',
          x: H.x, z: H.z, alt: 1.5, heading: 0, duration: 5.0, phase: 'cruise'
        },
        makeLandingStep('定點四面停懸')
      ];
    }

    // --- 基本級科目二：8 字水平圓 ---
    if (subjectKey === 'course2') {
      return [
        {
          type: 'takeoff', stage: stageNum,
          title: isPartOfFullExam ? '第三科起飛：8 字水平圓' : '自 H 點起飛至 1 ~ 2 公尺',
          desc: '爬升至 1.0~2.0m 高度，機頭朝北準備進入 P4',
          x: H.x, z: H.z, alt: 1.5, phase: 'takeoff'
        },
        {
          type: 'waypoint', stage: stageNum,
          title: '前飛進入雙圓交會點 P4',
          desc: '沿中線直飛抵達中心角錐 P4 上方',
          x: C.P4.x, z: C.P4.z, alt: 1.5, radius: 1.45,
          corridor: { mode: 'seg', ax: 0, az: 0, bx: 0, bz: C.P4.z }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: stageNum, continuousTurn: true,
          title: '左圓逆時針 (1/4)：P4 → P1',
          desc: '機頭順切線連續轉彎，逆時針飛往 P1',
          x: C.P1.x, z: C.P1.z, alt: 1.5, radius: 1.55,
          corridor: { mode: 'circle', cx: -5, cz: -8, r: 5, ccw: true }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: stageNum, continuousTurn: true,
          title: '左圓逆時針 (2/4)：P1 → P2',
          desc: '協調偏航與橫滾，連續轉彎飛往西側 P2',
          x: C.P2.x, z: C.P2.z, alt: 1.5, radius: 1.55,
          corridor: { mode: 'circle', cx: -5, cz: -8, r: 5, ccw: true }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: stageNum, continuousTurn: true,
          title: '左圓逆時針 (3/4)：P2 → P3',
          desc: '維持 1~2m 高度逆時針連續繞行至南側 P3',
          x: C.P3.x, z: C.P3.z, alt: 1.5, radius: 1.55,
          corridor: { mode: 'circle', cx: -5, cz: -8, r: 5, ccw: true }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: stageNum, continuousTurn: true,
          title: '左圓逆時針 (4/4)：P3 → P4',
          desc: '返回交會點 P4 準備順時針切入右圓',
          x: C.P4.x, z: C.P4.z, alt: 1.5, radius: 1.55,
          corridor: { mode: 'circle', cx: -5, cz: -8, r: 5, ccw: true }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: stageNum, continuousTurn: true,
          title: '右圓順時針 (1/4)：P4 → P5',
          desc: '機頭順飛行方向，順時針連續繞行飛往 P5',
          x: C.P5.x, z: C.P5.z, alt: 1.5, radius: 1.55,
          corridor: { mode: 'circle', cx: 5, cz: -8, r: 5, ccw: false }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: stageNum, continuousTurn: true,
          title: '右圓順時針 (2/4)：P5 → P6',
          desc: '順時針連續轉彎飛往東側角錐 P6',
          x: C.P6.x, z: C.P6.z, alt: 1.5, radius: 1.55,
          corridor: { mode: 'circle', cx: 5, cz: -8, r: 5, ccw: false }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: stageNum, continuousTurn: true,
          title: '右圓順時針 (3/4)：P6 → P7',
          desc: '順時針連續繞行至南側角錐 P7',
          x: C.P7.x, z: C.P7.z, alt: 1.5, radius: 1.55,
          corridor: { mode: 'circle', cx: 5, cz: -8, r: 5, ccw: false }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: stageNum, continuousTurn: true,
          title: '右圓順時針 (4/4)：P7 → P4',
          desc: '返回 P4 對正正北（000°），準備倒退返航',
          x: C.P4.x, z: C.P4.z, alt: 1.5, radius: 1.55,
          corridor: { mode: 'circle', cx: 5, cz: -8, r: 5, ccw: false }, phase: 'cruise'
        },
        {
          type: 'hover', stage: stageNum,
          title: '倒退返航至 H 點上方停懸 3 秒',
          desc: '保持機頭朝北，直線後退飛回 H 點上方停懸 3 秒',
          x: H.x, z: H.z, alt: 1.5, heading: 0, headingTol: lv.headingToleranceDeg + 10, duration: 3.0,
          corridor: { mode: 'seg', ax: 0, az: C.P4.z, bx: 0, bz: 0 }, phase: 'cruise'
        },
        makeLandingStep('8 字水平圓')
      ];
    }

    // --- 基本級科目三：高度保持五邊飛行（第 1、5 邊對齊 P3↔P7 延伸線 z = -3.0m） ---
    return [
      {
        type: 'takeoff', stage: stageNum,
        title: isPartOfFullExam ? '第四科起飛：高度保持五邊飛行' : '自 H 點起飛至 1 ~ 2 公尺',
        desc: '爬升至 1.0~2.0m 高度，前飛進入 P3↔P7 延伸線 M0',
        x: H.x, z: H.z, alt: 1.5, phase: 'takeoff'
      },
      {
        type: 'waypoint', stage: stageNum,
        title: '進場邊：H → M0 (0, -3)',
        desc: '前飛抵達 P3↔P7 延伸白線中點 M0',
        x: R.M0.x, z: R.M0.z, alt: 1.5, radius: 1.4,
        corridor: { mode: 'seg', ax: 0, az: 0, bx: R.M0.x, bz: R.M0.z }, phase: 'cruise'
      },
      {
        type: 'waypoint', stage: stageNum, legHeading: 90,
        title: '第一邊（通過延伸白線）：M0 → R1 (+8, -3)',
        desc: '機頭朝飛行方向（090° 東），沿 P3↔P7 白線穩定飛往 R1',
        x: R.R1.x, z: R.R1.z, alt: 1.5, radius: 1.45,
        corridor: { mode: 'seg', ax: R.M0.x, az: R.M0.z, bx: R.R1.x, bz: R.R1.z }, phase: 'cruise'
      },
      {
        type: 'waypoint', stage: stageNum, legHeading: 0,
        title: '第二邊：R1 → R2 (+8, -16)',
        desc: '機頭轉北（000°），保持等高等速北上飛往 R2',
        x: R.R2.x, z: R.R2.z, alt: 1.5, radius: 1.45,
        corridor: { mode: 'seg', ax: R.R1.x, az: R.R1.z, bx: R.R2.x, bz: R.R2.z }, phase: 'cruise'
      },
      {
        type: 'waypoint', stage: stageNum, legHeading: 270,
        title: '第三邊：R2 → R3 (-8, -16)',
        desc: '機頭轉西（270°），沿遠端航道等高飛往西北角點 R3',
        x: R.R3.x, z: R.R3.z, alt: 1.5, radius: 1.55,
        corridor: { mode: 'seg', ax: R.R2.x, az: R.R2.z, bx: R.R3.x, bz: R.R3.z }, phase: 'cruise'
      },
      {
        type: 'waypoint', stage: stageNum, legHeading: 180,
        title: '第四邊：R3 → R4 (-8, -3)',
        desc: '機頭轉南（180°），沿西側基線飛返西南角點 R4',
        x: R.R4.x, z: R.R4.z, alt: 1.5, radius: 1.45,
        corridor: { mode: 'seg', ax: R.R3.x, az: R.R3.z, bx: R.R4.x, bz: R.R4.z }, phase: 'cruise'
      },
      {
        type: 'waypoint', stage: stageNum, legHeading: 90,
        title: '第五邊（通過延伸白線）：R4 → M0 (0, -3)',
        desc: '機頭轉東（090°），沿 P3↔P7 延伸白線飛返 M0',
        x: R.M0.x, z: R.M0.z, alt: 1.5, radius: 1.4,
        corridor: { mode: 'seg', ax: R.R4.x, az: R.R4.z, bx: R.M0.x, bz: R.M0.z }, phase: 'cruise'
      },
      {
        type: 'hover', stage: stageNum,
        title: '五邊返場停懸：H 點上方停滿 2 秒',
        desc: '返回 H 點正上方機頭朝北停懸穩定後準備落地',
        x: H.x, z: H.z, alt: 1.5, heading: 0, headingTol: lv.headingToleranceDeg + 8, duration: 2.0,
        corridor: { mode: 'seg', ax: R.M0.x, az: R.M0.z, bx: 0, bz: 0 }, phase: 'cruise'
      },
      makeLandingStep('五邊飛行')
    ];
  }

  buildCourseSteps(courseId) {
    if (courseId === 'free') {
      return [
        {
          type: 'free', stage: 1,
          title: '自由飛行練習',
          desc: '自由體驗各組別環境、風場與視角操作',
          target: null
        }
      ];
    }

    if (courseId === 'full_exam') {
      const isPro = this.levelId === 'pro';
      const list = [
        ...this.buildSubjectSteps('course1', true, 1, false),
        ...this.buildSubjectSteps('course_side', true, 2, false),
        ...this.buildSubjectSteps('course2', true, 3, false),
        ...this.buildSubjectSteps('course3', true, 4, !isPro)
      ];
      if (isPro) {
        list.push(...this.buildSubjectSteps('course_emerg', true, 5, true));
      }
      return list;
    }

    return this.buildSubjectSteps(courseId, false, 1, true);
  }

  recordCurrentSegmentGrade(failedOverride = false, failNote = '') {
    const step = this.steps[this.stepIndex];
    if (!step || step.type === 'free') return;

    const lv = this.getLevelCfg();
    const m = this.curSegMetrics;
    let grade = '優良';

    if (failedOverride) {
      grade = '失格';
    } else if (m.violations > 0 || m.maxLatErr > lv.lateralTolerance) {
      grade = '失格';
    } else if (m.stalled || m.maxLatErr > lv.lateralTolerance * 0.72 || m.maxAltErr > 0.75) {
      grade = '擦邊';
    } else if (m.maxLatErr > 0.55 || m.maxAltErr > 0.42) {
      grade = '合格';
    }

    const detail = failNote || `最大偏移 ${m.maxLatErr.toFixed(2)}m · 高度差 ±${m.maxAltErr.toFixed(2)}m`;
    this.segmentGrades.push({
      title: step.title,
      grade,
      maxLatErr: Number(m.maxLatErr.toFixed(2)),
      maxAltErr: Number(m.maxAltErr.toFixed(2)),
      detail
    });
    this.curSegMetrics = this.createEmptySegMetrics();
  }

  refreshStepStatus() {
    const step = this.steps[this.stepIndex];
    if (!step) return;

    const lv = this.getLevelCfg();
    const bounds = this.getStepAltBounds(step);
    this.status.altBandMin = bounds.violMin;
    this.status.altBandMax = bounds.violMax;
    this.status.isFullExam = (this.courseId === 'full_exam');
    this.status.totalStages = this.totalStages;
    this.status.isSpraying = Boolean(step.spraying);
    this.status.payloadDropped = this.payloadDropped;

    if (step.stage && step.stage !== this.currentStage) {
      this.currentStage = step.stage;
      if (this.callbacks.onStageChange) {
        this.callbacks.onStageChange(this.currentStage);
      }
    } else if (step.stage) {
      this.currentStage = step.stage;
    }
    this.status.currentStage = this.currentStage;

    if (step.type === 'takeoff') {
      this.triggerCallout('口誦宣告：3 · 2 · 1 · Go！', 2.6);
    }

    if (this.courseId === 'free') {
      this.status.stepBadge = `${lv.name} · 自由練習`;
      this.status.stepTitle = step.title;
      this.status.stepDesc = step.desc;
      this.status.targetMarker = null;
      this.status.hoverRequired = 0;
      this.status.hoverProgress = 0;
      return;
    }

    if (this.courseId === 'full_exam') {
      this.status.stepBadge = `${lv.name}模擬考 · 科目 ${this.currentStage}/${this.totalStages}`;
    } else {
      this.status.stepBadge = `${lv.name} · ${this.stepIndex + 1}/${this.steps.length}`;
    }

    this.status.stepTitle = step.title;
    this.status.stepDesc = step.desc;
    this.status.targetMarker = { x: step.x, z: step.z, alt: step.alt };
    this.status.hoverRequired = step.type === 'hover' ? step.duration : 0;
  }

  computeLateralError(pos, step) {
    if (!step) return 0;
    if (step.corridor) {
      if (step.corridor.mode === 'seg') {
        return CAAExamSystem.distPointToSegment2D(
          pos.x, pos.z,
          step.corridor.ax, step.corridor.az,
          step.corridor.bx, step.corridor.bz
        );
      }
      if (step.corridor.mode === 'circle' || step.corridor.mode === 'poi') {
        const distFromCenter = Math.hypot(pos.x - step.corridor.cx, pos.z - step.corridor.cz);
        return Math.abs(distFromCenter - step.corridor.r);
      }
    }
    return Math.hypot(pos.x - step.x, pos.z - step.z);
  }

  computeTangentHeadingError(physics, corridor) {
    if (!corridor) return 0;
    if (corridor.mode === 'poi') {
      const toCenterX = corridor.cx - physics.pos.x;
      const toCenterZ = corridor.cz - physics.pos.z;
      if (Math.hypot(toCenterX, toCenterZ) < 0.5) return 0;
      let poiDeg = THREE.MathUtils.radToDeg(Math.atan2(toCenterX, -toCenterZ)) % 360;
      if (poiDeg < 0) poiDeg += 360;
      return CAAExamSystem.angleDiffDeg(physics.getHeadingDeg(), poiDeg);
    }

    if (corridor.mode !== 'circle') return 0;
    const dx = physics.pos.x - corridor.cx;
    const dz = physics.pos.z - corridor.cz;
    if (Math.hypot(dx, dz) < 0.5) return 0;

    const tx = corridor.ccw ? dz : -dz;
    const tz = corridor.ccw ? -dx : dx;
    let tangentDeg = THREE.MathUtils.radToDeg(Math.atan2(tx, -tz)) % 360;
    if (tangentDeg < 0) tangentDeg += 360;

    return CAAExamSystem.angleDiffDeg(physics.getHeadingDeg(), tangentDeg);
  }

  checkConeCollision(pos) {
    if (pos.y > 0.48) return null;
    const cones = Object.values(this.fieldCfg.CONES);
    for (let i = 0; i < cones.length; i++) {
      const c = cones[i];
      if (Math.hypot(pos.x - c.x, pos.z - c.z) < 0.36) {
        return c.id;
      }
    }
    return null;
  }

  disqualifyMajor(reason, physics) {
    this.disqualified = true;
    this.score = 0;
    this.violationCount++;
    this.recordCurrentSegmentGrade(true, reason);
    if (physics) physics.setArmed(false);
    this.finishExam(false, `重大違失直接淘汰（一票否決）：${reason}`);
  }

  isGpsLockedByExam() {
    return ['full_exam', 'g1_exam', 'g2_exam', 'g3_exam'].includes(this.courseId) &&
      !this.getLevelCfg().allowGpsInExam;
  }

  update(dt, physics) {
    const lv = this.getLevelCfg();

    if (this.calloutTimer > 0) {
      this.calloutTimer = Math.max(0, this.calloutTimer - dt);
      this.status.calloutText = this.calloutTimer > 0 ? this.calloutText : '';
    } else {
      this.status.calloutText = '';
    }

    if (this.isGpsLockedByExam() && physics.flightMode !== 'ATTI') {
      physics.setFlightMode('ATTI');
    }

    // 1. 風速安全宣告
    const meanExceed = physics.windMeanSpeed > this.examCfg.WIND_SAFETY_MEAN_LIMIT;
    const gustExceed = physics.currentWindSpeed >= this.examCfg.WIND_SAFETY_GUST_LIMIT;
    this.status.windSafetyAlert = meanExceed || gustExceed;
    this.status.windSafetyText = this.status.windSafetyAlert
      ? `民航局安全宣告：風速達 ${Math.max(physics.windMeanSpeed, physics.currentWindSpeed).toFixed(1)} m/s（逾安全上限）`
      : '';

    if (this.completed) return this.status;

    if (this.courseId !== 'free' && (physics.armed || this.timerRunning)) {
      this.timerRunning = true;
      this.remainingSec = Math.max(0, this.remainingSec - dt);
      this.elapsedCourseSec += dt;
      if (this.stageStats[this.currentStage]) {
        this.stageStats[this.currentStage].timeSec += dt;
      }
      if (this.remainingSec <= 0) {
        this.disqualifyMajor('超過 30 分鐘術科測驗時間上限', physics);
        return this.status;
      }
    }

    if (this.violationCooldown > 0) {
      this.violationCooldown = Math.max(0, this.violationCooldown - dt);
    }

    const step = this.steps[this.stepIndex];
    if (!step) return this.status;

    if (this.courseId === 'free') {
      this.status.isSpraying = (this.levelId === 'g2' && physics.armed && physics.pos.y > 1.2);
      this.status.isCompliant = true;
      this.status.violationText = '';
      this.status.lateralError = 0;
      return this.status;
    }

    const bounds = this.getStepAltBounds(step);
    this.status.altBandMin = bounds.violMin;
    this.status.altBandMax = bounds.violMax;
    this.status.isSpraying = Boolean(step.spraying);
    this.status.payloadDropped = this.payloadDropped;

    // 2. 四大重大違失一票否決檢核（AC 107-005D 真考場淘汰機制）
    if (physics.armed && physics.pos.y > 0.12 && physics.pos.z > this.fieldCfg.SAFETY_REAR_LINE_Z) {
      this.disqualifyMajor('飛越應考人後方安全禁飛紅線', physics);
      return this.status;
    }

    const hitConeId = physics.armed ? this.checkConeCollision(physics.pos) : null;
    if (hitConeId) {
      this.disqualifyMajor(`碰撞場地標誌角錐 (${hitConeId})`, physics);
      return this.status;
    }

    if (step.phase === 'cruise' && physics.pos.y <= 0.03) {
      this.disqualifyMajor('航線巡航中途觸地墜落', physics);
      return this.status;
    }

    // 側面懸停進退與五邊直航：機頭偏差超過 60° 持續 1 秒判定失敗
    const reqFixedHdg = step.fixedHeading !== undefined ? step.fixedHeading : step.legHeading;
    if (step.phase === 'cruise' && reqFixedHdg !== undefined && physics.getGroundSpeed() > 0.35) {
      const devDeg = CAAExamSystem.angleDiffDeg(physics.getHeadingDeg(), reqFixedHdg);
      if (devDeg > this.examCfg.SIDE_MAX_HEADING_DEV_DEG) {
        this.headingDevTimer += dt;
        if (this.headingDevTimer >= 1.0) {
          this.disqualifyMajor(`機頭航向偏差達 ${Math.round(devDeg)}°（逾 60° 持續超過 1 秒）`, physics);
          return this.status;
        }
      } else {
        this.headingDevTimer = Math.max(0, this.headingDevTimer - dt * 2);
      }
    } else {
      this.headingDevTimer = 0;
    }

    // 3. 一般航道偏移、高度變化與 8 字連續性統計
    let violationReason = '';
    const latErr = this.computeLateralError(physics.pos, step);
    this.status.lateralError = latErr;

    if (step.phase === 'cruise') {
      this.curSegMetrics.maxLatErr = Math.max(this.curSegMetrics.maxLatErr, latErr);
      this.curSegMetrics.maxAltErr = Math.max(this.curSegMetrics.maxAltErr, Math.abs(physics.pos.y - bounds.target));
    }

    const effLatTol = (step.corridor && step.corridor.loose) ? lv.lateralTolerance + 0.6 : lv.lateralTolerance;

    if (step.phase === 'cruise') {
      if (physics.pos.y < bounds.violMin) {
        violationReason = `高度過低 (${physics.pos.y.toFixed(1)}m < ${bounds.violMin.toFixed(1)}m)`;
      } else if (physics.pos.y > bounds.violMax) {
        violationReason = `高度過高 (${physics.pos.y.toFixed(1)}m > ${bounds.violMax.toFixed(1)}m)`;
      } else if (step.type !== 'emerg_react' && latErr > effLatTol) {
        violationReason = `偏離航道 (${latErr.toFixed(1)}m > ±${effLatTol.toFixed(1)}m)`;
      } else if (step.corridor && step.corridor.mode === 'poi') {
        const poiErr = this.computeTangentHeadingError(physics, step.corridor);
        if (poiErr > 42) {
          violationReason = 'POI 視線偏移：請將機頭持續對準中央興趣點';
        }
      } else if (step.corridor && step.corridor.mode === 'circle') {
        if (physics.getGroundSpeed() > 0.65) {
          const hdgErr = this.computeTangentHeadingError(physics, step.corridor);
          if (hdgErr > lv.fig8HeadingToleranceDeg + 15) {
            violationReason = '8 字航向偏移：機頭請順著圓弧切線方向';
          }
        }
        // 檢查 8 字連續轉彎是否中途停頓
        if (step.continuousTurn) {
          if (physics.getGroundSpeed() < 0.22) {
            this.fig8StallTimer += dt;
            if (this.fig8StallTimer > 2.6) {
              this.curSegMetrics.stalled = true;
              violationReason = '8 字請保持連續平滑轉彎，避免空中停頓轉向';
            }
          } else {
            this.fig8StallTimer = Math.max(0, this.fig8StallTimer - dt);
          }
        }
      }
    } else if (step.phase === 'takeoff') {
      if (physics.pos.y > bounds.violMax) {
        violationReason = `爬升過高 (${physics.pos.y.toFixed(1)}m > ${bounds.violMax.toFixed(1)}m)`;
      } else if (latErr > lv.lateralTolerance + 0.4) {
        violationReason = `偏離起飛軸線 (${latErr.toFixed(1)}m)`;
      }
    } else if (step.phase === 'landing' && step.type !== 'emerg_land') {
      if (latErr > lv.lateralTolerance + 0.5) {
        violationReason = '偏離降落航線：請對準 H 點正上方下降';
      }
    }

    this.status.isCompliant = violationReason === '';
    this.status.violationText = violationReason;

    if (violationReason !== '' && this.violationCooldown <= 0) {
      this.violationCount++;
      this.curSegMetrics.violations++;
      if (this.stageStats[this.currentStage]) {
        this.stageStats[this.currentStage].violations++;
      }
      this.score = Math.max(0, this.score - lv.violationPenalty);
      this.violationCooldown = 2.2;
      if (this.audio) this.audio.playWarning();
    }

    // 4. 推進當前步驟邏輯
    if (step.type === 'takeoff') {
      const distH = Math.hypot(physics.pos.x - step.x, physics.pos.z - step.z);
      const inWindow = physics.pos.y >= bounds.idealMin &&
                       physics.pos.y <= bounds.idealMax &&
                       distH <= lv.lateralTolerance + 0.2;
      if (inWindow) {
        this.hoverTimer += dt;
        if (this.hoverTimer >= 0.8) {
          this.advanceStep();
        }
      } else {
        this.hoverTimer = Math.max(0, this.hoverTimer - dt * 0.5);
      }
    } else if (step.type === 'hover') {
      const dist = Math.hypot(physics.pos.x - step.x, physics.pos.z - step.z);
      const altOk = physics.pos.y >= bounds.violMin && physics.pos.y <= bounds.violMax;
      const posOk = dist <= lv.lateralTolerance;
      const hdgTol = step.headingTol || lv.headingToleranceDeg;
      const hdgErr = CAAExamSystem.angleDiffDeg(physics.getHeadingDeg(), step.heading);
      const hdgOk = hdgErr <= hdgTol;
      const speedOk = physics.getGroundSpeed() <= 1.25;

      if (altOk && posOk && hdgOk && speedOk) {
        this.hoverTimer += dt;
        const wholeSec = Math.floor(this.hoverTimer);
        if (wholeSec > this.lastWholeHoverSec && wholeSec < step.duration) {
          this.lastWholeHoverSec = wholeSec;
          if (this.audio) this.audio.playTick();
        }
        if (this.hoverTimer >= step.duration) {
          if (step.dropOnComplete) {
            this.payloadDropped = true;
            this.status.payloadDropped = true;
          }
          this.advanceStep();
          return this.status;
        }
      } else {
        this.hoverTimer = Math.max(0, this.hoverTimer - dt * 0.75);
        this.lastWholeHoverSec = Math.floor(this.hoverTimer);
      }

      this.status.hoverProgress = THREE.MathUtils.clamp(this.hoverTimer / step.duration, 0, 1);
      this.status.hoverRemainSec = Math.max(0, step.duration - this.hoverTimer);
    } else if (step.type === 'waypoint') {
      const dist = Math.hypot(physics.pos.x - step.x, physics.pos.z - step.z);
      const altOk = physics.pos.y >= bounds.violMin && physics.pos.y <= bounds.violMax;
      let headingOk = true;
      if (step.corridor && step.corridor.mode === 'circle') {
        headingOk = this.computeTangentHeadingError(physics, step.corridor) <= lv.fig8HeadingToleranceDeg + 18;
      } else if (step.corridor && step.corridor.mode === 'poi') {
        headingOk = this.computeTangentHeadingError(physics, step.corridor) <= 46;
      }

      if (dist <= step.radius && altOk && headingOk) {
        this.advanceStep();
      }
    } else if (step.type === 'emerg_trigger') {
      const dist = Math.hypot(physics.pos.x - step.x, physics.pos.z - step.z);
      if (dist <= step.radius) {
        if (this.audio) this.audio.playWarning();
        this.triggerCallout('監評指令：緊急返航！口誦 3 · 2 · 1 · Go！', 3.5);
        this.advanceStep();
      }
    } else if (step.type === 'emerg_react') {
      // 突發緊急返航反應檢核：需於時限內穩住速度確認高度位置
      this.hoverTimer += dt;
      if (physics.getGroundSpeed() <= 1.85 && this.hoverTimer >= 0.7) {
        this.advanceStep();
      } else if (this.hoverTimer > (step.reactLimit || 3.5)) {
        this.curSegMetrics.stalled = true;
        this.advanceStep();
      }
    } else if (step.type === 'emerg_land') {
      // 緊急返航迫降：允許迫降於左 8 字內圈 (R<=3.0m)、右 8 字內圈 (R<=3.0m) 或 H 點起降圈 (R<=1.25m)
      if (physics.pos.y <= 0.04 && physics.getGroundSpeed() < 0.55) {
        const dH = Math.hypot(physics.pos.x, physics.pos.z);
        const dL = Math.hypot(physics.pos.x - this.fieldCfg.LEFT_CENTER.x, physics.pos.z - this.fieldCfg.LEFT_CENTER.z);
        const dR = Math.hypot(physics.pos.x - this.fieldCfg.RIGHT_CENTER.x, physics.pos.z - this.fieldCfg.RIGHT_CENTER.z);
        const inSafeZone = (dL <= 3.1) || (dR <= 3.1) || (dH <= 1.25);

        if (inSafeZone) {
          if (Math.abs(physics.vel.y) > 1.25) {
            this.score = Math.max(0, this.score - lv.violationPenalty);
          }
          if (this.stageStats[step.stage]) {
            this.stageStats[step.stage].done = true;
          }
          this.recordCurrentSegmentGrade(false);
          physics.setArmed(false);
          this.triggerCallout('口誦宣告：結束！', 2.5);
          const passed = !this.disqualified && this.score >= lv.passScore;
          const zoneName = dH <= 1.25 ? 'H 起降圈' : '8 字內圈安全區';
          this.finishExam(passed, passed ? `緊急應變迅速，成功迫降於${zoneName}！` : `雖完成迫降，但累計失誤未達及格標準。`);
        } else {
          this.status.violationText = '緊急迫降落點超出安全區（請落於 8 字內圈半徑 3m 內或 H 圈內）';
          this.status.isCompliant = false;
        }
      }
    } else if (step.type === 'stage_land') {
      const dist = Math.hypot(physics.pos.x - step.x, physics.pos.z - step.z);
      if (physics.pos.y <= 0.04 && Math.abs(physics.vel.y) <= lv.maxLandSpeedY && physics.getGroundSpeed() < 0.5) {
        if (dist <= step.radius) {
          if (this.stageStats[step.stage]) {
            this.stageStats[step.stage].done = true;
          }
          if (this.audio) this.audio.playCourseComplete();
          this.advanceStep();
        } else {
          this.status.violationText = `落點距 H 圓心 ${dist.toFixed(2)}m（需 ≤ ${step.radius.toFixed(2)}m），請微調重落`;
          this.status.isCompliant = false;
        }
      }
    } else if (step.type === 'land') {
      const dist = Math.hypot(physics.pos.x - step.x, physics.pos.z - step.z);
      if (physics.pos.y <= 0.04 && physics.getGroundSpeed() < 0.5) {
        if (Math.abs(physics.vel.y) > lv.maxLandSpeedY && this.violationCooldown <= 0) {
          this.violationCount++;
          this.curSegMetrics.violations++;
          this.score = Math.max(0, this.score - lv.violationPenalty);
          this.violationCooldown = 2.0;
        }
        if (dist <= step.radius) {
          if (this.stageStats[step.stage]) {
            this.stageStats[step.stage].done = true;
          }
          this.recordCurrentSegmentGrade(false);
          physics.setArmed(false);
          this.triggerCallout('口誦宣告：結束！', 2.5);
          const hasFailedSeg = this.segmentGrades.some((g) => g.grade === '失格');
          const passed = !this.disqualified && !hasFailedSeg && this.score >= lv.passScore;
          const summaryMsg = passed
            ? `全數區段合格通過【${lv.name}】測驗標準！`
            : (hasFailedSeg ? `部分飛行區段超出規範（失格），依考場過關制需重新測驗。` : `總評未達【${lv.name}】及格標準。`);
          this.finishExam(passed, summaryMsg);
        } else {
          this.status.violationText = `落點距 H 圓心 ${dist.toFixed(2)}m（需 ≤ ${step.radius.toFixed(2)}m 圈內），請升空修正`;
          this.status.isCompliant = false;
        }
      }
    }

    return this.status;
  }

  advanceStep() {
    this.recordCurrentSegmentGrade(false);
    this.stepIndex++;
    this.hoverTimer = 0;
    this.lastWholeHoverSec = 0;
    this.headingDevTimer = 0;
    this.fig8StallTimer = 0;
    this.status.hoverProgress = 0;
    this.status.hoverRemainSec = 0;

    if (this.stepIndex >= this.steps.length) {
      const lv = this.getLevelCfg();
      this.finishExam(!this.disqualified && this.score >= lv.passScore, '已完成全數測驗課目！');
      return;
    }

    if (this.audio) this.audio.playStepPass();
    this.refreshStepStatus();
  }

  finishExam(passed, summaryText) {
    const lv = this.getLevelCfg();
    this.completed = true;
    this.timerRunning = false;
    this.status.targetMarker = null;
    this.status.isSpraying = false;
    this.status.stepBadge = passed ? `${lv.name} · 通過` : `${lv.name} · 未通過`;
    this.status.stepTitle = passed ? `通過【${lv.name}】術科測驗` : `【${lv.name}】測驗未通過`;
    this.status.stepDesc = summaryText;

    if (passed && this.audio) this.audio.playCourseComplete();
    else if (this.audio) this.audio.playWarning();

    if (this.callbacks.onCourseFinish) {
      this.callbacks.onCourseFinish({
        passed,
        disqualified: this.disqualified,
        score: this.score,
        passScore: lv.passScore,
        levelName: lv.name,
        violations: this.violationCount,
        elapsedSec: this.elapsedCourseSec,
        summaryText,
        courseId: this.courseId,
        isFullExam: this.courseId === 'full_exam',
        stageStats: JSON.parse(JSON.stringify(this.stageStats)),
        segmentGrades: JSON.parse(JSON.stringify(this.segmentGrades))
      });
    }
  }

  getFormattedRemainingTime() {
    const total = Math.ceil(this.remainingSec);
    const m = String(Math.floor(total / 60)).padStart(2, '0');
    const s = String(total % 60).padStart(2, '0');
    return `${m}:${s}`;
  }
}

window.CAAExamSystem = CAAExamSystem;
