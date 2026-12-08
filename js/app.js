/**
 * 台灣民航局（CAA）無人多旋翼機術科測驗 3D 模擬器 — Apple 極簡設計風格主控制器
 * 支援級別：基礎級、專業基本級、高級 G1（視距外/夜航）、高級 G2（投擲/農噴）、高級 G3（人群上空 POI）
 */
class CAASimulatorApp {
  constructor() {
    this.PREFS_KEY = 'caa_uav_sim_prefs_v2';
    this.cfg = window.CAA_CONFIG;
    this.audio = new window.SimAudio();

    const container = document.getElementById('canvas-container');
    this.field = new window.CAAFieldScene(container, this.cfg);
    this.physics = new window.DronePhysics(this.cfg);

    this.camera = new THREE.PerspectiveCamera(54, window.innerWidth / window.innerHeight, 0.08, 450);
    this.cameraMode = 'LOS';
    this.fpvTiltDeg = 10;
    this.losLookTarget = new THREE.Vector3(0, 1.0, -4);

    // 預先配置相機計算暫存向量（零每幀 GC）
    this._camDesiredFocus = new THREE.Vector3();
    this._camLocalOffset = new THREE.Vector3();
    this._camTiltEuler = new THREE.Euler(0, 0, 0, 'XYZ');
    this._camTiltQuat = new THREE.Quaternion();

    // 預設隱藏俯視小雷達，維持極簡純淨視野
    this.pipVisible = false;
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
        if (!this.calibModalOpen) this.toggleArm();
      },
      onSetArmed: (val) => {
        if (!this.calibModalOpen) this.setArmed(val);
      },
      onAutoArmRequest: () => {
        if (!this.calibModalOpen && !this.physics.armed && this.physics.pos.y < 0.05 && !this.exam.completed) {
          this.setArmed(true);
        }
      },
      onModeToggle: () => {
        if (!this.calibModalOpen) this.toggleFlightMode();
      },
      onSetMode: (m) => {
        if (!this.calibModalOpen) this.setFlightMode(m);
      },
      onCameraToggle: () => {
        if (!this.calibModalOpen) this.toggleCamera();
      },
      onReset: () => {
        if (!this.calibModalOpen) this.resetAll();
      },
      onOpenCalib: () => this.toggleCalibModal(),
      onTogglePip: () => this.togglePip(),
      onTogglePanel: () => this.toggleSettingsPopover(),
      onCloseMenus: () => this.closeAllPopovers(),
      onEscape: () => {
        this.closeAllPopovers();
        if (this.calibModalOpen) this.toggleCalibModal(false);
        this.dom.resultModal.classList.remove('open');
      },
      onTiltAdjust: (delta) => this.setFpvTilt(this.fpvTiltDeg + delta),
      onCourseSelect: (cid) => {
        if (this.calibModalOpen) return;
        const lv = this.exam.getLevelCfg();
        const found = lv.courses.find((c) => c.value === cid);
        if (found) {
          this.changeCourse(cid);
        } else if (cid === 'full_exam' && lv.courses[0]) {
          this.changeCourse(lv.courses[0].value);
        }
      },
      onGamepadChange: (connected, name) => this.updateControllerBadge(connected, name),
      onBindComplete: (type, name, label) => this.refreshCalibModalUI(`${name} 已指定至 ${label}`)
    });

    this.calibModalOpen = false;
    this.lastFrameTime = performance.now();

    this.cacheDom();
    this.bindUiEvents();
    this.restoreUserPrefs();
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

  cacheDom() {
    this.dom = {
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
      stageChip1: document.getElementById('stage-chip-1'),
      stageChip2: document.getElementById('stage-chip-2'),
      stageChip3: document.getElementById('stage-chip-3'),

      taskMeta: document.getElementById('task-meta'),
      taskTitle: document.getElementById('task-title'),
      taskDesc: document.getElementById('task-desc'),
      hoverWrap: document.getElementById('hover-progress-wrap'),
      hoverFill: document.getElementById('hover-bar-fill'),
      hoverText: document.getElementById('hover-timer-text'),

      windSafetyBanner: document.getElementById('wind-safety-banner'),
      windSafetyText: document.getElementById('wind-safety-text'),
      violationBanner: document.getElementById('violation-banner'),
      violationText: document.getElementById('violation-text'),

      windSpeedSlider: document.getElementById('slider-wind-speed'),
      windSpeedVal: document.getElementById('val-wind-speed'),
      windDirSlider: document.getElementById('slider-wind-dir'),
      windDirVal: document.getElementById('val-wind-dir'),
      fpvTiltSlider: document.getElementById('slider-fpv-tilt'),
      fpvTiltVal: document.getElementById('val-fpv-tilt'),

      chipTrail: document.getElementById('chip-trail'),
      chipRadar: document.getElementById('chip-radar'),
      chipAudio: document.getElementById('chip-audio'),
      btnCalib: document.getElementById('btn-calib'),

      pipContainer: document.getElementById('pip-container'),
      fpvOsd: document.getElementById('fpv-osd'),

      btnArm: document.getElementById('btn-arm'),
      btnMode: document.getElementById('btn-mode'),
      btnCam: document.getElementById('btn-cam'),
      telemAlt: document.getElementById('telem-alt'),
      telemSpd: document.getElementById('telem-spd'),
      telemHdg: document.getElementById('telem-hdg'),

      calibModal: document.getElementById('calib-modal'),
      btnCloseCalib: document.getElementById('btn-close-calib'),
      btnResetCalib: document.getElementById('btn-reset-calib'),
      segMode2: document.getElementById('seg-mode2'),
      segMode1: document.getElementById('seg-mode1'),
      segThrCenter: document.getElementById('seg-thr-center'),
      segThrFpv: document.getElementById('seg-thr-fpv'),
      calibStatusHint: document.getElementById('calib-status-hint'),

      resultModal: document.getElementById('result-modal'),
      resLevelBadge: document.getElementById('res-level-badge'),
      resultGrade: document.getElementById('result-grade'),
      resultSummary: document.getElementById('result-summary'),
      resScore: document.getElementById('res-score'),
      resViolations: document.getElementById('res-violations'),
      resTime: document.getElementById('res-time'),
      resMode: document.getElementById('res-mode'),
      stageBreakdown: document.getElementById('stage-breakdown'),
      btnResultRetry: document.getElementById('btn-result-retry'),
      btnResultClose: document.getElementById('btn-result-close')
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
        muted: this.audio.muted
      }));
    } catch (e) {
      // Ignore storage errors
    }
  }

  restoreUserPrefs() {
    const prefs = this.loadUserPrefs();
    const initLevel = (prefs && this.cfg.LEVELS[prefs.levelId]) ? prefs.levelId : 'pro';
    this.setExamLevel(initLevel, true);

    if (prefs) {
      const lv = this.cfg.LEVELS[initLevel];
      if (prefs.courseId && lv.courses.some((c) => c.value === prefs.courseId)) {
        this.changeCourse(prefs.courseId, true);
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

    // 左上角自訂選單互動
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
      this.setExamLevel(item.dataset.value);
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
      this.changeCourse(item.dataset.value);
    });

    // 右上控制中心開關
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
    document.querySelectorAll('#btn-reset, #settings-popover button, #settings-popover input[type="range"], #bottom-hud button').forEach((el) => {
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
      this.physics.windFromDeg = Number(e.target.value);
      const shortWind = window.HudRenderer.windChineseName(this.physics.windFromDeg).split(' ')[0].replace('風', '');
      this.dom.windDirVal.textContent = `${String(Math.round(this.physics.windFromDeg)).padStart(3, '0')}° ${shortWind}`;
    });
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

    this.dom.btnCalib.addEventListener('click', () => {
      this.closeAllPopovers();
      this.toggleCalibModal(true);
    });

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

    this.dom.btnResultRetry.addEventListener('click', () => {
      this.dom.resultModal.classList.remove('open');
      this.resetAll();
    });
    this.dom.btnResultClose.addEventListener('click', () => {
      this.dom.resultModal.classList.remove('open');
    });
  }

  setWindSpeed(val) {
    this.physics.windMeanSpeed = THREE.MathUtils.clamp(val, 0, 12);
    this.dom.windSpeedSlider.value = this.physics.windMeanSpeed;
    this.dom.windSpeedVal.textContent = `${this.physics.windMeanSpeed.toFixed(1)} m/s`;
  }

  setExamLevel(levelId, skipSave = false) {
    const lv = this.cfg.LEVELS[levelId];
    if (!lv) return;

    this.exam.setLevel(levelId);
    this.dom.levelLabel.textContent = this.levelTitleMap[levelId] || lv.name;
    this.dom.levelMenu.querySelectorAll('.dropdown-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.value === levelId);
    });

    this.dom.courseMenu.innerHTML = lv.courses
      .map((c) => `<button type="button" tabindex="-1" class="dropdown-item" data-value="${c.value}">${c.label}</button>`)
      .join('');

    this.field.setLightingTheme(lv.theme || 'day');
    this.setWindSpeed(lv.recommendedWind);
    this.setFpvTilt(lv.recommendedTilt);
    this.setCameraMode(lv.recommendedCam);
    this.changeCourse(lv.defaultCourse, true);
    this.setFlightMode(lv.recommendedMode, true);

    if (!skipSave) this.saveUserPrefs();
  }

  isGpsLockedByExam() {
    const lv = this.exam.getLevelCfg();
    return this.exam.courseId !== 'free' && !lv.allowGpsInExam;
  }

  showTempHint(msg, durationSec = 2.2) {
    this.tempHintMsg = msg;
    this.tempHintTimer = durationSec;
  }

  changeCourse(courseId, skipSave = false) {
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
    this.field.setCourseVisuals(finalCourseId, this.exam.currentStage, this.exam.levelId);
    if (this.isGpsLockedByExam() && this.physics.flightMode !== 'ATTI') {
      this.setFlightMode('ATTI', true);
    }
    this.physics.reset();
    this.field.clearTrajectory();
    this.updateArmUi();

    if (!skipSave) this.saveUserPrefs();
  }

  resetAll() {
    this.dom.resultModal.classList.remove('open');
    this.physics.reset();
    this.exam.resetExamState();
    this.field.setCourseVisuals(this.exam.courseId, this.exam.currentStage, this.exam.levelId);
    this.field.clearTrajectory();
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

  toggleFlightMode() {
    this.setFlightMode(this.physics.flightMode === 'ATTI' ? 'GPS' : 'ATTI');
  }

  setFlightMode(mode, silent = false) {
    if (mode === 'GPS' && this.isGpsLockedByExam()) {
      if (!silent) {
        const lv = this.exam.getLevelCfg();
        this.showTempHint(`${lv.name}規定使用 ATTI 姿態模式`);
        if (this.audio) this.audio.playWarning();
      }
      mode = 'ATTI';
    }

    this.physics.setFlightMode(mode);
    const isAtti = mode === 'ATTI';
    this.dom.btnMode.textContent = isAtti ? 'ATTI' : 'GPS';
    this.dom.btnMode.className = `dock-pill-btn ${isAtti ? 'mode-atti' : 'mode-gps'}`;
  }

  toggleCamera() {
    this.setCameraMode(this.cameraMode === 'LOS' ? 'FPV' : 'LOS');
  }

  setCameraMode(mode) {
    this.cameraMode = mode;
    const isLos = mode === 'LOS';
    this.dom.btnCam.textContent = isLos ? '目視' : 'FPV';
    this.dom.fpvOsd.classList.toggle('visible', !isLos);
    if (!isLos) {
      this.camera.fov = 78;
      this.camera.updateProjectionMatrix();
    }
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
    this.dom.resLevelBadge.textContent = `${res.levelName} · 測驗結果`;
    this.dom.resultGrade.textContent = res.passed ? '通過' : '未通過';
    this.dom.resultGrade.className = `result-grade ${res.passed ? 'pass' : 'fail'}`;
    this.dom.resultSummary.textContent = res.summaryText;
    this.dom.resScore.textContent = `${res.score} 分`;
    this.dom.resScore.className = `telem-val ${res.passed ? '' : 'status-bad'}`;
    this.dom.resViolations.textContent = `${res.violations} 次`;
    const m = Math.floor(res.elapsedSec / 60);
    const s = Math.round(res.elapsedSec % 60);
    this.dom.resTime.textContent = `${m}m ${s}s`;
    this.dom.resMode.textContent = `${res.levelName} · ${this.physics.flightMode}`;

    if (res.isFullExam && res.stageStats) {
      this.dom.stageBreakdown.classList.add('visible');
      this.dom.stageBreakdown.innerHTML = [1, 2, 3].map((stId) => {
        const st = res.stageStats[stId];
        const sm = Math.floor(st.timeSec / 60);
        const ss = Math.round(st.timeSec % 60);
        return `
          <div class="stage-bd-row">
            <span>${st.name}</span>
            <span style="font-variant-numeric:tabular-nums;">
              ${sm}m${String(ss).padStart(2, '0')}s · 違失 ${st.violations}
            </span>
          </div>
        `;
      }).join('');
    } else {
      this.dom.stageBreakdown.classList.remove('visible');
      this.dom.stageBreakdown.innerHTML = '';
    }

    this.dom.resultModal.classList.add('open');
  }

  updateCamera(dt) {
    if (this.cameraMode === 'LOS') {
      const pPos = this.cfg.FIELD.PILOT_POS;
      this.camera.position.set(pPos.x, this.cfg.FIELD.PILOT_EYE_HEIGHT, pPos.z);

      this._camDesiredFocus.set(
        this.physics.pos.x * 0.92,
        Math.max(0.45, this.physics.pos.y * 0.88 + 0.15),
        Math.min(2.5, this.physics.pos.z)
      );
      this.losLookTarget.lerp(this._camDesiredFocus, Math.min(1, dt * 8.5));
      this.camera.lookAt(this.losLookTarget);

      const dist = this.camera.position.distanceTo(this.physics.pos);
      const targetFov = THREE.MathUtils.clamp(58 - (dist - 8) * 1.0, 38, 54);
      if (Math.abs(this.camera.fov - targetFov) > 0.05) {
        this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 5);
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
      [
        [1, this.dom.stageChip1],
        [2, this.dom.stageChip2],
        [3, this.dom.stageChip3]
      ].forEach(([idx, chip]) => {
        const isDone = this.exam.stageStats[idx] && this.exam.stageStats[idx].done;
        const isActive = examStatus.currentStage === idx && !this.exam.completed;
        chip.className = `s-dot ${isDone ? 'done' : (isActive ? 'active' : '')}`;
      });
    }

    if (this.exam.courseId === 'free') {
      this.dom.taskMeta.textContent = '自由';
    } else if (this.exam.completed) {
      this.dom.taskMeta.textContent = `${this.exam.score}分`;
    } else {
      this.dom.taskMeta.textContent = `${this.exam.stepIndex + 1}/${this.exam.steps.length}`;
    }

    this.dom.taskTitle.textContent = examStatus.stepTitle;

    if (examStatus.hoverRequired > 0 && !this.exam.completed) {
      this.dom.hoverWrap.classList.add('active');
      this.dom.hoverFill.style.width = `${(examStatus.hoverProgress * 100).toFixed(1)}%`;
      this.dom.hoverText.textContent = `${examStatus.hoverRemainSec.toFixed(1)}s`;
    } else {
      this.dom.hoverWrap.classList.remove('active');
    }

    this.dom.windSafetyBanner.classList.toggle('visible', examStatus.windSafetyAlert);
    if (examStatus.windSafetyAlert) {
      this.dom.windSafetyText.textContent = examStatus.windSafetyText;
    }

    const activeViolationMsg = examStatus.violationText || (this.tempHintTimer > 0 ? this.tempHintMsg : '');
    const showViol = Boolean(activeViolationMsg);
    this.dom.violationBanner.classList.toggle('visible', showViol);
    if (showViol) {
      this.dom.violationText.textContent = activeViolationMsg;
    }

    const alt = this.physics.pos.y;
    this.dom.telemAlt.innerHTML = `${alt.toFixed(1)}<span class="telem-unit">m</span>`;
    let altClass = 'telem-val';
    if (this.physics.armed && alt > 0.2 && (alt < examStatus.altBandMin || alt > examStatus.altBandMax)) {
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
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.field.onResize();
    this.hud.resize();
  }

  animate(now) {
    requestAnimationFrame((t) => this.animate(t));

    const dt = Math.min((now - this.lastFrameTime) / 1000, 0.05);
    this.lastFrameTime = now;

    const ctrl = this.input.update(dt);

    if (this.calibModalOpen) {
      this.updateCalibBars();
      this.field.renderer.render(this.field.scene, this.camera);
      return;
    }

    this.physics.step(dt, ctrl);
    if (this.physics.armed !== this.dom.btnArm.classList.contains('armed')) {
      this.updateArmUi();
    }

    const examStatus = this.exam.update(dt, this.physics);
    this.audio.updateRotor(this.physics.armed, this.physics.motorThrottle);

    this.field.setTargetMarker(examStatus.targetMarker);
    this.field.appendTrajectoryPoint(this.physics.pos, examStatus.isCompliant);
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
