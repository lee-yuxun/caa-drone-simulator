/**
 * 台灣民航局（CAA）AC 107-005D 無人多旋翼機術科測驗 3D 模擬器 — Apple 極簡風格主控制器
 * 完整支援：全考科（含側面懸停進退、突發緊急返航、G1~G3）、四大重大違失淘汰、逐段評等、
 *           3D 自由視角重播與三色軌跡診斷、雙拇指觸控搖桿、蒲福風級與逆光日照模擬、考前 360° 檢查與口試
 */
class CAASimulatorApp {
  constructor() {
    this.PREFS_KEY = 'caa_uav_sim_prefs_v3';
    this.cfg = window.CAA_CONFIG;
    this.audio = new window.SimAudio();

    const container = document.getElementById('canvas-container');
    this.field = new window.CAAFieldScene(container, this.cfg);
    this.physics = new window.DronePhysics(this.cfg);

    this.camera = new THREE.PerspectiveCamera(window.CAAPilotView.fovForAspect(window.innerWidth / window.innerHeight), window.innerWidth / window.innerHeight, 0.08, 450);
    this.cameraMode = 'LOS';
    this.fpvTiltDeg = 10;
    this.losLookTarget = new THREE.Vector3();
    this.losGazeReady = false;

    // 3D 軌跡重播系統
    this.replay = new window.FlightReplaySystem(this.camera, container);

    this._camDesiredFocus = new THREE.Vector3();
    this._camLocalOffset = new THREE.Vector3();
    this._camTiltEuler = new THREE.Euler(0, 0, 0, 'XYZ');
    this._camTiltQuat = new THREE.Quaternion();

    this.pipVisible = false;
    this.touchSticksVisible = Boolean(
      typeof window !== 'undefined' &&
      ((window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
       (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0 && window.innerWidth < 1100))
    );
    this.preflightOpen = false;
    this.calibModalOpen = false;
    this.currentOralAnswered = false;
    this.appSection = 'practical'; // 'practical' | 'written'

    // 民航局學科測驗與題庫系統
    this.written = new window.CAAWrittenExamSystem(this.audio);

    this.gpsPracticeUsed = false;
    this.tempHintTimer = 0;
    this.tempHintMsg = '';

    this.levelTitleMap = {
      basic: '基礎級',
      pro: '專業基本級',
      g1: '高級 G1',
      g2: '高級 G2',
      g3: '高級 G3'
    };

    this.hud = new window.HudRenderer(
      document.getElementById('fpv-osd'),
      document.getElementById('pip-canvas'),
      this.cfg
    );

    this.exam = new window.CAAExamSystem(this.cfg, this.audio, {
      onCourseFinish: (result) => this.showResultModal(result),
      onStageChange: (newStage) => {
        this.field.setCourseVisuals(this.exam.courseId, newStage, this.exam.levelId);
      }
    });

    this.input = new window.InputController(this.cfg.DEFAULT_CONTROLS, {
      onArmToggle: () => {
        if (!this.isModalOrReplayBlocking()) this.toggleArm();
      },
      onSetArmed: (val) => {
        if (!this.isModalOrReplayBlocking()) this.setArmed(val);
      },
      onAutoArmRequest: () => {
        if (!this.isModalOrReplayBlocking() && !this.physics.armed && this.physics.pos.y < 0.05 && !this.exam.completed) {
          this.setArmed(true);
        }
      },
      onModeToggle: () => {
        if (!this.isModalOrReplayBlocking()) this.toggleFlightMode();
      },
      onSetMode: (m) => {
        if (!this.isModalOrReplayBlocking()) this.setFlightMode(m);
      },
      onCameraToggle: () => {
        if (!this.isModalOrReplayBlocking()) this.toggleCamera();
      },
      onReset: () => {
        if (!this.calibModalOpen && !this.preflightOpen) this.resetAll();
      },
      onOpenCalib: () => this.toggleCalibModal(),
      onTogglePip: () => this.togglePip(),
      onTogglePanel: () => this.toggleSettingsPopover(),
      onCloseMenus: () => this.closeAllPopovers(),
      onEscape: () => {
        this.closeAllPopovers();
        if (this.calibModalOpen) {
          this.toggleCalibModal(false);
          return;
        }
        if (this.preflightOpen) {
          this.closePreflightModal();
          return;
        }
        if (this.appSection === 'written') {
          if (this.written.view !== 'home') {
            this.written.returnHome();
            this.renderWrittenView();
          } else {
            this.setAppSection('practical');
          }
          return;
        }
        if (this.replay.active) this.stopReplayMode();
        this.dom.resultModal.classList.remove('open');
      },
      onWrittenKey: (code, ev) => this.handleWrittenShortcut(code, ev),
      onTiltAdjust: (delta) => this.setFpvTilt(this.fpvTiltDeg + delta),
      onCourseSelect: (cid) => {
        if (this.calibModalOpen || this.preflightOpen) return;
        const lv = this.exam.getLevelCfg();
        const found = lv.courses.find((c) => c.value === cid);
        if (found) {
          this.changeCourse(cid, false, false);
        } else if (cid === 'full_exam' && lv.courses[0]) {
          this.changeCourse(lv.courses[0].value, false, false);
        }
      },
      onGamepadChange: (connected, name) => this.updateControllerBadge(connected, name),
      onBindComplete: (type, name, label) => this.refreshCalibModalUI(`${name} 已指定至 ${label}`)
    });

    this.lastFrameTime = performance.now();

    this.cacheDom();
    this.input.bindVirtualTouchPads(
      this.dom.touchPadLeft,
      this.dom.touchKnobLeft,
      this.dom.touchPadRight,
      this.dom.touchKnobRight
    );
    this.bindUiEvents();
    this.restoreUserPrefs();
    this.syncTouchSticksUi();
    this.refreshCalibModalUI();

    window.addEventListener('resize', () => this.onResize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.audio.updateRotor(false, 0);
      } else {
        this.lastFrameTime = performance.now();
      }
    });

