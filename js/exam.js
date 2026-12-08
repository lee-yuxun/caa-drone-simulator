/**
 * 台灣民航局（CAA）AC-107-005 無人多旋翼機術科測驗引導與評分引擎
 * 支援：基礎級、專業基本級（科目一~三 + 全流程模擬考）、專業高級 G1（10m 夜航儀表）、G2（3m 農噴投擲）、G3（8m POI 興趣點環繞）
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

    this.score = 100;
    this.violationCount = 0;
    this.violationCooldown = 0;
    this.completed = false;
    this.currentStage = 1;
    this.payloadDropped = false;

    this.stageStats = this.createEmptyStageStats();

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
      targetMarker: null,
      lateralError: 0,
      isFullExam: false,
      currentStage: 1,
      isSpraying: false,
      payloadDropped: false,
      altBandMin: 0.5,
      altBandMax: 3.0
    };

    this.selectCourse('course1');
  }

  createEmptyStageStats() {
    return {
      1: { name: '科目一：定點四面停懸', violations: 0, timeSec: 0, done: false },
      2: { name: '科目二：8 字水平圓',   violations: 0, timeSec: 0, done: false },
      3: { name: '科目三：矩形五邊航線', violations: 0, timeSec: 0, done: false }
    };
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
    let d = ((a - b + 540) % 360) - 180;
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

  resetExamState() {
    this.stepIndex = 0;
    this.remainingSec = this.examCfg.DURATION_SEC;
    this.timerRunning = false;
    this.elapsedCourseSec = 0;
    this.hoverTimer = 0;
    this.lastWholeHoverSec = 0;
    this.score = 100;
    this.violationCount = 0;
    this.violationCooldown = 0;
    this.completed = false;
    this.currentStage = 1;
    this.payloadDropped = false;
    this.stageStats = this.createEmptyStageStats();
    this.refreshStepStatus();
  }

  getStepAltBounds(step) {
    const lv = this.getLevelCfg();
    const target = (step && step.alt > 0.5) ? step.alt : 1.5;
    if (target >= 9.5) {
      return { idealMin: 8.6, idealMax: 11.4, violMin: 7.2, violMax: 13.2 };
    }
    if (target >= 7.0) {
      return { idealMin: 6.8, idealMax: 9.2, violMin: 5.8, violMax: 10.8 };
    }
    if (target >= 2.6) {
      return { idealMin: 2.3, idealMax: 3.7, violMin: 1.8, violMax: 4.6 };
    }
    const strict = this.levelId === 'pro';
    return {
      idealMin: 1.0,
      idealMax: 2.0,
      violMin: strict ? 0.6 : 0.5,
      violMax: strict ? 2.8 : 3.0
    };
  }

  buildSubjectSteps(subjectKey, isPartOfFullExam = false) {
    const H = this.fieldCfg.H_POS;
    const C = this.fieldCfg.CONES;
    const R = this.fieldCfg.RECT_POINTS;
    const G1 = this.fieldCfg.G1_POINTS;
    const G2 = this.fieldCfg.G2_POINTS;
    const G3 = this.fieldCfg.G3_POI;
    const lv = this.getLevelCfg();

    // --- 高級 G1：10m 視距外 / 夜航儀表導引任務 ---
    if (subjectKey === 'g1_exam') {
      return [
        {
          type: 'takeoff', stage: 1,
          title: 'G1 起飛：爬升至 10m 任務高度',
          desc: '按 Space 解鎖，以 ATTI 模式配合 OSD 高度計爬升至 10m（8.6~11.4m）。',
          x: H.x, z: H.z, alt: G1.ALT, phase: 'takeoff'
        },
        {
          type: 'hover', stage: 1,
          title: 'G1 儀表定點：10m 高空停懸 3 秒',
          desc: '保持機頭朝北（000°），依靠螢幕儀表於 H 點正上方 10m 抗風停懸 3 秒。',
          x: H.x, z: H.z, alt: G1.ALT, heading: 0, headingTol: 28, duration: 3.0, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1,
          title: '視距外導引 (1/3)：飛越航點 N1 (+10, -12)',
          desc: '透過 OSD 航向與雷達導引，維持 10m 高度穿越東北方光門 N1。',
          x: G1.W1.x, z: G1.W1.z, alt: G1.ALT, radius: 2.1,
          corridor: { mode: 'seg', ax: 0, az: 0, bx: G1.W1.x, bz: G1.W1.z },
          phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1,
          title: '視距外導引 (2/3)：飛越遠端點 N2 (0, -20)',
          desc: '轉向西北飛往最遠端航點 N2，保持 10m 高度穩定不掉高。',
          x: G1.W2.x, z: G1.W2.z, alt: G1.ALT, radius: 2.1,
          corridor: { mode: 'seg', ax: G1.W1.x, az: G1.W1.z, bx: G1.W2.x, bz: G1.W2.z },
          phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1,
          title: '視距外導引 (3/3)：飛越返場點 N3 (-10, -12)',
          desc: '繼續儀表導引飛往西側航點 N3 準備切入返場航線。',
          x: G1.W3.x, z: G1.W3.z, alt: G1.ALT, radius: 2.1,
          corridor: { mode: 'seg', ax: G1.W2.x, az: G1.W2.z, bx: G1.W3.x, bz: G1.W3.z },
          phase: 'cruise'
        },
        {
          type: 'hover', stage: 1,
          title: 'G1 返場對正：返回 H 點 10m 上方停懸 3 秒',
          desc: '導引返回 H 點正上方 10m 穩定停懸 3 秒，準備垂直降落（可切目視輔助對點）。',
          x: H.x, z: H.z, alt: G1.ALT, heading: 0, headingTol: 35, duration: 3.0,
          corridor: { mode: 'seg', ax: G1.W3.x, az: G1.W3.z, bx: 0, bz: 0 },
          phase: 'cruise'
        },
        {
          type: 'land', stage: 1,
          title: 'G1 結束任務：垂直降落於 H 點圈內',
          desc: '自 10m 高空緩推 S 鍵平穩下降，精準觸地於 H 點白色圓圈內！',
          x: H.x, z: H.z, alt: 0.0, radius: lv.landRadius, phase: 'landing'
        }
      ];
    }

    // --- 高級 G2：3m 農噴柵格航線與定點投擲任務 ---
    if (subjectKey === 'g2_exam') {
      return [
        {
          type: 'takeoff', stage: 1,
          title: 'G2 起飛：爬升至 3.0m 農噴作業高度',
          desc: '按 Space 解鎖，爬升至 3.0m 設定高度（可使用 GPS 定位模式執行）。',
          x: H.x, z: H.z, alt: G2.ALT, phase: 'takeoff'
        },
        {
          type: 'waypoint', stage: 1,
          title: '進入農噴起始點 S1 (+6, -4)',
          desc: '維持 3.0m 高度飛抵右側噴灑起點 S1 準備開啟噴灑系統。',
          x: G2.S1.x, z: G2.S1.z, alt: G2.ALT, radius: 1.5,
          corridor: { mode: 'seg', ax: 0, az: 0, bx: G2.S1.x, bz: G2.S1.z },
          phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1, spraying: true,
          title: '第一道噴灑航線：S1 → S2 (+6, -16)',
          desc: '已自動開啟農噴水霧！請保持 3m 等高直線北飛至 S2。',
          x: G2.S2.x, z: G2.S2.z, alt: G2.ALT, radius: 1.5,
          corridor: { mode: 'seg', ax: G2.S1.x, az: G2.S1.z, bx: G2.S2.x, bz: G2.S2.z },
          phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1, spraying: false,
          title: '田頭橫移換行：S2 → S3 (0, -16)',
          desc: '暫停噴灑，橫移切換至第二道起點 S3。',
          x: G2.S3.x, z: G2.S3.z, alt: G2.ALT, radius: 1.5,
          corridor: { mode: 'seg', ax: G2.S2.x, az: G2.S2.z, bx: G2.S3.x, bz: G2.S3.z },
          phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1, spraying: true,
          title: '第二道噴灑航線：S3 → S4 (0, -5)',
          desc: '開啟噴灑水霧，沿中央航帶南飛至 S4 完成噴灑區塊。',
          x: G2.S4.x, z: G2.S4.z, alt: G2.ALT, radius: 1.5,
          corridor: { mode: 'seg', ax: G2.S3.x, az: G2.S3.z, bx: G2.S4.x, bz: G2.S4.z },
          phase: 'cruise'
        },
        {
          type: 'hover', stage: 1, dropOnComplete: true,
          title: '定點投擲作業：於投擲標靶上方 3m 停懸 5 秒',
          desc: '飛抵左側橘紅投擲圓靶 (-6.5, -10) 正上方 3m 穩定停懸 5 秒執行精準投擲！',
          x: G2.DROP.x, z: G2.DROP.z, alt: G2.ALT, heading: 0, headingTol: 180, duration: 5.0,
          corridor: { mode: 'seg', ax: G2.S4.x, az: G2.S4.z, bx: G2.DROP.x, bz: G2.DROP.z },
          phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1,
          title: '投擲完成返場：飛回 H 點上方 (0, 0)',
          desc: '包裹已精準投遞！請保持 3m 高度返航至 H 點正上方。',
          x: H.x, z: H.z, alt: G2.ALT, radius: 1.5,
          corridor: { mode: 'seg', ax: G2.DROP.x, az: G2.DROP.z, bx: 0, bz: 0 },
          phase: 'cruise'
        },
        {
          type: 'land', stage: 1,
          title: 'G2 結束任務：降落於 H 點白色圓圈內',
          desc: '對準 H 點圓圈平穩下降觸地，完成 G2 投擲與噴灑術科測驗！',
          x: H.x, z: H.z, alt: 0.0, radius: lv.landRadius, phase: 'landing'
        }
      ];
    }

    // --- 高級 G3：8m 人群聚集上空 / 興趣點 POI 機頭朝心環繞任務 ---
    if (subjectKey === 'g3_exam') {
      const poiCorridor = { mode: 'poi', cx: G3.CENTER.x, cz: G3.CENTER.z, r: G3.RADIUS };
      return [
        {
          type: 'takeoff', stage: 1,
          title: 'G3 起飛：爬升至 8.0m 安全作業高度',
          desc: '按 Space 解鎖，以 ATTI 姿態模式爬升至 8m（6.8~9.2m）。',
          x: H.x, z: H.z, alt: G3.ALT, phase: 'takeoff'
        },
        {
          type: 'hover', stage: 1,
          title: '切入興趣點軌道：飛抵南側點 (0, -4) 對準目標停懸 3 秒',
          desc: '飛往 (0, -4) 高度 8m，機頭對準中央「POI 興趣點中心」(000° 北) 停懸 3 秒。',
          x: G3.SOUTH.x, z: G3.SOUTH.z, alt: G3.ALT, heading: 0, headingTol: 26, duration: 3.0,
          corridor: { mode: 'seg', ax: 0, az: 0, bx: G3.SOUTH.x, bz: G3.SOUTH.z },
          phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1,
          title: 'POI 機頭鎖心環繞 (1/4)：順時針飛往西側點 (-6, -10)',
          desc: '左橫滾 (←) 配合右偏航 (D)，保持 FPV 鏡頭/機頭持續對準中央目標台！',
          x: G3.WEST.x, z: G3.WEST.z, alt: G3.ALT, radius: 1.9,
          corridor: poiCorridor, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1,
          title: 'POI 機頭鎖心環繞 (2/4)：順時針飛往北側點 (0, -16)',
          desc: '持續維持半徑 6m 圓周與 8m 高度，機頭始終朝向圓心興趣點（朝南 180°）。',
          x: G3.NORTH.x, z: G3.NORTH.z, alt: G3.ALT, radius: 1.9,
          corridor: poiCorridor, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1,
          title: 'POI 機頭鎖心環繞 (3/4)：順時針飛往東側點 (+6, -10)',
          desc: '協調抗風與側飛速度，保持目標位於畫面中心飛抵東側點。',
          x: G3.EAST.x, z: G3.EAST.z, alt: G3.ALT, radius: 1.9,
          corridor: poiCorridor, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1,
          title: 'POI 機頭鎖心環繞 (4/4)：返回南側點 (0, -4) 完成 360°',
          desc: '順時針回到南側起始點完成完整一圈興趣點環繞拍攝！',
          x: G3.SOUTH.x, z: G3.SOUTH.z, alt: G3.ALT, radius: 1.9,
          corridor: poiCorridor, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 1,
          title: 'G3 返場：退回 H 點正上方 (0, 0, 8m)',
          desc: '保持 8m 安全高度返航至 H 點上方準備下降。',
          x: H.x, z: H.z, alt: G3.ALT, radius: 1.8,
          corridor: { mode: 'seg', ax: G3.SOUTH.x, az: G3.SOUTH.z, bx: 0, bz: 0 },
          phase: 'cruise'
        },
        {
          type: 'land', stage: 1,
          title: 'G3 結束任務：垂直降落於 H 點白色圓圈內',
          desc: '平穩下降觸地於 H 點圈內，完成 G3 興趣點環繞術科測驗！',
          x: H.x, z: H.z, alt: 0.0, radius: lv.landRadius, phase: 'landing'
        }
      ];
    }

    // --- 基本級科目一：定點起降與四面停懸 ---
    if (subjectKey === 'course1') {
      const landStep = isPartOfFullExam
        ? {
            type: 'stage_land', stage: 1,
            title: '第一科檢核降落：降落回 H 點圓圈內',
            desc: '觸地完成科目一檢核後，直接推油門再次起飛銜接「8 字水平圓」！',
            x: H.x, z: H.z, alt: 0.0, radius: lv.landRadius, phase: 'landing'
          }
        : {
            type: 'land', stage: 1,
            title: '定點降落於 H 點白色圓圈內',
            desc: '對準 H 點圓圈，緩推 S 鍵平穩下降觸地完成測驗。',
            x: H.x, z: H.z, alt: 0.0, radius: lv.landRadius, phase: 'landing'
          };

      return [
        {
          type: 'takeoff', stage: 1,
          title: '自 H 點起飛至 1 ~ 2 公尺',
          desc: '按 Space 解鎖，輕推 W 起飛穩定於 H 點上方 1.0~2.0m。',
          x: H.x, z: H.z, alt: 1.5, phase: 'takeoff'
        },
        {
          type: 'hover', stage: 1,
          title: '機頭朝外（000° 北）停懸 5 秒',
          desc: '保持高度 1~2m 與 H 點上方定點停懸 5 秒。',
          x: H.x, z: H.z, alt: 1.5, heading: 0, duration: 5.0, phase: 'cruise'
        },
        {
          type: 'hover', stage: 1,
          title: '順時針 90° 右側停懸（090° 東）5 秒',
          desc: '按 D 順時針轉 90° 朝東，維持定點停懸 5 秒。',
          x: H.x, z: H.z, alt: 1.5, heading: 90, duration: 5.0, phase: 'cruise'
        },
        {
          type: 'hover', stage: 1,
          title: '順時針 180° 對向停懸（180° 南）5 秒',
          desc: '機頭朝向考生（注意左右操控方向相反），停懸 5 秒。',
          x: H.x, z: H.z, alt: 1.5, heading: 180, duration: 5.0, phase: 'cruise'
        },
        {
          type: 'hover', stage: 1,
          title: '順時針 270° 左側停懸（270° 西）5 秒',
          desc: '機頭朝西對抗側風，維持 H 點上方停懸 5 秒。',
          x: H.x, z: H.z, alt: 1.5, heading: 270, duration: 5.0, phase: 'cruise'
        },
        {
          type: 'hover', stage: 1,
          title: '回正機頭朝外（000° 北）停懸 5 秒',
          desc: '轉回正北完成四面循環，停懸 5 秒準備降落。',
          x: H.x, z: H.z, alt: 1.5, heading: 0, duration: 5.0, phase: 'cruise'
        },
        landStep
      ];
    }

    // --- 基本級科目二：8 字水平圓 ---
    if (subjectKey === 'course2') {
      const landStep = isPartOfFullExam
        ? {
            type: 'stage_land', stage: 2,
            title: '第二科檢核降落：降落回 H 點圓圈內',
            desc: '觸地完成「8 字水平圓」，接著直接推油門起飛進入「矩形五邊航線」！',
            x: H.x, z: H.z, alt: 0.0, radius: lv.landRadius, phase: 'landing'
          }
        : {
            type: 'land', stage: 2,
            title: '定點降落於 H 點白色圓圈內',
            desc: '對準 H 點圓圈平穩下降觸地，完成 8 字水平圓測驗！',
            x: H.x, z: H.z, alt: 0.0, radius: lv.landRadius, phase: 'landing'
          };

      return [
        {
          type: 'takeoff', stage: 2,
          title: isPartOfFullExam ? '第二科起飛：爬升至 1 ~ 2 公尺' : '自 H 點起飛至 1 ~ 2 公尺',
          desc: '爬升至 1.0~2.0m 高度，機頭朝北準備進入交會點 P4。',
          x: H.x, z: H.z, alt: 1.5, phase: 'takeoff'
        },
        {
          type: 'waypoint', stage: 2,
          title: '前飛進入雙圓交會點 P4',
          desc: '沿中線直飛抵達中心角錐 P4 上方。',
          x: C.P4.x, z: C.P4.z, alt: 1.5, radius: 1.45,
          corridor: { mode: 'seg', ax: 0, az: 0, bx: 0, bz: C.P4.z }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 2,
          title: '左圓逆時針 (1/4)：P4 → P1',
          desc: '機頭順切線方向，逆時針繞行左圓飛往 P1。',
          x: C.P1.x, z: C.P1.z, alt: 1.5, radius: 1.55,
          corridor: { mode: 'circle', cx: -5, cz: -8, r: 5, ccw: true }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 2,
          title: '左圓逆時針 (2/4)：P1 → P2',
          desc: '協調偏航與橫滾，逆時針飛往西側 P2。',
          x: C.P2.x, z: C.P2.z, alt: 1.5, radius: 1.55,
          corridor: { mode: 'circle', cx: -5, cz: -8, r: 5, ccw: true }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 2,
          title: '左圓逆時針 (3/4)：P2 → P3',
          desc: '維持 1~2m 高度逆時針繞行至南側 P3。',
          x: C.P3.x, z: C.P3.z, alt: 1.5, radius: 1.55,
          corridor: { mode: 'circle', cx: -5, cz: -8, r: 5, ccw: true }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 2,
          title: '左圓逆時針 (4/4)：P3 → P4',
          desc: '返回交會點 P4 準備順時針切入右圓。',
          x: C.P4.x, z: C.P4.z, alt: 1.5, radius: 1.55,
          corridor: { mode: 'circle', cx: -5, cz: -8, r: 5, ccw: true }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 2,
          title: '右圓順時針 (1/4)：P4 → P5',
          desc: '機頭順飛行方向，順時針繞行右圓飛往 P5。',
          x: C.P5.x, z: C.P5.z, alt: 1.5, radius: 1.55,
          corridor: { mode: 'circle', cx: 5, cz: -8, r: 5, ccw: false }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 2,
          title: '右圓順時針 (2/4)：P5 → P6',
          desc: '順時針繞行飛往最東側角錐 P6。',
          x: C.P6.x, z: C.P6.z, alt: 1.5, radius: 1.55,
          corridor: { mode: 'circle', cx: 5, cz: -8, r: 5, ccw: false }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 2,
          title: '右圓順時針 (3/4)：P6 → P7',
          desc: '順時針飛往南側角錐 P7。',
          x: C.P7.x, z: C.P7.z, alt: 1.5, radius: 1.55,
          corridor: { mode: 'circle', cx: 5, cz: -8, r: 5, ccw: false }, phase: 'cruise'
        },
        {
          type: 'waypoint', stage: 2,
          title: '右圓順時針 (4/4)：P7 → P4',
          desc: '返回 P4 對正正北（000°），準備倒退返航。',
          x: C.P4.x, z: C.P4.z, alt: 1.5, radius: 1.55,
          corridor: { mode: 'circle', cx: 5, cz: -8, r: 5, ccw: false }, phase: 'cruise'
        },
        {
          type: 'hover', stage: 2,
          title: '倒退返航至 H 點上方停懸 3 秒',
          desc: '保持機頭朝北，直線後退飛回 H 點上方停懸 3 秒。',
          x: H.x, z: H.z, alt: 1.5, heading: 0, headingTol: lv.headingToleranceDeg + 10, duration: 3.0,
          corridor: { mode: 'seg', ax: 0, az: C.P4.z, bx: 0, bz: 0 }, phase: 'cruise'
        },
        landStep
      ];
    }

    // --- 基本級科目三：矩形五邊航線 ---
    return [
      {
        type: 'takeoff', stage: 3,
        title: isPartOfFullExam ? '第三科起飛：爬升至 1 ~ 2 公尺' : '自 H 點起飛至 1 ~ 2 公尺',
        desc: '爬升至 1.0~2.0m 高度，前飛進入五邊進場點 M0。',
        x: H.x, z: H.z, alt: 1.5, phase: 'takeoff'
      },
      {
        type: 'waypoint', stage: 3,
        title: '進場邊：H → M0 (0, -4)',
        desc: '前飛抵達五邊起始點 M0。',
        x: R.M0.x, z: R.M0.z, alt: 1.5, radius: 1.4,
        corridor: { mode: 'seg', ax: 0, az: 0, bx: R.M0.x, bz: R.M0.z }, phase: 'cruise'
      },
      {
        type: 'waypoint', stage: 3,
        title: '第一邊：M0 → R1 (+8, -4)',
        desc: '循南側航線穩定飛往東南角點 R1。',
        x: R.R1.x, z: R.R1.z, alt: 1.5, radius: 1.45,
        corridor: { mode: 'seg', ax: R.M0.x, az: R.M0.z, bx: R.R1.x, bz: R.R1.z }, phase: 'cruise'
      },
      {
        type: 'waypoint', stage: 3,
        title: '第二邊：R1 → R2 (+8, -16)',
        desc: '沿東側航道北上飛往東北角點 R2。',
        x: R.R2.x, z: R.R2.z, alt: 1.5, radius: 1.45,
        corridor: { mode: 'seg', ax: R.R1.x, az: R.R1.z, bx: R.R2.x, bz: R.R2.z }, phase: 'cruise'
      },
      {
        type: 'waypoint', stage: 3,
        title: '第三邊：R2 → R3 (-8, -16)',
        desc: '沿遠端航道西飛至西北角點 R3。',
        x: R.R3.x, z: R.R3.z, alt: 1.5, radius: 1.55,
        corridor: { mode: 'seg', ax: R.R2.x, az: R.R2.z, bx: R.R3.x, bz: R.R3.z }, phase: 'cruise'
      },
      {
        type: 'waypoint', stage: 3,
        title: '第四邊：R3 → R4 (-8, -4)',
        desc: '沿西側基線南飛返抵西南角點 R4。',
        x: R.R4.x, z: R.R4.z, alt: 1.5, radius: 1.45,
        corridor: { mode: 'seg', ax: R.R3.x, az: R.R3.z, bx: R.R4.x, bz: R.R4.z }, phase: 'cruise'
      },
      {
        type: 'waypoint', stage: 3,
        title: '第五邊：R4 → M0 (0, -4)',
        desc: '飛回中心進場點 M0。',
        x: R.M0.x, z: R.M0.z, alt: 1.5, radius: 1.4,
        corridor: { mode: 'seg', ax: R.R4.x, az: R.R4.z, bx: R.M0.x, bz: R.M0.z }, phase: 'cruise'
      },
      {
        type: 'hover', stage: 3,
        title: '五邊對正：返回 H 點上方停懸 3 秒',
        desc: '機頭朝北於 H 點上方穩定停懸 3 秒準備落地。',
        x: H.x, z: H.z, alt: 1.5, heading: 0, headingTol: lv.headingToleranceDeg + 8, duration: 3.0,
        corridor: { mode: 'seg', ax: R.M0.x, az: R.M0.z, bx: 0, bz: 0 }, phase: 'cruise'
      },
      {
        type: 'land', stage: 3,
        title: '定點降落於 H 點白色圓圈內',
        desc: '平穩下降觸地於 H 點圈內完成測驗！',
        x: H.x, z: H.z, alt: 0.0, radius: lv.landRadius, phase: 'landing'
      }
    ];
  }

  buildCourseSteps(courseId) {
    if (courseId === 'free') {
      return [
        {
          type: 'free', stage: 1,
          title: '自由飛行練習',
          desc: '自由體驗各組別環境、風場與視角操作。',
          target: null
        }
      ];
    }

    if (courseId === 'full_exam') {
      return [
        ...this.buildSubjectSteps('course1', true),
        ...this.buildSubjectSteps('course2', true),
        ...this.buildSubjectSteps('course3', true)
      ];
    }

    return this.buildSubjectSteps(courseId, false);
  }

  refreshStepStatus() {
    const step = this.steps[this.stepIndex];
    if (!step) return;

    const lv = this.getLevelCfg();
    const bounds = this.getStepAltBounds(step);
    this.status.altBandMin = bounds.violMin;
    this.status.altBandMax = bounds.violMax;
    this.status.isFullExam = (this.courseId === 'full_exam');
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
      this.status.stepBadge = `${lv.name}模擬考 · 科目 ${this.currentStage}/3 (${this.stepIndex + 1}/${this.steps.length})`;
    } else {
      this.status.stepBadge = `${lv.name} · 步驟 ${this.stepIndex + 1}/${this.steps.length}`;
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
      // G3 興趣點環繞：機頭須持續指向圓心 (cx, cz)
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

  update(dt, physics) {
    const lv = this.getLevelCfg();

    // 專業基本級、G1、G3 測驗期間強制維持 ATTI 姿態模式
    if (this.courseId !== 'free' && !lv.allowGpsInExam && physics.flightMode !== 'ATTI') {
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
        this.finishExam(false, '超過 30 分鐘術科測驗時間上限');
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
      return this.status;
    }

    const bounds = this.getStepAltBounds(step);
    this.status.altBandMin = bounds.violMin;
    this.status.altBandMax = bounds.violMax;
    this.status.isSpraying = Boolean(step.spraying);
    this.status.payloadDropped = this.payloadDropped;

    // 2. 違規與偏離判定
    let violationReason = '';
    const latErr = this.computeLateralError(physics.pos, step);
    this.status.lateralError = latErr;

    if (step.phase === 'cruise') {
      if (physics.pos.y < bounds.violMin) {
        violationReason = `高度過低 (${physics.pos.y.toFixed(1)}m < ${bounds.violMin.toFixed(1)}m)`;
      } else if (physics.pos.y > bounds.violMax) {
        violationReason = `高度過高 (${physics.pos.y.toFixed(1)}m > ${bounds.violMax.toFixed(1)}m)`;
      } else if (latErr > lv.lateralTolerance) {
        violationReason = `偏離航道 (${latErr.toFixed(1)}m > ±${lv.lateralTolerance.toFixed(1)}m)`;
      } else if (step.corridor && step.corridor.mode === 'poi') {
        const poiErr = this.computeTangentHeadingError(physics, step.corridor);
        if (poiErr > 42) {
          violationReason = 'POI 視線偏移：請將機頭持續對準中央興趣點目標台！';
        }
      } else if (step.corridor && step.corridor.mode === 'circle' && physics.getGroundSpeed() > 0.65) {
        const hdgErr = this.computeTangentHeadingError(physics, step.corridor);
        if (hdgErr > lv.fig8HeadingToleranceDeg + 15) {
          violationReason = '8 字航向偏移：請保持機頭順著圓弧切線方向！';
        }
      }
    } else if (step.phase === 'takeoff') {
      if (physics.pos.y > bounds.violMax) {
        violationReason = `爬升過高 (${physics.pos.y.toFixed(1)}m > ${bounds.violMax.toFixed(1)}m)`;
      } else if (latErr > lv.lateralTolerance + 0.4) {
        violationReason = `偏離起飛垂直軸線 (${latErr.toFixed(1)}m)`;
      }
    } else if (step.phase === 'landing') {
      if (latErr > lv.lateralTolerance + 0.5) {
        violationReason = '偏離降落航線：請對準 H 點正上方下降';
      }
    }

    this.status.isCompliant = violationReason === '';
    this.status.violationText = violationReason;

    if (violationReason !== '' && this.violationCooldown <= 0) {
      this.violationCount++;
      if (this.stageStats[this.currentStage]) {
        this.stageStats[this.currentStage].violations++;
      }
      this.score = Math.max(0, this.score - lv.violationPenalty);
      this.violationCooldown = 2.2;
      if (this.audio) this.audio.playWarning();
    }

    // 3. 推進當前步驟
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
          this.score = Math.max(0, this.score - lv.violationPenalty);
          this.violationCooldown = 2.0;
        }
        if (dist <= step.radius) {
          if (this.stageStats[step.stage]) {
            this.stageStats[step.stage].done = true;
          }
          physics.setArmed(false);
          const passed = this.score >= lv.passScore;
          const summaryMsg = passed
            ? `順利通過【${lv.name}】測驗標準（${lv.passScore} 分及格）！`
            : `總分 ${this.score} 分，未達【${lv.name}】及格門檻（${lv.passScore} 分）。`;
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
    this.stepIndex++;
    this.hoverTimer = 0;
    this.lastWholeHoverSec = 0;
    this.status.hoverProgress = 0;
    this.status.hoverRemainSec = 0;

    if (this.stepIndex >= this.steps.length) {
      const lv = this.getLevelCfg();
      this.finishExam(this.score >= lv.passScore, '已完成全數測驗課目！');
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
    this.status.stepBadge = passed ? `PASS · ${lv.name}及格` : `FAIL · 未通過`;
    this.status.stepTitle = passed ? `恭喜通過【${lv.name}】術科測驗！` : `【${lv.name}】測驗結束`;
    this.status.stepDesc = summaryText;

    if (passed && this.audio) this.audio.playCourseComplete();
    else if (this.audio) this.audio.playWarning();

    if (this.callbacks.onCourseFinish) {
      this.callbacks.onCourseFinish({
        passed,
        score: this.score,
        passScore: lv.passScore,
        levelName: lv.name,
        violations: this.violationCount,
        elapsedSec: this.elapsedCourseSec,
        summaryText,
        courseId: this.courseId,
        isFullExam: this.courseId === 'full_exam',
        stageStats: JSON.parse(JSON.stringify(this.stageStats))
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
