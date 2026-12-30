/**
 * Web Gamepad API（OpenTX / EdgeTX / RadioMaster / BetaFPV 遙控器）與鍵盤雙模輸入控制模組
 * 包含 4 軸即時預覽、Mode 1 / Mode 2 切換、Sub-trim、Deadzone、Expo 指數曲線與 Aux 實體撥桿綁定
 */
class InputController {
  constructor(defaultConfig, callbacks = {}) {
    this.STORAGE_KEY = 'caa_uav_sim_controls_v1';
    this.callbacks = callbacks; // { onArmToggle, onModeToggle, onCameraToggle, onReset, onCourseSelect }

    // 載入已儲存設定或預設值
    this.config = this.loadConfig(defaultConfig);

    // 鍵盤與行動觸控搖桿狀態
    this.keys = new Set();
    this.writtenMode = false;
    this.kbSmoothed = { throttle: 0, yaw: 0, pitch: 0, roll: 0 };
    this.touchSticks = { leftX: 0, leftY: 0, rightX: 0, rightY: 0, leftActive: false, rightActive: false };

    // 手把 / FPV 遙控器狀態
    this.gamepadConnected = false;
    this.gamepadName = '';
    this.gamepadIndex = null;
    this.rawAxes = [0, 0, 0, 0, 0, 0, 0, 0];
    this.rawButtons = [];
    this.prevAuxStates = { arm: null, mode: null, camera: null };

    // 自動偵測綁定狀態 ('throttle'|'yaw'|'pitch'|'roll' 或 aux:'arm'|'mode'|'camera')
    this.listeningTarget = null;
    this.listenBaselineAxes = null;

    // 最終輸出控制量
    this.output = {
      throttle: 0,
      yaw: 0,
      pitch: 0,
      roll: 0,
      throttleType: 'center',
      activeSource: 'keyboard'
    };

    // 供校準視窗顯示的即時通道數值
    this.channelPreview = {
      throttle: { raw: 0, out: 0 },
      yaw: { raw: 0, out: 0 },
      pitch: { raw: 0, out: 0 },
      roll: { raw: 0, out: 0 }
    };

    this.bindEvents();
  }

  loadConfig(defaultCfg) {
    const fallback = JSON.parse(JSON.stringify(defaultCfg));
    try {
      const saved = localStorage.getItem(this.STORAGE_KEY);
      if (!saved) return fallback;
      const parsed = JSON.parse(saved);
      return {
        stickMode: parsed.stickMode || fallback.stickMode,
        throttleType: parsed.throttleType || fallback.throttleType,
        channels: { ...fallback.channels, ...(parsed.channels || {}) },
        aux: { ...fallback.aux, ...(parsed.aux || {}) }
      };
    } catch (e) {
      return fallback;
    }
  }

  saveConfig() {
    try {
      localStorage.setItem(this.STORAGE_KEY, JSON.stringify(this.config));
    } catch (e) {
      // Ignore storage quota errors
    }
  }

  resetToDefault(defaultCfg) {
    this.config = JSON.parse(JSON.stringify(defaultCfg));
    this.saveConfig();
  }

  applyStickModePreset(mode) {
    this.config.stickMode = Number(mode) === 1 ? 1 : 2;
    this.saveConfig();
  }

  setWrittenMode(active) {
    this.writtenMode = Boolean(active);
    if (this.writtenMode) {
      this.keys.clear();
      this.kbSmoothed = { throttle: 0, yaw: 0, pitch: 0, roll: 0 };
    }
  }