    requestAnimationFrame((t) => this.animate(t));
  }

  static getBeaufortNumber(ms) {
    if (ms < 0.3) return 0;
    if (ms < 1.6) return 1;
    if (ms < 3.4) return 2;
    if (ms < 5.5) return 3;
    if (ms < 8.0) return 4;
    if (ms < 10.8) return 5;
    return 6;
  }

  isModalOrReplayBlocking() {
    return this.calibModalOpen || this.preflightOpen || this.replay.active || this.appSection === 'written';
  }

  cacheDom() {
    this.dom = {
      tabPractical: document.getElementById('tab-practical'),
      tabWritten: document.getElementById('tab-written'),
      practicalNavCapsule: document.getElementById('practical-nav-capsule'),
      taskBanner: document.getElementById('task-banner'),

      levelDropdown: document.getElementById('level-dropdown'),
      levelTrigger: document.getElementById('level-trigger'),
      levelLabel: document.getElementById('level-label'),
      levelMenu: document.getElementById('level-menu'),

      courseDropdown: document.getElementById('course-dropdown'),
      courseTrigger: document.getElementById('course-trigger'),
      courseLabel: document.getElementById('course-label'),
      courseMenu: document.getElementById('course-menu'),

      btnReset: document.getElementById('btn-reset'),
      btnSettings: document.getElementById('btn-settings'),
      settingsPopover: document.getElementById('settings-popover'),

      timerText: document.getElementById('exam-timer'),
      ctrlDot: document.getElementById('ctrl-dot'),
      ctrlLabel: document.getElementById('ctrl-label'),

      stageDots: document.getElementById('stage-dots'),
      stageChips: [
        document.getElementById('stage-chip-1'),
        document.getElementById('stage-chip-2'),
        document.getElementById('stage-chip-3'),
        document.getElementById('stage-chip-4'),
        document.getElementById('stage-chip-5')
      ],

      taskMeta: document.getElementById('task-meta'),
      taskTitle: document.getElementById('task-title'),
      taskDesc: document.getElementById('task-desc'),
      hoverWrap: document.getElementById('hover-progress-wrap'),
      hoverFill: document.getElementById('hover-bar-fill'),
      hoverText: document.getElementById('hover-timer-text'),

      calloutBanner: document.getElementById('callout-banner'),
      calloutText: document.getElementById('callout-text'),
      windSafetyBanner: document.getElementById('wind-safety-banner'),
      windSafetyText: document.getElementById('wind-safety-text'),
      violationBanner: document.getElementById('violation-banner'),
      violationText: document.getElementById('violation-text'),

      windSpeedSlider: document.getElementById('slider-wind-speed'),
      windSpeedVal: document.getElementById('val-wind-speed'),
      windDirSlider: document.getElementById('slider-wind-dir'),
      windDirVal: document.getElementById('val-wind-dir'),
      windFixed: document.getElementById('wind-fixed'),
      windRandom: document.getElementById('wind-random'),
      windProfile: document.getElementById('wind-profile'),
      windLive: document.getElementById('wind-live'),
      modeAtti: document.getElementById('mode-atti'),
      modeGps: document.getElementById('mode-gps'),
      modeHelp: document.getElementById('mode-help'),
      sunNormal: document.getElementById('sun-normal'),
      sunSide: document.getElementById('sun-side'),
      sunBacklight: document.getElementById('sun-backlight'),
      fpvTiltSlider: document.getElementById('slider-fpv-tilt'),
      fpvTiltVal: document.getElementById('val-fpv-tilt'),

      chipTrail: document.getElementById('chip-trail'),
      chipRadar: document.getElementById('chip-radar'),
      chipAudio: document.getElementById('chip-audio'),
      chipTouch: document.getElementById('chip-touch'),
      btnOpenWritten: document.getElementById('btn-open-written'),
      btnOpenReplay: document.getElementById('btn-open-replay'),
      btnCalib: document.getElementById('btn-calib'),

      touchSticksLayer: document.getElementById('touch-sticks-layer'),
      touchPadLeft: document.getElementById('touch-pad-left'),
      touchKnobLeft: document.getElementById('touch-knob-left'),
      touchPadRight: document.getElementById('touch-pad-right'),
      touchKnobRight: document.getElementById('touch-knob-right'),

      pipContainer: document.getElementById('pip-container'),
      fpvOsd: document.getElementById('fpv-osd'),

      bottomHud: document.getElementById('bottom-hud'),
      btnArm: document.getElementById('btn-arm'),
      btnMode: document.getElementById('btn-mode'),
      btnCam: document.getElementById('btn-cam'),
      telemAlt: document.getElementById('telem-alt'),
      telemSpd: document.getElementById('telem-spd'),
      telemHdg: document.getElementById('telem-hdg'),

      // 3D 重播控制列
      replayBar: document.getElementById('replay-bar'),
      btnReplayPlay: document.getElementById('btn-replay-play'),
      sliderReplayTime: document.getElementById('slider-replay-time'),
      replayTimeText: document.getElementById('replay-time-text'),
      replayColOffset: document.getElementById('replay-col-offset'),
      replayColSpeed: document.getElementById('replay-col-speed'),
      replayColYaw: document.getElementById('replay-col-yaw'),
      btnReplayExit: document.getElementById('btn-replay-exit'),

      // 考前檢查與緊急處置口試視窗
      preflightModal: document.getElementById('preflight-modal'),
      pfTitle: document.getElementById('pf-title'),
      pfMissionBox: document.getElementById('pf-mission-box'),
      pfMissionTitle: document.getElementById('pf-mission-title'),
      pfMissionDetail: document.getElementById('pf-mission-detail'),
      pfOralQ: document.getElementById('pf-oral-q'),
      pfOralOptions: document.getElementById('pf-oral-options'),
      pfOralFeedback: document.getElementById('pf-oral-feedback'),
      btnPfSkip: document.getElementById('btn-pf-skip'),
      btnPfStart: document.getElementById('btn-pf-start'),

      // 校準視窗
      calibModal: document.getElementById('calib-modal'),
      btnCloseCalib: document.getElementById('btn-close-calib'),
      btnResetCalib: document.getElementById('btn-reset-calib'),
      segMode2: document.getElementById('seg-mode2'),
      segMode1: document.getElementById('seg-mode1'),
      segThrCenter: document.getElementById('seg-thr-center'),
      segThrFpv: document.getElementById('seg-thr-fpv'),
      calibStatusHint: document.getElementById('calib-status-hint'),

      // 成績單與逐段評等視窗
      resultModal: document.getElementById('result-modal'),
      resLevelBadge: document.getElementById('res-level-badge'),
      resultGrade: document.getElementById('result-grade'),
      resultSummary: document.getElementById('result-summary'),
      resScore: document.getElementById('res-score'),
      resViolations: document.getElementById('res-violations'),
      resTime: document.getElementById('res-time'),
      resMode: document.getElementById('res-mode'),
      stageBreakdown: document.getElementById('stage-breakdown'),
      segmentBreakdown: document.getElementById('segment-breakdown'),
      btnResultReplay: document.getElementById('btn-result-replay'),
      btnResultRetry: document.getElementById('btn-result-retry'),
      btnResultClose: document.getElementById('btn-result-close'),

      // 學科測驗工作區 DOM
      writtenWorkspace: document.getElementById('written-workspace'),
      writtenHomeView: document.getElementById('written-home-view'),
      writtenQuizView: document.getElementById('written-quiz-view'),
      writtenReviewView: document.getElementById('written-review-view'),
      btnWhBackFlight: document.getElementById('btn-wh-back-flight'),
      whKpiMastery: document.getElementById('wh-kpi-mastery'),
      whKpiMasterySub: document.getElementById('wh-kpi-mastery-sub'),
      whKpiOrd: document.getElementById('wh-kpi-ord'),
      whKpiPro: document.getElementById('wh-kpi-pro'),
      whKpiMistakes: document.getElementById('wh-kpi-mistakes'),
      whKpiAccSub: document.getElementById('wh-kpi-acc-sub'),
      btnWhClearMistakes: document.getElementById('btn-wh-clear-mistakes'),
      whMistakesBadge: document.getElementById('wh-mistakes-badge'),

      btnWqBack: document.getElementById('btn-wq-back'),
      wqPresetTitle: document.getElementById('wq-preset-title'),
      wqChapterBadge: document.getElementById('wq-chapter-badge'),
      wqProgressText: document.getElementById('wq-progress-text'),
      btnWqFlag: document.getElementById('btn-wq-flag'),
      btnWqSubmit: document.getElementById('btn-wq-submit'),
      wqNavGrid: document.getElementById('wq-nav-grid'),
      wqConfirmBar: document.getElementById('wq-confirm-bar'),
      wqConfirmText: document.getElementById('wq-confirm-text'),
      btnWqConfirmCancel: document.getElementById('btn-wq-confirm-cancel'),
      btnWqConfirmYes: document.getElementById('btn-wq-confirm-yes'),
      wqQuestionText: document.getElementById('wq-question-text'),
      wqOptionsList: document.getElementById('wq-options-list'),
      wqExpBox: document.getElementById('wq-exp-box'),
      wqExpStatus: document.getElementById('wq-exp-status'),
      wqExpText: document.getElementById('wq-exp-text'),
      btnWqPrev: document.getElementById('btn-wq-prev'),
      btnWqNext: document.getElementById('btn-wq-next'),

      wrPresetLabel: document.getElementById('wr-preset-label'),
      wrGradeBadge: document.getElementById('wr-grade-badge'),
      wrScoreNum: document.getElementById('wr-score-num'),
      wrScoreDetail: document.getElementById('wr-score-detail'),
      btnWrRetry: document.getElementById('btn-wr-retry'),
      btnWrHome: document.getElementById('btn-wr-home'),
      wrChapterBars: document.getElementById('wr-chapter-bars'),
      wrFilterAll: document.getElementById('wr-filter-all'),
      wrFilterWrong: document.getElementById('wr-filter-wrong'),
      wrFilterFlagged: document.getElementById('wr-filter-flagged'),
      wrReviewList: document.getElementById('wr-review-list')
    };
  }

  loadUserPrefs() {
    try {
      const raw = localStorage.getItem(this.PREFS_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  saveUserPrefs() {
    try {
      localStorage.setItem(this.PREFS_KEY, JSON.stringify({
        levelId: this.exam.levelId,
        courseId: this.exam.courseId,
        pipVisible: this.pipVisible,
        showTrajectory: this.field.showTrajectory,
        muted: this.audio.muted,
        sunMode: this.field.sunMode,
        windProfile: this.windProfile || 'normal',
        touchSticksVisible: this.touchSticksVisible
      }));
    } catch (e) {
      // Ignore storage errors
    }
  }

  restoreUserPrefs() {
    const prefs = this.loadUserPrefs();
    const initLevel = (prefs && this.cfg.LEVELS[prefs.levelId]) ? prefs.levelId : 'pro';
    this.setExamLevel(initLevel, true, true);

    if (prefs) {
      const lv = this.cfg.LEVELS[initLevel];
      if (prefs.courseId && lv.courses.some((c) => c.value === prefs.courseId)) {
        this.changeCourse(prefs.courseId, true, true);
      }
      if (typeof prefs.pipVisible === 'boolean' && prefs.pipVisible !== this.pipVisible) {
        this.togglePip(true);
      }
      if (typeof prefs.showTrajectory === 'boolean') {
        this.field.showTrajectory = prefs.showTrajectory;
        this.dom.chipTrail.classList.toggle('active', this.field.showTrajectory);
      }
      if (typeof prefs.muted === 'boolean') {
        this.audio.setMuted(prefs.muted);
        this.dom.chipAudio.classList.toggle('active', !prefs.muted);
      }
      if (prefs.sunMode) {
        this.setSunMode(prefs.sunMode, true);
      }
      if (prefs.windProfile) this.setWindProfile(prefs.windProfile, true);
      if (typeof prefs.touchSticksVisible === 'boolean') {
        this.touchSticksVisible = prefs.touchSticksVisible;
      }
    }
  }

  closeAllPopovers() {
    this.dom.levelDropdown.classList.remove('open');
    this.dom.courseDropdown.classList.remove('open');
    this.dom.settingsPopover.classList.add('hidden');
  }

  bindUiEvents() {
    window.addEventListener('pointerdown', () => this.audio.ensureContext(), { once: true });
    window.addEventListener('keydown', () => this.audio.ensureContext(), { once: true });

    // 左上自訂選單互動
    this.dom.levelTrigger.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !this.dom.levelDropdown.classList.contains('open');
      this.closeAllPopovers();
      if (willOpen) this.dom.levelDropdown.classList.add('open');
      this.dom.levelTrigger.blur();
    });

    this.dom.levelMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      const item = e.target.closest('.dropdown-item');
      if (!item) return;
      this.closeAllPopovers();
      this.setExamLevel(item.dataset.value, false, false);
    });

    this.dom.courseTrigger.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !this.dom.courseDropdown.classList.contains('open');
      this.closeAllPopovers();
      if (willOpen) this.dom.courseDropdown.classList.add('open');
      this.dom.courseTrigger.blur();
    });

    this.dom.courseMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      const item = e.target.closest('.dropdown-item');
      if (!item) return;
      this.closeAllPopovers();
      this.changeCourse(item.dataset.value, false, true);
    });

    // 右上控制中心
    this.dom.btnSettings.addEventListener('click', (e) => {
      e.stopPropagation();
      const wasHidden = this.dom.settingsPopover.classList.contains('hidden');
      this.closeAllPopovers();
      if (wasHidden) this.dom.settingsPopover.classList.remove('hidden');
      this.dom.btnSettings.blur();
    });

    this.dom.settingsPopover.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });

    window.addEventListener('pointerdown', (e) => {
      if (
        !e.target.closest('.custom-dropdown') &&
        !e.target.closest('#settings-popover') &&
        !e.target.closest('#btn-settings')
      ) {
        this.closeAllPopovers();
      }
    });

    const blurTarget = (e) => {
      if (e && e.currentTarget && typeof e.currentTarget.blur === 'function') {
        e.currentTarget.blur();
      }
    };
    document.querySelectorAll('#btn-reset, #settings-popover button, #settings-popover input[type="range"], #bottom-hud button, #replay-bar button').forEach((el) => {
      el.addEventListener('pointerup', blurTarget);
      el.addEventListener('click', blurTarget);
    });

    this.dom.btnReset.addEventListener('click', () => {
      this.closeAllPopovers();
      this.resetAll();
    });

    this.dom.btnArm.addEventListener('click', () => this.toggleArm());
    this.dom.btnMode.addEventListener('click', () => this.toggleFlightMode());
    this.dom.btnCam.addEventListener('click', () => this.toggleCamera());

    this.dom.windSpeedSlider.addEventListener('input', (e) => this.setWindSpeed(Number(e.target.value)));
    this.dom.windDirSlider.addEventListener('input', (e) => {
      if (!this.physics.randomWindDirection) {
        this.physics.windFromDeg = Number(e.target.value);
        this.updateWindDirectionUi();
      }
    });
    this.dom.windFixed.addEventListener('click', () => this.setRandomWindDirection(false));
    this.dom.windRandom.addEventListener('click', () => this.setRandomWindDirection(true));
    this.dom.windProfile.addEventListener('change', e => this.setWindProfile(e.target.value));
    this.dom.modeAtti.addEventListener('click', () => this.setFlightMode('ATTI'));
    this.dom.modeGps.addEventListener('click', () => this.setFlightMode('GPS'));

    // 日照方向切換（順光 / 側光 / 逆光）
    this.dom.sunNormal.addEventListener('click', () => this.setSunMode('normal'));
    this.dom.sunSide.addEventListener('click', () => this.setSunMode('side'));
    this.dom.sunBacklight.addEventListener('click', () => this.setSunMode('backlight'));

    this.dom.fpvTiltSlider.addEventListener('input', (e) => this.setFpvTilt(Number(e.target.value)));

    this.dom.chipTrail.addEventListener('click', () => {
      this.field.showTrajectory = !this.field.showTrajectory;
      this.dom.chipTrail.classList.toggle('active', this.field.showTrajectory);
      this.saveUserPrefs();
    });

    this.dom.chipRadar.addEventListener('click', () => this.togglePip());

    this.dom.chipAudio.addEventListener('click', () => {
      const muted = this.audio.toggleMute();
      this.dom.chipAudio.classList.toggle('active', !muted);
      this.saveUserPrefs();
    });

    this.dom.chipTouch.addEventListener('click', () => {
      this.touchSticksVisible = !this.touchSticksVisible;
      this.syncTouchSticksUi();
      this.saveUserPrefs();
    });

    this.dom.btnOpenWritten.addEventListener('click', () => {
      this.closeAllPopovers();
      this.setAppSection('written');
    });

    this.dom.btnOpenReplay.addEventListener('click', () => {
      this.closeAllPopovers();
      if (!this.startReplayMode()) {
        this.showTempHint('尚無飛行軌跡紀錄，請先起飛飛行一段距離');
      }
    });

    this.dom.btnCalib.addEventListener('click', () => {
      this.closeAllPopovers();
      this.toggleCalibModal(true);
    });

    // 3D 軌跡重播控制列事件
    this.dom.btnReplayPlay.addEventListener('click', () => {
      this.replay.togglePlay();
      this.dom.btnReplayPlay.textContent = this.replay.playing ? '暫停' : '播放';
    });

    this.dom.sliderReplayTime.addEventListener('input', (e) => {
      this.replay.playing = false;
      this.dom.btnReplayPlay.textContent = '播放';
      this.replay.seekRatio(Number(e.target.value) / 1000);
    });

    const setTrailModeBtn = (mode) => {
      this.field.setTrajectoryColorMode(mode);
      this.dom.replayColOffset.classList.toggle('active', mode === 'offset');
      this.dom.replayColSpeed.classList.toggle('active', mode === 'speed');
      this.dom.replayColYaw.classList.toggle('active', mode === 'yaw');
    };
    this.dom.replayColOffset.addEventListener('click', () => setTrailModeBtn('offset'));
    this.dom.replayColSpeed.addEventListener('click', () => setTrailModeBtn('speed'));
    this.dom.replayColYaw.addEventListener('click', () => setTrailModeBtn('yaw'));
    this.dom.btnReplayExit.addEventListener('click', () => this.stopReplayMode());

    // 考前 360° 檢查與口試視窗按鈕
    this.dom.btnPfSkip.addEventListener('click', () => this.closePreflightModal());
    this.dom.btnPfStart.addEventListener('click', () => this.closePreflightModal());

    // 遙控器設定視窗事件
    this.dom.btnCloseCalib.addEventListener('click', () => this.toggleCalibModal(false));
    this.dom.calibModal.addEventListener('click', (e) => {
      if (e.target === this.dom.calibModal) this.toggleCalibModal(false);
    });

    this.dom.btnResetCalib.addEventListener('click', () => {
      this.input.resetToDefault(this.cfg.DEFAULT_CONTROLS);
      this.refreshCalibModalUI('已重置為預設配置');
    });

    this.dom.segMode2.addEventListener('click', () => {
      this.input.applyStickModePreset(2);
      this.refreshCalibModalUI('已設為 Mode 2 美國手');
    });
    this.dom.segMode1.addEventListener('click', () => {
      this.input.applyStickModePreset(1);
      this.refreshCalibModalUI('已設為 Mode 1 日本手');
    });

    this.dom.segThrCenter.addEventListener('click', () => {
      this.input.config.throttleType = 'center';
      this.input.saveConfig();
      this.refreshCalibModalUI('已設為回中定高油門');
    });
    this.dom.segThrFpv.addEventListener('click', () => {
      this.input.config.throttleType = 'fpv';
      this.input.saveConfig();
      this.refreshCalibModalUI('已設為 FPV 全行程油門');
    });

    ['throttle', 'yaw', 'pitch', 'roll'].forEach((ch) => {
      document.getElementById(`ch-axis-${ch}`).addEventListener('change', (e) => {
        this.input.config.channels[ch].axis = Number(e.target.value);
        this.input.saveConfig();
        e.target.blur();
      });
      document.getElementById(`ch-inv-${ch}`).addEventListener('change', (e) => {
        this.input.config.channels[ch].invert = e.target.checked;
        this.input.saveConfig();
      });
      document.getElementById(`ch-detect-${ch}`).addEventListener('click', () => {
        this.input.startListening('channel', ch);
        this.dom.calibStatusHint.textContent = `請推動遙控器「${ch.toUpperCase()}」搖桿軸…`;
      });
      document.getElementById(`ch-trim-${ch}`).addEventListener('input', (e) => {
        this.input.config.channels[ch].trim = THREE.MathUtils.clamp(Number(e.target.value) || 0, -0.35, 0.35);
        this.input.saveConfig();
      });
      document.getElementById(`ch-dz-${ch}`).addEventListener('input', (e) => {
        this.input.config.channels[ch].deadzone = THREE.MathUtils.clamp(Number(e.target.value) || 0, 0, 0.35);
        this.input.saveConfig();
      });
      document.getElementById(`ch-expo-${ch}`).addEventListener('input', (e) => {
        this.input.config.channels[ch].expo = THREE.MathUtils.clamp(Number(e.target.value) || 0, 0, 0.85);
        this.input.saveConfig();
      });
    });

    ['arm', 'mode', 'camera'].forEach((auxKey) => {
      document.getElementById(`aux-bind-${auxKey}`).addEventListener('click', () => {
        this.input.startListening('aux', auxKey);
        this.dom.calibStatusHint.textContent = `請撥動實體開關或按下按鈕以指定「${auxKey.toUpperCase()}」…`;
      });
    });

    // 結算成績單按鈕
    this.dom.btnResultReplay.addEventListener('click', () => {
      this.dom.resultModal.classList.remove('open');
      if (!this.startReplayMode()) {
        this.showTempHint('本次測驗無可重播之飛行軌跡');
      }
    });
    this.dom.btnResultRetry.addEventListener('click', () => {
      this.dom.resultModal.classList.remove('open');
      this.resetAll();
    });
    this.dom.btnResultClose.addEventListener('click', () => {
      this.dom.resultModal.classList.remove('open');
    });

    // ==================== 頂部「術科 / 學科」切換與學科面板互動 ====================
    this.dom.tabPractical.addEventListener('click', () => this.setAppSection('practical'));
    this.dom.tabWritten.addEventListener('click', () => this.setAppSection('written'));
    this.dom.btnWhBackFlight.addEventListener('click', () => this.setAppSection('practical'));

    this.dom.writtenHomeView.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => this.startWrittenPreset(btn.dataset.preset));
    });

    this.dom.btnWhClearMistakes.addEventListener('click', () => {
      this.written.clearWrongAndBookmarks();
      this.renderWrittenHome();
      this.showTempHint('已重置學科錯題與收藏紀錄');
    });

    this.dom.btnWqBack.addEventListener('click', () => {
      this.written.returnHome();
      this.renderWrittenView();
    });

    this.dom.btnWqFlag.addEventListener('click', () => {
      this.written.toggleFlagCurrent();
      this.renderWrittenQuiz();
    });

    this.dom.btnWqSubmit.addEventListener('click', () => this.requestWrittenSubmit());
    this.dom.btnWqConfirmCancel.addEventListener('click', () => {
      this.dom.wqConfirmBar.classList.add('hidden');
    });
    this.dom.btnWqConfirmYes.addEventListener('click', () => {
      this.dom.wqConfirmBar.classList.add('hidden');
      this.written.submitQuiz();
      this.renderWrittenView();
    });

    this.dom.btnWqPrev.addEventListener('click', () => {
      if (this.written.prevQuestion()) {
        this.dom.wqConfirmBar.classList.add('hidden');
        this.renderWrittenQuiz();
      }
    });

    this.dom.btnWqNext.addEventListener('click', () => {
      if (this.written.currentIndex >= this.written.items.length - 1) {
        this.requestWrittenSubmit();
      } else if (this.written.nextQuestion()) {
        this.dom.wqConfirmBar.classList.add('hidden');
        this.renderWrittenQuiz();
      }
    });

    this.dom.btnWrRetry.addEventListener('click', () => {
      if (this.written.currentPreset) {
        this.startWrittenPreset(this.written.currentPreset.id);
      }
    });

    this.dom.btnWrHome.addEventListener('click', () => {
      this.written.returnHome();
      this.renderWrittenView();
    });

    const setReviewFilter = (f) => {
      this.written.reviewFilter = f;
      this.renderWrittenReview();
    };
    this.dom.wrFilterAll.addEventListener('click', () => setReviewFilter('all'));
    this.dom.wrFilterWrong.addEventListener('click', () => setReviewFilter('wrong'));
    this.dom.wrFilterFlagged.addEventListener('click', () => setReviewFilter('flagged'));
  }

  setAppSection(section) {
    const isWritten = section === 'written';
    this.appSection = isWritten ? 'written' : 'practical';
    this.input.setWrittenMode(isWritten);
    this.closeAllPopovers();

    this.dom.tabPractical.classList.toggle('active', !isWritten);
    this.dom.tabWritten.classList.toggle('active', isWritten);

    if (isWritten) {
      if (this.replay.active) this.stopReplayMode();
      if (this.preflightOpen) this.closePreflightModal();
      this.dom.resultModal.classList.remove('open');
      this.setArmed(false);
      this.audio.updateRotor(false, 0);

      this.dom.practicalNavCapsule.classList.add('hidden');
      this.dom.taskBanner.classList.add('hidden');
      this.dom.bottomHud.classList.add('hidden');
      this.dom.fpvOsd.classList.remove('visible');
      this.dom.pipContainer.classList.add('hidden');
      this.dom.calloutBanner.classList.remove('visible');
      this.dom.windSafetyBanner.classList.remove('visible');
      this.dom.writtenWorkspace.classList.remove('hidden');
      this.syncTouchSticksUi();
      this.renderWrittenView();
    } else {
      this.dom.writtenWorkspace.classList.add('hidden');
      this.dom.practicalNavCapsule.classList.remove('hidden');
      this.dom.taskBanner.classList.remove('hidden');
      this.dom.bottomHud.classList.remove('hidden');
      this.dom.fpvOsd.classList.toggle('visible', this.cameraMode === 'FPV');
      this.dom.pipContainer.classList.toggle('hidden', !this.pipVisible);
      this.syncTouchSticksUi();
      this.lastFrameTime = performance.now();
    }
  }

  startWrittenPreset(presetId) {
    const res = this.written.startSession(presetId);
    if (!res.ok) {
      this.showTempHint(res.reason);
      if (this.audio) this.audio.playWarning();
      return;
    }
    this.dom.wqConfirmBar.classList.add('hidden');
    this.renderWrittenView();
  }

  requestWrittenSubmit() {
    if (this.written.view !== 'quiz' || !this.written.currentPreset) return;
    const unanswered = this.written.getUnansweredCount();
    if (this.written.currentPreset.mode === 'mock' && unanswered > 0) {
      this.dom.wqConfirmText.textContent = `尚有 ${unanswered} 題未作答，確定現在交卷計分嗎？`;
      this.dom.wqConfirmBar.classList.remove('hidden');
      return;
    }
    this.dom.wqConfirmBar.classList.add('hidden');
    this.written.submitQuiz();
    this.renderWrittenView();
  }

  handleWrittenShortcut(code, ev) {
    if (this.calibModalOpen) return;
    if (this.written.view !== 'quiz') return;

    const optMap = {
      Digit1: 0, Numpad1: 0, KeyA: 0,
      Digit2: 1, Numpad2: 1, KeyB: 1,
      Digit3: 2, Numpad3: 2, KeyC: 2,
      Digit4: 3, Numpad4: 3, KeyD: 3
    };

    if (Object.prototype.hasOwnProperty.call(optMap, code)) {
      if (ev) ev.preventDefault();
      this.written.selectAnswer(optMap[code]);
      this.renderWrittenQuiz();
      return;
    }

    if (code === 'ArrowLeft') {
      if (ev) ev.preventDefault();
      if (this.written.prevQuestion()) {
        this.dom.wqConfirmBar.classList.add('hidden');
        this.renderWrittenQuiz();
      }
    } else if (code === 'ArrowRight' || code === 'Enter') {
      if (ev) ev.preventDefault();
      if (this.written.currentIndex < this.written.items.length - 1) {
        this.written.nextQuestion();
        this.dom.wqConfirmBar.classList.add('hidden');
        this.renderWrittenQuiz();
      } else if (code === 'Enter') {
        this.requestWrittenSubmit();
      }
    } else if (code === 'KeyF') {
      if (ev) ev.preventDefault();
      this.written.toggleFlagCurrent();
      this.renderWrittenQuiz();
    }
  }

  renderWrittenView() {
    const v = this.written.view;
    this.dom.writtenHomeView.classList.toggle('hidden', v !== 'home');
    this.dom.writtenQuizView.classList.toggle('hidden', v !== 'quiz');
    this.dom.writtenReviewView.classList.toggle('hidden', v !== 'review');

    if (v === 'home') this.renderWrittenHome();
    else if (v === 'quiz') this.renderWrittenQuiz();
    else if (v === 'review') this.renderWrittenReview();
  }

  renderWrittenHome() {
    const st = this.written.stats;
    const totalBank = this.written.bank.length;
    let totalMastered = 0;

    [1, 2, 3, 4].forEach((ch) => {
      const m = this.written.getChapterMastery(ch);
      totalMastered += m.mastered;
      const pctEl = document.getElementById(`wh-ch${ch}-pct`);
      const barEl = document.getElementById(`wh-ch${ch}-bar`);
      if (pctEl) pctEl.textContent = `${m.pct}%`;
      if (barEl) barEl.style.width = `${m.pct}%`;
    });

    const overallPct = totalBank > 0 ? Math.round((totalMastered / totalBank) * 100) : 0;
    this.dom.whKpiMastery.textContent = `${overallPct}%`;
    this.dom.whKpiMasterySub.textContent = `${totalMastered} / ${totalBank} 題已熟練`;

    this.dom.whKpiOrd.textContent = st.bestOrdinary !== null ? `${st.bestOrdinary} 分` : '--';
    this.dom.whKpiPro.textContent = st.bestProfessional !== null ? `${st.bestProfessional} 分` : '--';

    const mistakePoolCount = this.written.getMistakeAndBookmarkPool().length;
    this.dom.whKpiMistakes.textContent = `${mistakePoolCount} 題`;
    this.dom.whMistakesBadge.textContent = `${mistakePoolCount} 題`;

    const accPct = st.totalAnswered > 0 ? Math.round((st.totalCorrect / st.totalAnswered) * 100) : 0;
    this.dom.whKpiAccSub.textContent = st.totalAnswered > 0
      ? `累計 ${st.totalAnswered} 題 · 正確率 ${accPct}%`
      : '累計作答 0 題';
  }

  renderWrittenQuiz() {
    const preset = this.written.currentPreset;
    const item = this.written.getCurrentItem();
    if (!preset || !item) return;

    const isPractice = preset.mode === 'practice';
    const chInfo = this.written.chapters[item.chapter];
    const letters = ['A', 'B', 'C', 'D'];

    this.dom.wqPresetTitle.textContent = preset.title;
    this.dom.wqChapterBadge.textContent = chInfo ? chInfo.title : '綜合';
    this.dom.wqProgressText.textContent = `第 ${this.written.currentIndex + 1} / ${this.written.items.length} 題`;

    this.dom.btnWqFlag.classList.toggle('flagged', item.flagged);
    this.dom.btnWqFlag.textContent = item.flagged ? '已標記' : '標記待查';
    this.dom.btnWqSubmit.textContent = isPractice ? '完成結算' : '交卷計分';

    // 題號矩陣
    this.dom.wqNavGrid.innerHTML = '';
    this.written.items.forEach((it, idx) => {
      const pill = document.createElement('button');
      pill.type = 'button';
      let cls = 'wq-num-pill';
      if (idx === this.written.currentIndex) cls += ' current';
      if (it.flagged) cls += ' flagged';
      if (it.userAnswer !== null) {
        if (isPractice) {
          cls += it.userAnswer === it.correctIndex ? ' prac-ok' : ' prac-bad';
        } else {
          cls += ' answered';
        }
      }
      pill.className = cls;
      pill.textContent = String(idx + 1);
      pill.addEventListener('click', () => {
        this.written.goToIndex(idx);
        this.dom.wqConfirmBar.classList.add('hidden');
        this.renderWrittenQuiz();
      });
      this.dom.wqNavGrid.appendChild(pill);
    });

    // 題幹與四個選項
    this.dom.wqQuestionText.textContent = `${this.written.currentIndex + 1}. ${item.q}`;
    this.dom.wqOptionsList.innerHTML = '';

    item.options.forEach((optText, oIdx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      let cls = 'wq-opt-btn';

      if (item.userAnswer !== null) {
        if (isPractice) {
          if (oIdx === item.correctIndex) cls += ' correct';
          else if (oIdx === item.userAnswer) cls += ' wrong';
        } else if (oIdx === item.userAnswer) {
          cls += ' selected';
        }
      }

      btn.className = cls;
      btn.innerHTML = `<span class="wq-opt-key">${letters[oIdx]}</span><span>${optText}</span>`;
      btn.addEventListener('click', () => {
        this.written.selectAnswer(oIdx);
        this.renderWrittenQuiz();
      });
      this.dom.wqOptionsList.appendChild(btn);
    });

    // 即時練習模式解析區
    if (isPractice && item.userAnswer !== null) {
      const isOk = item.userAnswer === item.correctIndex;
      this.dom.wqExpBox.classList.remove('hidden');
      this.dom.wqExpStatus.className = `wq-exp-status ${isOk ? 'ok' : 'bad'}`;
      this.dom.wqExpStatus.textContent = isOk
        ? `回答正確（正解：${letters[item.correctIndex]}）`
        : `回答錯誤 · 正確答案為（${letters[item.correctIndex]}）`;
      this.dom.wqExpText.textContent = item.exp;
    } else {
      this.dom.wqExpBox.classList.add('hidden');
    }

    this.dom.btnWqPrev.disabled = this.written.currentIndex === 0;
    this.dom.btnWqPrev.style.opacity = this.written.currentIndex === 0 ? '0.42' : '1';
    const isLast = this.written.currentIndex >= this.written.items.length - 1;
    this.dom.btnWqNext.textContent = isLast ? (isPractice ? '完成結算' : '交卷計分') : '下一題';
  }

  renderWrittenReview() {
    const sum = this.written.lastSummary;
    if (!sum) return;

    const letters = ['A', 'B', 'C', 'D'];
    const mm = Math.floor(sum.elapsedSec / 60);
    const ss = sum.elapsedSec % 60;

    this.dom.wrPresetLabel.textContent = `${sum.title} · 測驗評鑑與試題解析`;
    this.dom.wrGradeBadge.textContent = sum.passed ? '合格通過' : '未達及格標準';
    this.dom.wrGradeBadge.className = `wr-grade ${sum.passed ? 'pass' : 'fail'}`;
    this.dom.wrScoreNum.textContent = `${sum.score} 分`;
    this.dom.wrScoreDetail.textContent =
      `答對 ${sum.correctCount} / ${sum.total} 題（及格 ${sum.passScore} 分） · 耗時 ${mm}m ${String(ss).padStart(2, '0')}s`;

    // 四大章節正確率卡片
    this.dom.wrChapterBars.innerHTML = [1, 2, 3, 4].map((chId) => {
      const cb = sum.chapterBreakdown[chId];
      const pct = cb.total > 0 ? Math.round((cb.correct / cb.total) * 100) : 0;
      const valText = cb.total > 0 ? `${cb.correct}/${cb.total} · ${pct}%` : '未涵蓋';
      const barColor = cb.total === 0
        ? 'rgba(255,255,255,0.15)'
        : (pct >= 80 ? 'var(--apple-green)' : (pct >= 60 ? 'var(--apple-orange)' : 'var(--apple-red)'));
      return `
        <div class="wr-ch-card">
          <div style="display:flex;justify-content:space-between;font-size:11.5px;">
            <span style="color:var(--text-secondary);font-weight:500;">${cb.title}</span>
            <span style="font-variant-numeric:tabular-nums;font-weight:600;">${valText}</span>
          </div>
          <div class="wh-bar-track">
            <div class="wh-bar-fill" style="width:${pct}%;background:${barColor};"></div>
          </div>
        </div>
      `;
    }).join('');

    const flaggedCount = this.written.items.filter((it) => it.flagged).length;
    this.dom.wrFilterAll.textContent = `全部 (${sum.total})`;
    this.dom.wrFilterWrong.textContent = `錯題 (${sum.wrongCount})`;
    this.dom.wrFilterFlagged.textContent = `已標記 (${flaggedCount})`;

    const filter = this.written.reviewFilter;
    this.dom.wrFilterAll.classList.toggle('active', filter === 'all');
    this.dom.wrFilterWrong.classList.toggle('active', filter === 'wrong');
    this.dom.wrFilterFlagged.classList.toggle('active', filter === 'flagged');

    const filteredItems = this.written.items
      .map((it, idx) => ({ it, idx }))
      .filter(({ it }) => {
        if (filter === 'wrong') return it.userAnswer !== it.correctIndex;
        if (filter === 'flagged') return it.flagged;
        return true;
      });

    if (filteredItems.length === 0) {
      this.dom.wrReviewList.innerHTML = `
        <div class="wr-item-card" style="text-align:center;color:var(--text-secondary);padding:22px;">
          此篩選條件下沒有題目紀錄
        </div>
      `;
      return;
    }

    this.dom.wrReviewList.innerHTML = '';
    filteredItems.forEach(({ it, idx }) => {
      const isOk = it.userAnswer === it.correctIndex;
      const isUnanswered = it.userAnswer === null;
      const chShort = this.written.chapters[it.chapter] ? this.written.chapters[it.chapter].short : '';
      const tagClass = isOk ? 'grade-best' : 'grade-fail';
      const tagLabel = isOk ? '正確' : (isUnanswered ? '未作答' : '答錯');
      const userAnsText = isUnanswered
        ? '未作答'
        : `(${letters[it.userAnswer]}) ${it.options[it.userAnswer]}`;
      const corrAnsText = `(${letters[it.correctIndex]}) ${it.options[it.correctIndex]}`;

      const card = document.createElement('div');
      card.className = 'wr-item-card';
      card.innerHTML = `
        <div class="wr-item-head">
          <span style="font-size:11.5px;color:var(--text-secondary);font-weight:500;">第 ${idx + 1} 題 · ${chShort}</span>
          <span class="grade-tag ${tagClass}">${tagLabel}</span>
        </div>
        <div class="wr-item-q">${it.q}</div>
        ${!isOk ? `<div class="wr-item-ans" style="color:var(--apple-red);">您的作答：${userAnsText}</div>` : ''}
        <div class="wr-item-ans" style="color:var(--apple-green);">正確答案：${corrAnsText}</div>
        <div class="wq-exp-text" style="padding-top:4px;border-top:0.5px solid rgba(255,255,255,0.08);">${it.exp}</div>
      `;
      this.dom.wrReviewList.appendChild(card);
    });
  }

  syncTouchSticksUi() {
    this.dom.chipTouch.classList.toggle('active', this.touchSticksVisible);
    const hideSticks = !this.touchSticksVisible || this.replay.active || this.appSection === 'written';
    if(hideSticks) this.input.resetVirtualTouchPads?.();
    this.dom.touchSticksLayer.classList.toggle('hidden', hideSticks);
    document.body.classList.toggle('no-touch-hud',hideSticks);
    this.updateTouchLabels();
  }

  updateTouchLabels() {
    const mode2 = this.input.config.stickMode === 2;
    document.getElementById('touch-label-left').textContent = mode2 ? '油門 / 偏航' : '前後 / 偏航';
    document.getElementById('touch-label-right').textContent = mode2 ? '前後 / 左右' : '油門 / 左右';
  }

  setSunMode(mode, skipSave = false) {
    this.field.setSunDirection(mode);
    this.dom.sunNormal.classList.toggle('active', mode === 'normal');
    this.dom.sunSide.classList.toggle('active', mode === 'side');
    this.dom.sunBacklight.classList.toggle('active', mode === 'backlight');
    if (!skipSave) this.saveUserPrefs();
  }

  setWindProfile(profile, skipSave = false) {
    if (!['steady','normal','gusty'].includes(profile)) return;
    this.windProfile = profile;
    this.physics.gustEnabled = profile !== 'steady';
    this.physics.gustIntensity = profile === 'gusty' ? 1.4 : 1;
    this.dom.windProfile.value = profile;
    if (!skipSave) this.saveUserPrefs();
  }

  setRandomWindDirection(enabled) {
    this.physics.setRandomWindDirection(enabled);
    this.updateWindDirectionUi();
  }

  updateWindDirectionUi() {
    const random = this.physics.randomWindDirection;
    const deg = Math.round(this.physics.windFromDeg) % 360;
    const shortWind = window.HudRenderer.windChineseName(deg).split(' ')[0].replace('風', '');
    const direction = `${String(deg).padStart(3, '0')}° ${shortWind}`;
    this.dom.windDirVal.textContent = this.physics.windMeanSpeed === 0 ? '無風' : direction;
    this.dom.windDirSlider.value = deg;
    this.dom.windDirSlider.disabled = random;
    this.dom.windFixed.classList.toggle('active', !random);
    this.dom.windRandom.classList.toggle('active', random);
    this.dom.windFixed.setAttribute('aria-pressed', String(!random));
    this.dom.windRandom.setAttribute('aria-pressed', String(random));
    const speed=this.physics.currentWindSpeed;
    const wind=this.physics.currentWindVec;
    const from=(THREE.MathUtils.radToDeg(Math.atan2(-wind.x,wind.z))+360)%360;
    const live=speed<0.05 ? '即時風：無風' : `即時風：${speed.toFixed(1)} m/s · 來向 ${String(Math.round(from)%360).padStart(3,'0')}°`;
    if (this.dom.windLive.textContent !== live) this.dom.windLive.textContent=live;
  }

  setWindSpeed(val) {
    this.physics.windMeanSpeed = THREE.MathUtils.clamp(val, 0, 12);
    this.dom.windSpeedSlider.value = this.physics.windMeanSpeed;
    const bf = CAASimulatorApp.getBeaufortNumber(this.physics.windMeanSpeed);
    this.dom.windSpeedVal.textContent = `${this.physics.windMeanSpeed.toFixed(1)} m/s · ${bf}級`;
    this.updateWindDirectionUi();
  }

  setExamLevel(levelId, skipSave = false, isBoot = false) {
    const lv = this.cfg.LEVELS[levelId];
    if (!lv) return;

    if (this.replay.active) this.stopReplayMode();
    this.exam.setLevel(levelId);
    this.dom.levelLabel.textContent = this.levelTitleMap[levelId] || lv.name;
    this.dom.levelMenu.querySelectorAll('.dropdown-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.value === levelId);
    });

    this.dom.courseMenu.innerHTML = lv.courses
      .map((c) => `<button type="button" tabindex="-1" class="dropdown-item" data-value="${c.value}">${c.label}</button>`)
      .join('');

    this.field.setLightingTheme(lv.theme || 'day');
    if (isBoot) this.setWindSpeed(0);
    this.setFpvTilt(lv.recommendedTilt);
    this.setCameraMode(lv.recommendedCam, true);
    this.changeCourse(lv.defaultCourse, true, !isBoot);
    this.setFlightMode(lv.recommendedMode, true);
    this.gpsPracticeUsed = this.isSingleCoursePractice() && this.physics.flightMode === 'GPS';

    if (!skipSave) this.saveUserPrefs();
  }

  isGpsLockedByExam() {
    return this.exam.isGpsLockedByExam();
  }

  isFpvLockedByExam() {
    const lv = this.exam.getLevelCfg();
    return this.exam.courseId !== 'free' && lv.allowFpvInExam === false;
  }

  showTempHint(msg, durationSec = 2.4) {
    this.tempHintMsg = msg;
    this.tempHintTimer = durationSec;
  }

  changeCourse(courseId, skipSave = false, allowPreflightSheet = false) {
    if (this.replay.active) this.stopReplayMode();

    const lv = this.exam.getLevelCfg();
    const matched = lv.courses.find((c) => c.value === courseId) || lv.courses[0];
    const finalCourseId = matched ? matched.value : courseId;

    if (matched) {
      this.dom.courseLabel.textContent = matched.label;
    }
    this.dom.courseMenu.querySelectorAll('.dropdown-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.value === finalCourseId);
    });

    this.dom.resultModal.classList.remove('open');
    this.exam.selectCourse(finalCourseId);
    this.gpsPracticeUsed = false;
    this.field.setCourseVisuals(finalCourseId, this.exam.currentStage, this.exam.levelId);
    this.field.setTrajectoryColorMode('offset');

    this.setFlightMode(this.isGpsLockedByExam() ? 'ATTI' : this.physics.flightMode, true);
    if (this.isFpvLockedByExam() && this.cameraMode !== 'LOS') {
      this.setCameraMode('LOS', true);
    }

    this.physics.reset();
    this.losGazeReady = false;
    if (this.cameraMode === 'LOS') this.updateCamera(0);
    this.field.clearTrajectory();
    this.replay.resetRecording();
    this.updateArmUi();

    // 若使用者主動切換至「全流程模擬考」或「G1~G3 模擬考」，開啟考前 360° 檢查與口試快篩卡
    if (allowPreflightSheet && ['full_exam', 'g1_exam', 'g2_exam', 'g3_exam'].includes(finalCourseId)) {
      this.openPreflightModal();
    }

    if (!skipSave) this.saveUserPrefs();
  }

  openPreflightModal() {
    const lv = this.exam.getLevelCfg();
    this.preflightOpen = true;
    this.input.resetVirtualTouchPads?.();
    this.dom.pfTitle.textContent = `${lv.name} · 考前 360° 檢查與口試確認`;

    if (lv.missionSpec) {
      this.dom.pfMissionBox.style.display = 'flex';
      this.dom.pfMissionTitle.textContent = `2. ${lv.missionSpec.label}`;
      this.dom.pfMissionDetail.textContent =
        `設定任務高度：${lv.missionSpec.targetAlt} 公尺 · 航線規格：${lv.missionSpec.spacingOrRadius} · 失控返航高度：${lv.missionSpec.rthAlt} 公尺`;
    } else {
      this.dom.pfMissionBox.style.display = 'none';
    }

    // 隨機抽取一題緊急處置口試題
    const questions = this.cfg.ORAL_QUESTIONS || [];
    const qObj = questions[Math.floor(Math.random() * questions.length)];
    if (qObj) {
      this.dom.pfOralQ.textContent = qObj.q;
      this.dom.pfOralFeedback.textContent = '請點選正確的緊急處置應變回答：';
      this.dom.pfOralOptions.innerHTML = '';
      qObj.options.forEach((optText, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pf-oral-opt';
        btn.textContent = optText;
        btn.addEventListener('click', () => {
          this.dom.pfOralOptions.querySelectorAll('.pf-oral-opt').forEach((b) => {
            b.classList.remove('correct', 'wrong');
          });
          if (idx === qObj.answer) {
            btn.classList.add('correct');
            this.dom.pfOralFeedback.textContent = '回答正確！符合「穩住 → 確認 → 排除 → 安全返降」原則。';
            this.dom.pfOralFeedback.style.color = 'var(--apple-green)';
          } else {
            btn.classList.add('wrong');
            this.dom.pfOralFeedback.textContent = '處置不當，請優先穩住姿態確認狀況並選擇安全返場路線。';
            this.dom.pfOralFeedback.style.color = 'var(--apple-red)';
          }
        });
        this.dom.pfOralOptions.appendChild(btn);
      });
    }

    this.dom.preflightModal.classList.add('open');
  }

  closePreflightModal() {
    this.preflightOpen = false;
    this.dom.preflightModal.classList.remove('open');
    this.lastFrameTime = performance.now();
  }

  startReplayMode() {
    if (!this.replay.enterReplay()) return false;
    this.physics.setArmed(false);
    this.updateArmUi();
    this.audio.updateRotor(false, 0);

    this.field.showTrajectory = true;
    this.field.droneGroup.visible = true;
    this.dom.chipTrail.classList.add('active');
    this.dom.fpvOsd.classList.remove('visible');
    this.dom.bottomHud.classList.add('hidden');
    this.dom.replayBar.classList.remove('hidden');
    this.dom.btnReplayPlay.textContent = '暫停';
    this.syncTouchSticksUi();
    return true;
  }

  stopReplayMode() {
    this.replay.exitReplay();
    this.field.setTrajectoryColorMode('offset');
    this.dom.replayColOffset.classList.add('active');
    this.dom.replayColSpeed.classList.remove('active');
    this.dom.replayColYaw.classList.remove('active');
    this.dom.replayBar.classList.add('hidden');
    this.dom.bottomHud.classList.remove('hidden');
    this.setCameraMode(this.cameraMode, true);
    this.syncTouchSticksUi();
    this.lastFrameTime = performance.now();
  }

  resetAll() {
    this.input.resetVirtualTouchPads?.();
    if (this.replay.active) this.stopReplayMode();
    this.dom.resultModal.classList.remove('open');
    this.physics.reset();
    this.losGazeReady = false;
    if (this.cameraMode === 'LOS') this.updateCamera(0);
    this.exam.resetExamState();
    this.gpsPracticeUsed = this.isSingleCoursePractice() && this.physics.flightMode === 'GPS';
    this.field.setCourseVisuals(this.exam.courseId, this.exam.currentStage, this.exam.levelId);
    this.field.clearTrajectory();
    this.replay.resetRecording();
    this.updateArmUi();
  }

  toggleArm() {
    this.setArmed(!this.physics.armed);
  }

  setArmed(val) {
    this.physics.setArmed(val);
    this.updateArmUi();
  }

  updateArmUi() {
    const armed = this.physics.armed;
    this.dom.btnArm.classList.toggle('armed', armed);
    this.dom.btnArm.textContent = armed ? '運轉中' : '啟動';
  }

  isSingleCoursePractice() {
    return this.exam.courseId !== 'free' &&
      !['full_exam', 'g1_exam', 'g2_exam', 'g3_exam'].includes(this.exam.courseId);
  }

  toggleFlightMode() {
    this.setFlightMode(this.physics.flightMode === 'ATTI' ? 'GPS' : 'ATTI');
  }

  setFlightMode(mode, silent = false) {
    if (mode === 'GPS' && this.isGpsLockedByExam()) {
      if (!silent) {
        const lv = this.exam.getLevelCfg();
        this.showTempHint(`${lv.name}規定全程使用 ATTI 姿態模式`);
        if (this.audio) this.audio.playWarning();
      }
      mode = 'ATTI';
    }

    this.physics.setFlightMode(mode);
    const isAtti = mode === 'ATTI';
    this.dom.btnMode.textContent = isAtti ? 'ATTI' : 'GPS';
    this.dom.btnMode.className = `dock-pill-btn ${isAtti ? 'mode-atti' : 'mode-gps'}`;
    this.dom.modeAtti.classList.toggle('active', isAtti);
    this.dom.modeGps.classList.toggle('active', !isAtti);
    this.dom.modeAtti.setAttribute('aria-pressed', String(isAtti));
    this.dom.modeGps.setAttribute('aria-pressed', String(!isAtti));
    this.dom.modeGps.disabled = this.isGpsLockedByExam();
    this.dom.modeHelp.textContent = this.isGpsLockedByExam() ? '模擬考限 ATTI' : (isAtti ? 'ATTI 姿態' : 'GPS 定位');
    this.dom.btnMode.title = this.isGpsLockedByExam() ? '模擬考限 ATTI' : '切換 ATTI 姿態／GPS 定位（M）';
    if (!isAtti && this.isSingleCoursePractice()) this.gpsPracticeUsed = true;
  }

  toggleCamera() {
    this.setCameraMode(this.cameraMode === 'LOS' ? 'FPV' : 'LOS');
  }

  setCameraMode(mode, silent = false) {
    if (mode === 'FPV' && this.isFpvLockedByExam()) {
      if (!silent) {
        this.showTempHint('術科規定全程抬頭目視飛機，不得觀看 FPV 螢幕（自由飛行或 G1/G3 除外）');
        if (this.audio) this.audio.playWarning();
      }
      mode = 'LOS';
    }

    this.cameraMode = mode;
    this.losGazeReady = false;
    const isLos = mode === 'LOS';
    // The onboard lens is inside the airframe; do not render the external
    // model through the lens. Replay and ground views retain the full model.
    this.field.droneGroup.visible = isLos || this.replay.active;
    this.dom.btnCam.textContent = isLos ? '飛手' : 'FPV';
    this.dom.btnCam.setAttribute('aria-label',isLos?'飛手視角':'FPV 視角');
    this.dom.btnCam.title = isLos ? '固定飛手站位 · 視高 1.7m · 視線追蹤（C 切換）' : '切換視角 (C)';
    this.dom.fpvOsd.classList.toggle('visible', !isLos && !this.replay.active);
    this.camera.fov = isLos ? window.CAAPilotView.fovForAspect(this.camera.aspect) : 88;
    this.camera.updateProjectionMatrix();
    if (isLos) this.updateCamera(0);
  }

  setFpvTilt(deg) {
    this.fpvTiltDeg = THREE.MathUtils.clamp(deg, 0, 45);
    this.dom.fpvTiltSlider.value = this.fpvTiltDeg;
    this.dom.fpvTiltVal.textContent = `${Math.round(this.fpvTiltDeg)}°`;
  }

  togglePip(skipSave = false) {
    this.pipVisible = !this.pipVisible;
    this.dom.chipRadar.classList.toggle('active', this.pipVisible);
    this.dom.pipContainer.classList.toggle('hidden', !this.pipVisible);
    if (!skipSave) this.saveUserPrefs();
  }

  toggleSettingsPopover() {
    const wasHidden = this.dom.settingsPopover.classList.contains('hidden');
    this.closeAllPopovers();
    if (wasHidden) this.dom.settingsPopover.classList.remove('hidden');
  }

  toggleCalibModal(forceState) {
    this.calibModalOpen = forceState !== undefined ? forceState : !this.calibModalOpen;
    this.input.resetVirtualTouchPads?.();
    this.dom.calibModal.classList.toggle('open', this.calibModalOpen);
    if (!this.calibModalOpen) {
      this.input.cancelListening();
      this.lastFrameTime = performance.now();
    } else {
      this.audio.updateRotor(false, 0);
      this.refreshCalibModalUI();
    }
  }

  refreshCalibModalUI(hintMsg) {
    const cfg = this.input.config;
    this.updateTouchLabels();
    this.dom.segMode2.classList.toggle('active', cfg.stickMode === 2);
    this.dom.segMode1.classList.toggle('active', cfg.stickMode === 1);
    this.dom.segThrCenter.classList.toggle('active', cfg.throttleType === 'center');
    this.dom.segThrFpv.classList.toggle('active', cfg.throttleType === 'fpv');

    ['throttle', 'yaw', 'pitch', 'roll'].forEach((ch) => {
      const c = cfg.channels[ch];
      document.getElementById(`ch-axis-${ch}`).value = String(c.axis);
      document.getElementById(`ch-inv-${ch}`).checked = Boolean(c.invert);
      document.getElementById(`ch-trim-${ch}`).value = Number(c.trim).toFixed(2);
      document.getElementById(`ch-dz-${ch}`).value = Number(c.deadzone).toFixed(2);
      document.getElementById(`ch-expo-${ch}`).value = Number(c.expo).toFixed(2);
    });

    ['arm', 'mode', 'camera'].forEach((auxKey) => {
      const b = cfg.aux[auxKey];
      const lbl = document.getElementById(`aux-label-${auxKey}`);
      if (b && b.index !== null && b.index !== undefined) {
        lbl.textContent = b.type === 'axis' ? `Axis ${b.index}` : `Button ${b.index}`;
      } else {
        lbl.textContent = '未指定';
      }
    });

    if (hintMsg && this.dom.calibStatusHint) {
      this.dom.calibStatusHint.textContent = hintMsg;
    }
  }

  updateControllerBadge(connected, name) {
    this.dom.ctrlDot.classList.toggle('connected', connected);
    this.dom.ctrlLabel.textContent = connected
      ? `${name.length > 26 ? `${name.slice(0, 24)}…` : name}`
      : '鍵盤控制中';
  }

  showResultModal(res) {
    this.dom.resLevelBadge.textContent = this.gpsPracticeUsed ? `${res.levelName} · GPS 輔助練習報告` : `${res.levelName} · 測驗評鑑報告`;
    this.dom.resultGrade.textContent = res.passed ? '通過' : (res.disqualified ? '重大違失淘汰' : '未通過');
    this.dom.resultGrade.className = `result-grade ${res.passed ? 'pass' : 'fail'}`;
    this.dom.resultSummary.textContent = this.gpsPracticeUsed ? 'GPS 輔助練習結果，非正式模擬考成績。' + res.summaryText : res.summaryText;
    this.dom.resScore.textContent = res.disqualified ? '直接不及格' : `${res.passed ? '合格' : '未達標'}（${res.score} 分）`;
    this.dom.resScore.className = `telem-val ${res.passed ? '' : 'status-bad'}`;
    this.dom.resViolations.textContent = `${res.violations} 次`;
    const m = Math.floor(res.elapsedSec / 60);
    const s = Math.round(res.elapsedSec % 60);
    this.dom.resTime.textContent = `${m}m ${s}s`;
    this.dom.resMode.textContent = `${res.levelName} · ${this.gpsPracticeUsed ? 'GPS 輔助練習' : this.physics.flightMode}`;

    // 全流程各科總覽
    if (res.isFullExam && res.stageStats) {
      this.dom.stageBreakdown.classList.add('visible');
      const keys = Object.keys(res.stageStats);
      this.dom.stageBreakdown.innerHTML = keys.map((stId) => {
        const st = res.stageStats[stId];
        const sm = Math.floor(st.timeSec / 60);
        const ss = Math.round(st.timeSec % 60);
        return `
          <div class="stage-bd-row">
            <span>${st.name}</span>
            <span style="font-variant-numeric:tabular-nums;">
              ${st.done ? '通過' : '未完成'} · ${sm}m${String(ss).padStart(2, '0')}s · 偏離 ${st.violations}
            </span>
          </div>
        `;
      }).join('');
    } else {
      this.dom.stageBreakdown.classList.remove('visible');
      this.dom.stageBreakdown.innerHTML = '';
    }

    // 逐段精細評等明細
    if (res.segmentGrades && res.segmentGrades.length > 0) {
      this.dom.segmentBreakdown.classList.add('visible');
      const tagClassMap = { '優良': 'grade-best', '合格': 'grade-ok', '擦邊': 'grade-edge', '失格': 'grade-fail' };
      this.dom.segmentBreakdown.innerHTML = res.segmentGrades.map((sg) => `
        <div class="seg-grade-row">
          <div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${sg.detail}">
            <div style="color:var(--text-primary);font-weight:500;">${sg.title}</div>
            <div style="color:var(--text-secondary);font-size:10.5px;">${sg.detail}</div>
          </div>
          <span class="grade-tag ${tagClassMap[sg.grade] || 'grade-ok'}">${sg.grade}</span>
        </div>
      `).join('');
    } else {
      this.dom.segmentBreakdown.classList.remove('visible');
      this.dom.segmentBreakdown.innerHTML = '';
    }

    this.dom.btnResultReplay.style.display = this.replay.hasRecording() ? 'inline-flex' : 'none';
    this.dom.resultModal.classList.add('open');
  }

  updateCamera(dt) {
    if (this.cameraMode === 'LOS') {
      const pPos = this.cfg.FIELD.PILOT_POS;
      this.camera.position.set(pPos.x, this.cfg.FIELD.PILOT_EYE_HEIGHT, pPos.z);

      // 頭部與視線跟著無人機實際座標轉向；眼睛位置、鏡頭焦距不隨飛機移動。
      this._camDesiredFocus.copy(this.physics.pos);
      if (!this.losGazeReady) {
        this.losLookTarget.copy(this._camDesiredFocus);
        this.losGazeReady = true;
      } else {
        this.losLookTarget.lerp(this._camDesiredFocus, window.CAAPilotView.gazeAlpha(dt));
      }
      // 飛至與鏡頭完全重合時保留上個視線方向，避免奇異姿態。
      if (this.camera.position.distanceToSquared(this.losLookTarget) > 0.0001) {
        this.camera.lookAt(this.losLookTarget);
      }
      const targetFov = window.CAAPilotView.fovForAspect(this.camera.aspect);
      if (Math.abs(this.camera.fov - targetFov) > 0.01) {
        this.camera.fov = targetFov;
        this.camera.updateProjectionMatrix();
      }
    } else {
      this._camLocalOffset.set(0, 0.20, -0.17).applyQuaternion(this.physics.quat);
      this.camera.position.copy(this.physics.pos).add(this._camLocalOffset);

      this._camTiltEuler.set(-THREE.MathUtils.degToRad(this.fpvTiltDeg), 0, 0, 'XYZ');
      this._camTiltQuat.setFromEuler(this._camTiltEuler);
      this.camera.quaternion.copy(this.physics.quat).multiply(this._camTiltQuat);
    }
  }

  updateDomHud(dt, examStatus) {
    if (this.tempHintTimer > 0) {
      this.tempHintTimer = Math.max(0, this.tempHintTimer - dt);
    }

    this.dom.timerText.textContent = this.exam.getFormattedRemainingTime();
    this.dom.timerText.classList.toggle('low-time', this.exam.remainingSec < 180);

    this.dom.stageDots.classList.toggle('visible', examStatus.isFullExam);
    if (examStatus.isFullExam) {
      this.dom.stageChips.forEach((chip, i) => {
        if (!chip) return;
        const idx = i + 1;
        chip.style.display = idx <= examStatus.totalStages ? 'inline-block' : 'none';
        const isDone = this.exam.stageStats[idx] && this.exam.stageStats[idx].done;
        const isActive = examStatus.currentStage === idx && !this.exam.completed;
        chip.className = `s-dot ${isDone ? 'done' : (isActive ? 'active' : '')}`;
      });
    }

    if (this.replay.active) {
      this.dom.taskMeta.textContent = '3D 重播';
      this.dom.taskTitle.textContent = '拖曳畫面可 360° 旋轉檢視航跡';
      this.dom.hoverWrap.classList.remove('active');
    } else {
      if (this.exam.courseId === 'free') {
        this.dom.taskMeta.textContent = '自由';
      } else if (this.exam.completed) {
        this.dom.taskMeta.textContent = this.exam.disqualified ? '淘汰' : `${this.exam.score}分`;
      } else {
        this.dom.taskMeta.textContent = `${this.gpsPracticeUsed ? 'GPS練習 · ' : ''}${this.exam.stepIndex + 1}/${this.exam.steps.length}`;
      }
      this.dom.taskTitle.textContent = examStatus.stepTitle;

      if (examStatus.hoverRequired > 0 && !this.exam.completed) {
        this.dom.hoverWrap.classList.add('active');
        this.dom.hoverFill.style.width = `${(examStatus.hoverProgress * 100).toFixed(1)}%`;
        this.dom.hoverText.textContent = `${examStatus.hoverRemainSec.toFixed(1)}s`;
      } else {
        this.dom.hoverWrap.classList.remove('active');
      }
    }

    // 口誦宣告提示
    const showCallout = !this.replay.active && Boolean(examStatus.calloutText);
    this.dom.calloutBanner.classList.toggle('visible', showCallout);
    if (showCallout) {
      this.dom.calloutText.textContent = examStatus.calloutText;
    }

    this.dom.windSafetyBanner.classList.toggle('visible', !this.replay.active && examStatus.windSafetyAlert);
    if (examStatus.windSafetyAlert) {
      this.dom.windSafetyText.textContent = examStatus.windSafetyText;
    }

    const activeViolationMsg = this.replay.active
      ? ''
      : (examStatus.violationText || (this.tempHintTimer > 0 ? this.tempHintMsg : ''));
    const showViol = Boolean(activeViolationMsg);
    this.dom.violationBanner.classList.toggle('visible', showViol);
    if (showViol) {
      this.dom.violationText.textContent = activeViolationMsg;
    }

    const alt = this.replay.active ? this.replay.pose.pos.y : this.physics.pos.y;
    this.dom.telemAlt.innerHTML = `${alt.toFixed(1)}<span class="telem-unit">m</span>`;
    let altClass = 'telem-val';
    if (!this.replay.active && this.physics.armed && alt > 0.2 && (alt < examStatus.altBandMin || alt > examStatus.altBandMax)) {
      altClass += ' status-bad';
    }
    this.dom.telemAlt.className = altClass;

    this.dom.telemSpd.innerHTML = `${this.physics.getGroundSpeed().toFixed(1)}<span class="telem-unit">m/s</span>`;
    const hdg = Math.round(this.physics.getHeadingDeg()) % 360;
    this.dom.telemHdg.textContent = `${String(hdg).padStart(3, '0')}°`;
  }

  updateCalibBars() {
    ['throttle', 'yaw', 'pitch', 'roll'].forEach((ch) => {
      const pv = this.input.channelPreview[ch];
      const bar = document.getElementById(`ch-bar-${ch}`);
      const rawTxt = document.getElementById(`ch-raw-${ch}`);
      const outTxt = document.getElementById(`ch-out-${ch}`);
      if (bar) {
        const pct = pv.out * 50;
        bar.style.left = pct >= 0 ? '50%' : `${50 + pct}%`;
        bar.style.width = `${Math.abs(pct)}%`;
      }
      if (rawTxt) rawTxt.textContent = pv.raw.toFixed(2);
      if (outTxt) outTxt.textContent = pv.out.toFixed(2);
    });
  }

  onResize() {
    this.input.resetVirtualTouchPads?.();
    this.camera.aspect = window.innerWidth / window.innerHeight;
    if (this.cameraMode === 'LOS' && !this.replay.active) {
      this.camera.fov = window.CAAPilotView.fovForAspect(this.camera.aspect);
    }
    this.camera.updateProjectionMatrix();
    this.field.onResize();
    this.hud.resize();
  }

  animate(now) {
    requestAnimationFrame((t) => this.animate(t));

    const dt = Math.min((now - this.lastFrameTime) / 1000, 0.05);
    this.lastFrameTime = now;

    const ctrl = this.input.update(dt);

    // 遙控器校準或考前檢查視窗開啟時暫停物理與測驗計時
    if (this.calibModalOpen || this.preflightOpen) {
      if (this.calibModalOpen) this.updateCalibBars();
      this.field.renderer.render(this.field.scene, this.camera);
      return;
    }

    // 學科測驗模式：背景維持微風考場渲染，更新學科倒數計時與提示，暫停術科物理計時
    if (this.appSection === 'written') {
      if (this.tempHintTimer > 0) {
        this.tempHintTimer = Math.max(0, this.tempHintTimer - dt);
      }
      const autoSubmitted = this.written.tick(dt);
      if (autoSubmitted) {
        this.renderWrittenView();
      }
      this.dom.timerText.textContent = this.written.getFormattedTimer();
      const isLowWrittenTime =
        this.written.view === 'quiz' &&
        this.written.currentPreset &&
        this.written.currentPreset.durationSec > 0 &&
        this.written.remainingSec < 180;
      this.dom.timerText.classList.toggle('low-time', isLowWrittenTime);

      const showToast = this.tempHintTimer > 0 && Boolean(this.tempHintMsg);
      this.dom.violationBanner.classList.toggle('visible', showToast);
      if (showToast) {
        this.dom.violationText.textContent = this.tempHintMsg;
      }

      this.field.update(dt, this.physics, true);
      this.field.renderer.render(this.field.scene, this.camera);
      return;
    }

    // 3D 軌跡重播模式
    if (this.replay.active) {
      const replayPose = this.replay.update(dt);
      if (replayPose) {
        this.field.update(dt, {
          pos: replayPose.pos,
          quat: replayPose.quat,
          armed: replayPose.armed,
          motorThrottle: replayPose.motorThrottle,
          currentWindVec: this.physics.currentWindVec,
          currentWindSpeed: this.physics.currentWindSpeed
        }, true);
      }
      this.dom.sliderReplayTime.value = String(Math.round(this.replay.getProgressRatio() * 1000));
      this.dom.replayTimeText.textContent =
        `${window.FlightReplaySystem.formatTime(this.replay.playTime)} / ${window.FlightReplaySystem.formatTime(this.replay.duration)}`;
      if (!this.replay.playing) {
        this.dom.btnReplayPlay.textContent = '播放';
      }
      this.updateDomHud(dt, this.exam.status);
      this.field.renderer.render(this.field.scene, this.camera);
      return;
    }

    this.physics.step(dt, ctrl);
    if (!this.dom.settingsPopover.classList.contains('hidden')) this.updateWindDirectionUi();
    if (this.physics.armed !== this.dom.btnArm.classList.contains('armed')) {
      this.updateArmUi();
    }

    const examStatus = this.exam.update(dt, this.physics);
    this.replay.record(dt, this.physics);
    this.audio.updateRotor(this.physics.armed, this.physics.motorThrottle);

    this.field.setTargetMarker(examStatus.targetMarker);
    this.field.appendTrajectoryPoint(this.physics.pos, examStatus.isCompliant, {
      latErr: examStatus.lateralError,
      speed: this.physics.getGroundSpeed(),
      yawRateDeg: THREE.MathUtils.radToDeg(this.physics.yawRate || 0)
    });
    this.field.update(dt, this.physics, examStatus.isCompliant, {
      isSpraying: examStatus.isSpraying,
      payloadDropped: examStatus.payloadDropped
    });

    this.updateCamera(dt);
    this.field.renderer.render(this.field.scene, this.camera);

    this.hud.drawFpvOsd(this.physics, this.cameraMode, this.fpvTiltDeg, examStatus);
    if (this.pipVisible) {
      this.hud.drawTopDownRadar(
        this.physics,
        examStatus,
        this.field.trailPositions,
        this.field.trailColors,
        this.field.trailCount,
        this.exam.courseId
      );
    }
    this.updateDomHud(dt, examStatus);
  }
}

window.CAASimulatorApp = CAASimulatorApp;
