/**
 * 台灣民航局（CAA）AC 107-005D 無人多旋翼機術科測驗 1:1 場地規範、考科分級與口試題庫配置
 */
window.CAA_CONFIG = {
  FIELD: {
    H_POS: { x: 0, y: 0, z: 0 },
    H_DIAMETER: 2.0,
    H_RADIUS: 1.0,

    // 考生身後安全禁飛紅線（越過 z > 2.2m 視為飛至應考人後方，重大違失直接淘汰）
    SAFETY_REAR_LINE_Z: 2.2,

    PILOT_POS: { x: 0, y: 0, z: 7.0 },
    PILOT_EYE_HEIGHT: 1.7, // 本模擬器飛手固定站位視高（公尺）
    EXAMINER_POS: { x: 2.6, y: 0, z: 7.2 },

    P4_Z: -8.0,
    CIRCLE_RADIUS: 5.0,
    CORRIDOR_HALF_WIDTH: 2.0,
    LEFT_CENTER: { x: -5.0, z: -8.0 },
    RIGHT_CENTER: { x: 5.0, z: -8.0 },

    CONES: {
      P4: { id: 'P4', x: 0.0,   z: -8.0,  label: 'P4', radius: 0.22, height: 0.46 },
      P1: { id: 'P1', x: -5.0,  z: -13.0, label: 'P1', radius: 0.22, height: 0.46 },
      P2: { id: 'P2', x: -10.0, z: -8.0,  label: 'P2', radius: 0.22, height: 0.46 },
      P3: { id: 'P3', x: -5.0,  z: -3.0,  label: 'P3', radius: 0.22, height: 0.46 },
      P5: { id: 'P5', x: 5.0,   z: -13.0, label: 'P5', radius: 0.22, height: 0.46 },
      P6: { id: 'P6', x: 10.0,  z: -8.0,  label: 'P6', radius: 0.22, height: 0.46 },
      P7: { id: 'P7', x: 5.0,   z: -3.0,  label: 'P7', radius: 0.22, height: 0.46 }
    },

    // I 級五邊的獨立訓練航線：H 起降點基準，約 80×20m、20m 高。
    // y 是各點目標飛行高度；不修改原本 8 字、側飛的角錐或 H 座標。
    RECT_POINTS: {
      M0: { id: 'H', x: 0, y: 1.5, z: 0, label: 'H' },
      R1: { id: 'R1', x: 40, y: 20, z: 0, label: 'R1' },
      R2: { id: 'R2', x: 40, y: 20, z: -20, label: 'R2' },
      R3: { id: 'R3', x: -40, y: 20, z: -20, label: 'R3' },
      R4: { id: 'R4', x: -40, y: 20, z: 0, label: 'R4' }
    },

    // 高級 G1（400呎 / 視距外 BVLOS / 夜航儀表導引，作業高度 10m）
    G1_POINTS: {
      ALT: 10.0,
      W1: { id: 'N1', x: 10.0,  z: -12.0, label: 'N1 航點' },
      W2: { id: 'N2', x: 0.0,   z: -20.0, label: 'N2 遠端點' },
      W3: { id: 'N3', x: -10.0, z: -12.0, label: 'N3 返場點' }
    },

    // 高級 G2（農噴與物件投擲作業，作業高度 3m，行距 4m）
    G2_POINTS: {
      ALT: 3.0,
      S1: { id: 'S1', x: 6.0,  z: -3.5,  label: 'S1' },
      S2: { id: 'S2', x: 6.0,  z: -16.0, label: 'S2' },
      S3: { id: 'S3', x: 2.0,  z: -16.0, label: 'S3' },
      S4: { id: 'S4', x: 2.0,  z: -4.5,  label: 'S4' },
      DROP: { id: 'DROP', x: -6.5, z: -10.0, label: '投擲標靶' }
    },

    // 高級 G3（人群聚集上空 / POI 興趣點環繞，作業高度 8m，圓心 (0, -10)，半徑 6m）
    G3_POI: {
      ALT: 8.0,
      CENTER: { x: 0.0, z: -10.0 },
      RADIUS: 6.0,
      SOUTH: { id: 'POI-S', x: 0.0,  z: -4.0,  heading: 0 },
      WEST:  { id: 'POI-W', x: -6.0, z: -10.0, heading: 90 },
      NORTH: { id: 'POI-N', x: 0.0,  z: -16.0, heading: 180 },
      EAST:  { id: 'POI-E', x: 6.0,  z: -10.0, heading: 270 }
    },

    WINDSOCK_POS: { x: -13.0, y: 0, z: -6.5 },
    WINDSOCK_HEIGHT: 4.4
  },

  // 民航局五大報考級別與組別規範（含視線規定 allowFpvInExam）
  LEVELS: {
    basic: {
      id: 'basic',
      name: '基礎級',
      allowGpsInExam: true,
      allowFpvInExam: false, // 實考全程僅能抬頭目視飛機
      recommendedMode: 'GPS',
      recommendedCam: 'LOS',
      recommendedTilt: 10,
      recommendedWind: 1.2,
      theme: 'day',
      passScore: 70,
      violationPenalty: 4,
      lateralTolerance: 2.0,
      landRadius: 1.15,
      maxLandSpeedY: 1.4,
      headingToleranceDeg: 26,
      fig8HeadingToleranceDeg: 65,
      altViolationMin: 0.5,
      altViolationMax: 3.0,
      defaultCourse: 'course1',
      courses: [
        { value: 'full_exam',    label: '全流程模擬考（四科連貫）' },
        { value: 'course1',      label: '定點起降與四面停懸' },
        { value: 'course_side',  label: '側面懸停及前進後退' },
        { value: 'course2',      label: '8 字水平圓' },
        { value: 'course3',      label: '高度保持五邊飛行' },
        { value: 'course_emerg', label: '緊急處置：突發緊急返航' },
        { value: 'free',         label: '自由飛行' }
      ]
    },
    pro: {
      id: 'pro',
      name: '專業基本級',
      allowGpsInExam: false,
      allowFpvInExam: false, // 基本級全程目視，不得看 FPV 螢幕
      recommendedMode: 'ATTI',
      recommendedCam: 'LOS',
      recommendedTilt: 10,
      recommendedWind: 2.8,
      theme: 'day',
      passScore: 80,
      violationPenalty: 6,
      lateralTolerance: 1.6,
      landRadius: 1.0,
      maxLandSpeedY: 0.95,
      headingToleranceDeg: 18,
      fig8HeadingToleranceDeg: 50,
      altViolationMin: 0.6,
      altViolationMax: 2.8,
      defaultCourse: 'course1',
      courses: [
        { value: 'full_exam',    label: '全流程模擬考（五科連貫）' },
        { value: 'course1',      label: '定點起降與四面停懸' },
        { value: 'course_side',  label: '側面懸停及前進後退' },
        { value: 'course2',      label: '8 字水平圓' },
        { value: 'course3',      label: '高度保持五邊飛行' },
        { value: 'course_emerg', label: '緊急處置：突發緊急返航' },
        { value: 'free',         label: '自由飛行' }
      ]
    },
    g1: {
      id: 'g1',
      name: '高級 G1',
      allowGpsInExam: false,
      allowFpvInExam: true, // G1 允許透過螢幕儀表與燈號導引操作
      recommendedMode: 'ATTI',
      recommendedCam: 'FPV',
      recommendedTilt: 12,
      recommendedWind: 3.2,
      theme: 'night',
      passScore: 75,
      violationPenalty: 5,
      lateralTolerance: 2.4,
      landRadius: 1.0,
      maxLandSpeedY: 1.0,
      headingToleranceDeg: 22,
      fig8HeadingToleranceDeg: 55,
      altViolationMin: 7.2,
      altViolationMax: 13.0,
      missionSpec: { label: 'G1 夜航／視距外任務設定', targetAlt: 10, spacingOrRadius: '航點三角航線', rthAlt: 15 },
      defaultCourse: 'g1_exam',
      courses: [
        { value: 'g1_exam', label: 'G1 模擬考：10m 夜航儀表導引' },
        { value: 'course1', label: '定點起降與四面停懸' },
        { value: 'free',    label: '自由飛行' }
      ]
    },
    g2: {
      id: 'g2',
      name: '高級 G2',
      allowGpsInExam: true,
      allowFpvInExam: false, // G2 農噴投擲以地面目視為主
      recommendedMode: 'GPS',
      recommendedCam: 'LOS',
      recommendedTilt: 25,
      recommendedWind: 2.4,
      theme: 'day',
      passScore: 75,
      violationPenalty: 5,
      lateralTolerance: 1.8,
      landRadius: 1.0,
      maxLandSpeedY: 1.1,
      headingToleranceDeg: 25,
      fig8HeadingToleranceDeg: 60,
      altViolationMin: 1.8,
      altViolationMax: 4.5,
      missionSpec: { label: 'G2 農噴與投擲任務圖卡設定', targetAlt: 3, spacingOrRadius: '行距 4 公尺', rthAlt: 10 },
      defaultCourse: 'g2_exam',
      courses: [
        { value: 'g2_exam', label: 'G2 模擬考：3m 農噴與投擲' },
        { value: 'course3', label: '高度保持五邊飛行' },
        { value: 'free',    label: '自由飛行' }
      ]
    },
    g3: {
      id: 'g3',
      name: '高級 G3',
      allowGpsInExam: false,
      allowFpvInExam: true, // G3 規定觀看 FPV 畫面執行興趣點環繞拍攝
      recommendedMode: 'ATTI',
      recommendedCam: 'FPV',
      recommendedTilt: 32,
      recommendedWind: 2.8,
      theme: 'day',
      passScore: 75,
      violationPenalty: 5,
      lateralTolerance: 2.2,
      landRadius: 1.0,
      maxLandSpeedY: 1.0,
      headingToleranceDeg: 25,
      fig8HeadingToleranceDeg: 55,
      altViolationMin: 5.8,
      altViolationMax: 10.5,
      missionSpec: { label: 'G3 興趣點（POI）任務圖卡設定', targetAlt: 8, spacingOrRadius: '環繞半徑 6 公尺', rthAlt: 15 },
      defaultCourse: 'g3_exam',
      courses: [
        { value: 'g3_exam', label: 'G3 模擬考：8m 興趣點環繞' },
        { value: 'course2', label: '8 字水平圓' },
        { value: 'free',    label: '自由飛行' }
      ]
    }
  },

  // 緊急處置程序口試題庫（依「穩住 → 確認 → 排除 → 安全返降」四步原則設計）
  ORAL_QUESTIONS: [
    {
      q: '飛行途中突然發生「GNSS 衛星定位訊號異常／漂移」時，標準應變步驟為何？',
      options: [
        '立即切換至姿態模式（ATTI）穩住機身，確認高度與相對位置，選擇安全航線手動返場降落',
        '立即關閉馬達電源讓無人機自由落體，避免飛入禁航區',
        '持續推滿油門爬升至 120 公尺高空等待衛星訊號自動恢復'
      ],
      answer: 0
    },
    {
      q: '執行航線任務時遙控器出現「控制鏈路微弱／干擾警報」，應如何處置？',
      options: [
        '保持原地高速旋轉測試訊號死角，並切入人群上空尋找遮蔽',
        '先穩住姿態並調整天線指向對準機體，確認圖傳與操控狀態，必要時中止任務沿安全路線返航降落',
        '立即拔除遙控器電池強制觸發失控保護'
      ],
      answer: 1
    },
    {
      q: '飛行中發現「機身異常抖動或單軸動力異常／低電量警告」時，優先處置原則為何？',
      options: [
        '先柔和修正桿量穩住姿態、避免大角度急轉彎，確認周邊無障礙與人員後，就近選擇安全迫降區或返場平穩降落',
        '加速全油門衝刺把剩餘航點全部飛完再返航',
        '飛至應考人與監評席正後方近距離目視檢查槳葉'
      ],
      answer: 0
    }
  ],

  EXAM: {
    DURATION_SEC: 30 * 60,
    HOVER_REQUIRED_SEC: 5.0,
    ALT_IDEAL_MIN: 1.0,
    ALT_IDEAL_MAX: 2.0,
    ALT_VIOLATION_MIN: 0.5,
    ALT_VIOLATION_MAX: 3.0,
    LATERAL_TOLERANCE: 2.0,
    HEADING_TOLERANCE_DEG: 22,
    FIG8_HEADING_TOLERANCE_DEG: 48,
    SIDE_MAX_HEADING_DEV_DEG: 60, // AC 107-005D：側面進退與五邊飛行機頭偏差逾 60° 持續 1 秒判定失敗
    WIND_SAFETY_MEAN_LIMIT: 7.5,
    WIND_SAFETY_GUST_LIMIT: 10.0
  },

  PHYSICS: {
    MASS: 1.65,
    GRAVITY: 9.81,
    MAX_TILT_DEG: 28,
    MAX_YAW_RATE_DEG: 115,
    MAX_CLIMB_RATE: 3.6,
    MAX_THRUST_RATIO: 2.18,
    MOTOR_TAU: 0.055,
    ATTITUDE_KP: 14.0,
    ATTITUDE_KD: 4.8,
    LINEAR_DRAG: 0.26,
    QUAD_DRAG: 0.085,
    GPS_POS_KP: 0.85,
    GPS_VEL_KP: 1.8,
    GPS_MAX_SPEED: 6.2,
    GPS_MAX_ACCEL: 5.0,
    GPS_ATTITUDE_KP: 48,
    GPS_ATTITUDE_KD: 13.2,
    WIND_ESTIMATE_TAU: 0.38,
    PHYSICS_STEP: 1 / 120
  },

  DEFAULT_CONTROLS: {
    stickMode: 2,
    throttleType: 'center',
    channels: {
      throttle: { axis: 1, invert: true, trim: 0.0, deadzone: 0.05, expo: 0.2 },
      yaw:      { axis: 0, invert: false, trim: 0.0, deadzone: 0.06, expo: 0.25 },
      pitch:    { axis: 3, invert: true, trim: 0.0, deadzone: 0.05, expo: 0.3 },
      roll:     { axis: 2, invert: false, trim: 0.0, deadzone: 0.05, expo: 0.3 }
    },
    aux: {
      arm:    { type: 'button', index: 0 },
      mode:   { type: 'button', index: 4 },
      camera: { type: 'button', index: 3 }
    }
  }
};