  bindEvents() {
    window.addEventListener('gamepadconnected', (e) => {
      this.gamepadIndex = e.gamepad.index;
      this.gamepadConnected = true;
      this.gamepadName = e.gamepad.id;
      // 若偵測到常見 EdgeTX / OpenTX / RadioMaster / BetaFPV 名稱，提示使用者可切換無回中油門
      if (/radiomaster|opentx|edgetx|betafpv|taranis|boxer|tx16|pocket/i.test(e.gamepad.id)) {
        // 保留使用者現有設定，但標記已連線專業控
      }
      if (this.callbacks.onGamepadChange) {
        this.callbacks.onGamepadChange(true, this.gamepadName);
      }
    });

    window.addEventListener('gamepaddisconnected', (e) => {
      if (e.gamepad.index === this.gamepadIndex) {
        this.gamepadConnected = false;
        this.gamepadName = '';
        this.gamepadIndex = null;
        if (this.callbacks.onGamepadChange) {
          this.callbacks.onGamepadChange(false, '');
        }
      }
    });

    const isTextEntry = (el) => {
      if (!el || !el.tagName) return false;
      if (el.tagName === 'TEXTAREA') return true;
      if (el.tagName === 'INPUT') {
        const t = (el.type || '').toLowerCase();
        return ['number', 'text', 'search', 'password', 'email', 'tel'].includes(t);
      }
      return false;
    };

    const flightControlCodes = new Set([
      'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
      'KeyW', 'KeyA', 'KeyS', 'KeyD'
    ]);

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && !e.repeat) {
        if (this.callbacks.onEscape) this.callbacks.onEscape();
        return;
      }

      // 僅在校準視窗之數字/文字輸入框內輸入時略過飛行快捷鍵
      if (isTextEntry(e.target)) return;

      // 學科測驗模式下完全隔離飛行搖桿按鍵，轉交學科作答快捷鍵處理
      if (this.writtenMode) {
        if (!e.repeat && this.callbacks.onWrittenKey) {
          this.callbacks.onWrittenKey(e.code, e);
        }
        return;
      }

      if (flightControlCodes.has(e.code)) {
        e.preventDefault();
        if (this.callbacks.onCloseMenus) this.callbacks.onCloseMenus();
        if (e.target && e.target !== document.body && typeof e.target.blur === 'function') {
          e.target.blur();
        }
      }

      if (!e.repeat) {
        if (e.code === 'Space' && this.callbacks.onArmToggle) this.callbacks.onArmToggle();
        if (e.code === 'KeyC' && this.callbacks.onCameraToggle) this.callbacks.onCameraToggle();
        if (e.code === 'KeyM' && this.callbacks.onModeToggle) this.callbacks.onModeToggle();
        if (e.code === 'KeyR' && this.callbacks.onReset) this.callbacks.onReset();
        if (e.code === 'KeyG' && this.callbacks.onOpenCalib) this.callbacks.onOpenCalib();
        if (e.code === 'KeyP' && this.callbacks.onTogglePip) this.callbacks.onTogglePip();
        if (e.code === 'KeyH' && this.callbacks.onTogglePanel) this.callbacks.onTogglePanel();
        if (e.code === 'BracketLeft' && this.callbacks.onTiltAdjust) this.callbacks.onTiltAdjust(-5);
        if (e.code === 'BracketRight' && this.callbacks.onTiltAdjust) this.callbacks.onTiltAdjust(5);
        if (e.code === 'Digit0' && this.callbacks.onCourseSelect) this.callbacks.onCourseSelect('free');
        if (e.code === 'Digit1' && this.callbacks.onCourseSelect) this.callbacks.onCourseSelect('course1');
        if (e.code === 'Digit2' && this.callbacks.onCourseSelect) this.callbacks.onCourseSelect('course2');
        if (e.code === 'Digit3' && this.callbacks.onCourseSelect) this.callbacks.onCourseSelect('course3');
        if (e.code === 'Digit4' && this.callbacks.onCourseSelect) this.callbacks.onCourseSelect('full_exam');
      }

      this.keys.add(e.code);
    }, { passive: false });

    window.addEventListener('keyup', (e) => {
      if (!isTextEntry(e.target) && ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }
      this.keys.delete(e.code);
    }, { passive: false });

    window.addEventListener('blur', () => {
      this.keys.clear();
    });

    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          this.keys.clear();
        }
      });
    }
  }

  /**
   * 計算單一通道：中立點微調 (Sub-trim) -> 死區 (Deadzone) -> 指數曲線 (Expo)
   */
  processAxis(rawVal, chCfg, isFpvThrottle = false) {
    let v = (rawVal || 0) * (chCfg.invert ? -1 : 1);
    v = THREE.MathUtils.clamp(v + (Number(chCfg.trim) || 0), -1, 1);

    if (isFpvThrottle) {
      // 全行程無回中油門：僅套用底端死區與柔和曲線，不以 0 為死區中心
      const norm = (v + 1) * 0.5; // 0 ~ 1
      const dz = Number(chCfg.deadzone) || 0;
      if (norm <= dz * 0.5) return -1;
      const expo = THREE.MathUtils.clamp(Number(chCfg.expo) || 0, 0, 0.85);
      // 以 0.5 中點做對稱柔和 Expo 讓 1~2m 定高微操更細膩
      const centered = (norm - 0.5) * 2;
      const curved = (1 - expo) * centered + expo * Math.pow(centered, 3);
      return THREE.MathUtils.clamp(curved, -1, 1);
    }

    const dz = THREE.MathUtils.clamp(Number(chCfg.deadzone) || 0, 0, 0.35);
    const absV = Math.abs(v);
    if (absV <= dz) return 0;

    const sign = Math.sign(v);
    const norm = (absV - dz) / (1 - dz);
    const expo = THREE.MathUtils.clamp(Number(chCfg.expo) || 0, 0, 0.85);
    const curved = (1 - expo) * norm + expo * (norm * norm * norm);
    return THREE.MathUtils.clamp(sign * curved, -1, 1);
  }

  startListening(type, name) {
    this.listeningTarget = { type, name };
    this.listenBaselineAxes = [...this.rawAxes];
  }

  cancelListening() {
    this.listeningTarget = null;
    this.listenBaselineAxes = null;
  }

  pollGamepad() {
    if (!navigator.getGamepads) return null;
    const pads = navigator.getGamepads();
    let pad = this.gamepadIndex !== null ? pads[this.gamepadIndex] : null;
    if (!pad) {
      for (let i = 0; i < pads.length; i++) {
        if (pads[i] && pads[i].connected) {
          pad = pads[i];
          this.gamepadIndex = i;
          if (!this.gamepadConnected) {
            this.gamepadConnected = true;
            this.gamepadName = pad.id;
            if (this.callbacks.onGamepadChange) this.callbacks.onGamepadChange(true, pad.id);
          }
          break;
        }
      }
    }
    if (!pad) return null;

    this.rawAxes = pad.axes.map((a) => Number(a) || 0);
    this.rawButtons = pad.buttons.map((b) => Boolean(b && (b.pressed || b.value > 0.6)));

    // 若正在進行自動軸向或撥桿偵測
    if (this.listeningTarget) {
      if (this.listeningTarget.type === 'channel') {
        for (let i = 0; i < this.rawAxes.length; i++) {
          const base = (this.listenBaselineAxes && this.listenBaselineAxes[i]) || 0;
          if (Math.abs(this.rawAxes[i] - base) > 0.42) {
            this.config.channels[this.listeningTarget.name].axis = i;
            this.saveConfig();
            const boundName = this.listeningTarget.name;
            this.cancelListening();
            if (this.callbacks.onBindComplete) this.callbacks.onBindComplete('channel', boundName, `Axis ${i}`);
            break;
          }
        }
      } else if (this.listeningTarget.type === 'aux') {
        // 先檢查按鈕觸發
        for (let b = 0; b < this.rawButtons.length; b++) {
          if (this.rawButtons[b]) {
            this.config.aux[this.listeningTarget.name] = { type: 'button', index: b };
            this.saveConfig();
            const boundName = this.listeningTarget.name;
            this.cancelListening();
            if (this.callbacks.onBindComplete) this.callbacks.onBindComplete('aux', boundName, `Button ${b}`);
            return pad;
          }
        }
        // 再檢查 OpenTX / EdgeTX 常見 Aux 軸撥桿 (Axis 4~7 跳變)
        for (let a = 0; a < this.rawAxes.length; a++) {
          const base = (this.listenBaselineAxes && this.listenBaselineAxes[a]) || 0;
          if (Math.abs(this.rawAxes[a] - base) > 0.55) {
            this.config.aux[this.listeningTarget.name] = { type: 'axis', index: a };
            this.saveConfig();
            const boundName = this.listeningTarget.name;
            this.cancelListening();
            if (this.callbacks.onBindComplete) this.callbacks.onBindComplete('aux', boundName, `Axis ${a}`);
            return pad;
          }
        }
      }
    }

    // 處理 Aux 實體開關觸發
    ['arm', 'mode', 'camera'].forEach((auxKey) => {
      const binding = this.config.aux[auxKey];
      if (!binding || binding.index === null || binding.index === undefined || binding.index < 0) return;

      if (binding.type === 'button') {
        const pressed = Boolean(this.rawButtons[binding.index]);
        if (this.prevAuxStates[auxKey] === false && pressed) {
          if (auxKey === 'arm' && this.callbacks.onArmToggle) this.callbacks.onArmToggle();
          if (auxKey === 'mode' && this.callbacks.onModeToggle) this.callbacks.onModeToggle();
          if (auxKey === 'camera' && this.callbacks.onCameraToggle) this.callbacks.onCameraToggle();
        }
        this.prevAuxStates[auxKey] = pressed;
      } else if (binding.type === 'axis') {
        // 實體 2 段 / 3 段撥桿軸值 (> 0.25 視為 ON，邊緣切換時觸發對應狀態)
        const val = this.rawAxes[binding.index] || 0;
        const high = val > 0.25;
        if (this.prevAuxStates[auxKey] !== null && this.prevAuxStates[auxKey] !== high) {
          if (auxKey === 'arm' && this.callbacks.onSetArmed) this.callbacks.onSetArmed(high);
          else if (auxKey === 'arm' && this.callbacks.onArmToggle) this.callbacks.onArmToggle();
          if (auxKey === 'mode' && this.callbacks.onSetMode) this.callbacks.onSetMode(high ? 'GPS' : 'ATTI');
          else if (auxKey === 'mode' && this.callbacks.onModeToggle) this.callbacks.onModeToggle();
          if (auxKey === 'camera' && this.callbacks.onCameraToggle) this.callbacks.onCameraToggle();
        }
        this.prevAuxStates[auxKey] = high;
      }
    });

    return pad;
  }

  /**
   * 綁定行動裝置雙拇指虛擬觸控搖桿（支援雙指獨立 Pointer ID 同步多點觸控與自動回中）
   */
  bindVirtualTouchPads(leftPad, leftKnob, rightPad, rightKnob) {
    const resetters = [];
    const setupPad = (padEl, knobEl, side) => {
      if (!padEl || !knobEl || !padEl.addEventListener) return;
      let activePointerId = null;
      let centerX = 0;
      let centerY = 0;
      let maxRadius = 42;

      const updateStickFromEvent = (e) => {
        const dx = (e.clientX || 0) - centerX;
        const dy = (e.clientY || 0) - centerY;
        const dist = Math.hypot(dx, dy);
        const clampedDist = Math.min(dist, maxRadius);
        const angle = dist > 1e-4 ? Math.atan2(dy, dx) : 0;
        const ox = Math.cos(angle) * clampedDist;
        const oy = Math.sin(angle) * clampedDist;

        const nx = THREE.MathUtils.clamp(ox / maxRadius, -1, 1);
        const ny = THREE.MathUtils.clamp(-oy / maxRadius, -1, 1); // 向上為正

        if (side === 'left') {
          this.touchSticks.leftX = nx;
          this.touchSticks.leftY = ny;
        } else {
          this.touchSticks.rightX = nx;
          this.touchSticks.rightY = ny;
        }
        knobEl.style.transform = `translate(calc(-50% + ${ox.toFixed(1)}px), calc(-50% + ${oy.toFixed(1)}px))`;
      };

      const resetPad = () => {
        const oldId = activePointerId;
        activePointerId = null;
        if (oldId !== null && padEl.hasPointerCapture?.(oldId)) {
          try { padEl.releasePointerCapture(oldId); } catch (_) {}
        }
        if (side === 'left') {
          this.touchSticks.leftX = 0;
          this.touchSticks.leftY = 0;
          this.touchSticks.leftActive = false;
        } else {
          this.touchSticks.rightX = 0;
          this.touchSticks.rightY = 0;
          this.touchSticks.rightActive = false;
        }
        knobEl.style.transform = 'translate(-50%, -50%)';
      };

      padEl.addEventListener('pointerdown', (e) => {
        if (activePointerId !== null) return;
        e.preventDefault();
        e.stopPropagation();
        activePointerId = e.pointerId !== undefined ? e.pointerId : 1;
        if (padEl.setPointerCapture && e.pointerId !== undefined) {
          try { padEl.setPointerCapture(e.pointerId); } catch (_) {}
        }
        const rect = padEl.getBoundingClientRect ? padEl.getBoundingClientRect() : { left: 0, top: 0, width: 116, height: 116 };
        centerX = rect.left + rect.width / 2;
        centerY = rect.top + rect.height / 2;
        // Same full-scale signal at the edge of each responsive pad.
        const knob = knobEl.getBoundingClientRect();
        maxRadius = Math.max(12,(Math.min(rect.width,rect.height)-Math.max(knob.width,knob.height))/2-2);
        if (side === 'left') this.touchSticks.leftActive = true;
        else this.touchSticks.rightActive = true;
        updateStickFromEvent(e);
      });

      padEl.addEventListener('pointermove', (e) => {
        const pid = e.pointerId !== undefined ? e.pointerId : 1;
        if (activePointerId === null || pid !== activePointerId) return;
        e.preventDefault();
        updateStickFromEvent(e);
      });

      padEl.addEventListener('pointerup', (e) => {
        const pid = e.pointerId !== undefined ? e.pointerId : 1;
        if (pid === activePointerId) resetPad();
      });

      padEl.addEventListener('pointercancel', (e) => { if (e.pointerId === activePointerId) resetPad(); });
      padEl.addEventListener('lostpointercapture', (e) => { if (e.pointerId === activePointerId) resetPad(); });
      padEl.addEventListener('contextmenu', e=>e.preventDefault());
      resetters.push(resetPad);
    };

    setupPad(leftPad, leftKnob, 'left');
    setupPad(rightPad, rightKnob, 'right');
    this.resetVirtualTouchPads = () => {
      const active = this.touchSticks.leftActive || this.touchSticks.rightActive;
      resetters.forEach(fn=>fn());
      if (active) this.kbSmoothed = {throttle:0,yaw:0,pitch:0,roll:0};
    };
    window.addEventListener('blur',this.resetVirtualTouchPads);
    document.addEventListener('visibilitychange',()=>{ if(document.hidden) this.resetVirtualTouchPads(); });
  }

  update(dt) {
    const pad = this.pollGamepad();

    // 1. 鍵盤與行動觸控搖桿輸入計算（支援 Mode 2 / Mode 1 搖桿手位對應）
    const fineScale = (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) ? 0.48 : 0.85;
    const isMode2 = this.config.stickMode === 2;

    const kbLeftV = ((this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0)) * fineScale;
    const kbLeftH = ((this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0)) * fineScale;
    const kbRightV = ((this.keys.has('ArrowUp') ? 1 : 0) - (this.keys.has('ArrowDown') ? 1 : 0)) * fineScale;
    const kbRightH = ((this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('ArrowLeft') ? 1 : 0)) * fineScale;

    const touchActive = this.touchSticks.leftActive || this.touchSticks.rightActive;
    const leftVert = touchActive ? this.touchSticks.leftY : kbLeftV;
    const leftHoriz = touchActive ? this.touchSticks.leftX : kbLeftH;
    const rightVert = touchActive ? this.touchSticks.rightY : kbRightV;
    const rightHoriz = touchActive ? this.touchSticks.rightX : kbRightH;

    const kbTarget = {
      throttle: isMode2 ? leftVert : rightVert,
      yaw: leftHoriz,
      pitch: isMode2 ? rightVert : leftVert,
      roll: rightHoriz
    };

    const smoothRate = touchActive ? Math.min(1, dt * 22) : Math.min(1, dt * 13);
    this.kbSmoothed.throttle += (kbTarget.throttle - this.kbSmoothed.throttle) * smoothRate;
    this.kbSmoothed.yaw += (kbTarget.yaw - this.kbSmoothed.yaw) * smoothRate;
    this.kbSmoothed.pitch += (kbTarget.pitch - this.kbSmoothed.pitch) * smoothRate;
    this.kbSmoothed.roll += (kbTarget.roll - this.kbSmoothed.roll) * smoothRate;

    const kbOrTouchActive = touchActive || (Math.abs(kbLeftV) + Math.abs(kbLeftH) + Math.abs(kbRightV) + Math.abs(kbRightH) > 0);

    // 若玩家在地面未解鎖直接推升油門，自動解鎖起飛
    if (kbOrTouchActive && kbTarget.throttle > 0.22 && this.callbacks.onAutoArmRequest) {
      this.callbacks.onAutoArmRequest();
    }

    // 2. 手把 / 遙控器通道計算
    let gpOut = { throttle: 0, yaw: 0, pitch: 0, roll: 0 };
    const isFpvThr = this.config.throttleType === 'fpv';

    if (pad) {
      ['throttle', 'yaw', 'pitch', 'roll'].forEach((ch) => {
        const cfg = this.config.channels[ch];
        const raw = this.rawAxes[cfg.axis] || 0;
        const out = this.processAxis(raw, cfg, ch === 'throttle' && isFpvThr);
        this.channelPreview[ch].raw = raw;
        this.channelPreview[ch].out = out;
        gpOut[ch] = out;
      });
    } else {
      ['throttle', 'yaw', 'pitch', 'roll'].forEach((ch) => {
        this.channelPreview[ch].raw = this.kbSmoothed[ch];
        this.channelPreview[ch].out = this.kbSmoothed[ch];
      });
    }

    // 3. 混合輸出
    if (pad && !kbOrTouchActive) {
      this.output.throttle = gpOut.throttle;
      this.output.yaw = gpOut.yaw;
      this.output.pitch = gpOut.pitch;
      this.output.roll = gpOut.roll;
      this.output.throttleType = this.config.throttleType;
      this.output.activeSource = 'gamepad';
    } else {
      this.output.throttle = Math.abs(this.kbSmoothed.throttle) < 0.005 ? 0 : this.kbSmoothed.throttle;
      this.output.yaw = Math.abs(this.kbSmoothed.yaw) < 0.005 ? 0 : this.kbSmoothed.yaw;
      this.output.pitch = Math.abs(this.kbSmoothed.pitch) < 0.005 ? 0 : this.kbSmoothed.pitch;
      this.output.roll = Math.abs(this.kbSmoothed.roll) < 0.005 ? 0 : this.kbSmoothed.roll;
      this.output.throttleType = 'center';
      this.output.activeSource = touchActive ? 'touch' : 'keyboard';
    }

    return this.output;
  }

  /**
   * 依據當前 Mode 2 (美國手) 或 Mode 1 (日本手) 回傳左右虛擬搖桿顯示座標 (-1 ~ +1)
   */
  getStickVisualPositions() {
    const isMode2 = this.config.stickMode === 2;
    return {
      leftX: this.output.yaw,
      leftY: isMode2 ? this.output.throttle : this.output.pitch,
      rightX: this.output.roll,
      rightY: isMode2 ? this.output.pitch : this.output.throttle,
      leftLabel: isMode2 ? '左桿：油門 / 航向' : '左桿：俯仰 / 航向',
      rightLabel: isMode2 ? '右桿：俯仰 / 橫滾' : '右桿：油門 / 橫滾'
    };
  }
}

window.InputController = InputController;
