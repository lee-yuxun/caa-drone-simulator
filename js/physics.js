/**
 * 無人多旋翼機 6-DOF 剛體動力學與飛控引擎
 * 支援：
 *  1. ATTI 姿態模式：陀螺儀自動回平、氣壓計定高（含微幅垂直氣流擾動）、無水平定位（隨慣性與風速自然漂移）
 *  2. GPS 定位模式：GNSS 水平座標鎖定與主動抗風傾角補償煞車
 *  3. 外部風場系統：平均風速 (0~12 m/s)、360° 風向與動態隨機陣風擾動 (Ornstein-Uhlenbeck + 多頻諧波)
 */
class DronePhysics {
  constructor(config) {
    this.cfg = config.PHYSICS;
    this.fieldCfg = config.FIELD;

    // 狀態量
    this.pos = new THREE.Vector3(0, 0, 0);
    this.vel = new THREE.Vector3(0, 0, 0);
    this.acc = new THREE.Vector3(0, 0, 0);

    // 姿態角 (弧度)：heading 順時針羅盤角 (0=北 -Z), pitch 正為低頭前進, roll 正為右傾右移
    this.heading = 0;
    this.pitch = 0;
    this.roll = 0;
    this.pitchRate = 0;
    this.rollRate = 0;
    this.yawRate = 0;
    this.quat = new THREE.Quaternion();
    this._tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
    this._tmpForce = new THREE.Vector3();

    // 飛控狀態
    this.armed = false;
    this.flightMode = 'ATTI'; // 'ATTI' | 'GPS'
    this.motorThrottle = 0; // 0.0 ~ 1.0 實際馬達輸出百分比
    this.targetAlt = 0;
    this.gpsHoldPos = { x: 0, z: 0 };
    this.gpsHolding = false;

    // 環境風場設定
    this.windMeanSpeed = 0; // m/s 預設完全無風
    this.windFromDeg = 60;    // 東北東風
    this.randomWindDirection = false;
    this.randomWindTarget = 60;
    this.randomWindRemaining = 0;
    this.gustEnabled = true;
    this.gustIntensity = 1.0; // 1.0 標準陣風

    // 即時風速向量 (世界座標)
    this.currentWindVec = new THREE.Vector3();
    this.currentWindSpeed = 0;
    this.gustState = new THREE.Vector3();
    this.windEstimate = new THREE.Vector3();
    this.baroDrift = 0;
    this.simTime = 0;

    this.reset();
  }

  reset(x = this.fieldCfg.H_POS.x, z = this.fieldCfg.H_POS.z, headingDeg = 0) {
    this.pos.set(x, 0, z);
    this.vel.set(0, 0, 0);
    this.acc.set(0, 0, 0);
    this.heading = THREE.MathUtils.degToRad(headingDeg);
    this.pitch = 0;
    this.roll = 0;
    this.pitchRate = 0;
    this.rollRate = 0;
    this.yawRate = 0;
    this.motorThrottle = 0;
    this.windEstimate.set(0, 0, 0);
    this.targetAlt = 0;
    this.gpsHoldPos.x = x;
    this.gpsHoldPos.z = z;
    this.gpsHolding = true;
    this.armed = false;
    this.resetWindDirection();
    this.updateQuaternion();
  }

  setArmed(state) {
    this.armed = Boolean(state);
    if (this.armed) {
      this.targetAlt = Math.max(this.pos.y, 0);
      this.gpsHoldPos.x = this.pos.x;
      this.gpsHoldPos.z = this.pos.z;
      this.gpsHolding = true;
      if (this.pos.y < 0.03) {
        this.motorThrottle = 0.22; // 怠速旋轉
      }
    } else {
      this.motorThrottle = 0;
    }
  }

  setFlightMode(mode) {
    if (mode !== 'ATTI' && mode !== 'GPS') return;
    this.flightMode = mode;
    if (mode === 'GPS') {
      this.gpsHoldPos.x = this.pos.x;
      this.gpsHoldPos.z = this.pos.z;
      this.gpsHolding = true;
    }
  }

  updateQuaternion() {
    this._tmpEuler.set(-this.pitch, -this.heading, -this.roll, 'YXZ');
    this.quat.setFromEuler(this._tmpEuler);
  }

  setRandomWindDirection(enabled) {
    this.randomWindDirection = Boolean(enabled);
    if (enabled) this.resetWindDirection();
  }

  resetWindDirection() {
    if (!this.randomWindDirection) return;
    this.windFromDeg = Math.random() * 360;
    this.randomWindTarget = Math.random() * 360;
    this.randomWindRemaining = 8 + Math.random() * 8;
  }

  updateEnvironment(dt) {
    this.simTime += dt;
    if (this.randomWindDirection && this.windMeanSpeed > 0) {
      this.randomWindRemaining -= dt;
      if (this.randomWindRemaining <= 0) {
        this.randomWindTarget = Math.random() * 360;
        this.randomWindRemaining = 8 + Math.random() * 8;
      }
      const delta = (this.randomWindTarget - this.windFromDeg + 540) % 360 - 180;
      const turn = THREE.MathUtils.clamp(delta, -12 * dt, 12 * dt);
      this.windFromDeg = (this.windFromDeg + turn + 360) % 360;
    }
    const rad = THREE.MathUtils.degToRad(this.windFromDeg);
    // 氣象風向為「來向」，故氣流推進向量為 (-sin, 0, +cos)
    const baseVx = -Math.sin(rad) * this.windMeanSpeed;
    const baseVz = Math.cos(rad) * this.windMeanSpeed;

    if (this.gustEnabled && this.windMeanSpeed > 0) {
      // Sample a wind-aligned moving phase. Different positions encounter
      // different parts of the gust instead of the whole field pulsing together.
      const along = -Math.sin(rad)*this.pos.x + Math.cos(rad)*this.pos.z;
      const cross = Math.cos(rad)*this.pos.x + Math.sin(rad)*this.pos.z;
      const t = this.simTime - along / Math.max(1, this.windMeanSpeed) * 0.18 + cross * 0.018;
      // 結合多頻自然諧波與微擾模擬陣風與氣壓亂流
      const gustAmp = Math.min(1, this.windMeanSpeed) * Math.max(0.45, this.windMeanSpeed * 0.36) * this.gustIntensity;
      const gx = (Math.sin(t * 1.13) * 0.5 + Math.sin(t * 2.71 + 1.2) * 0.32 + Math.cos(t * 4.9) * 0.18) * gustAmp;
      const gz = (Math.cos(t * 0.97 + 0.5) * 0.5 + Math.sin(t * 2.33 + 2.4) * 0.32 + Math.sin(t * 5.3) * 0.18) * gustAmp;
      // 只取正向陣風突增與側向擺動，使高風速時能真實觸發陣風峰值
      const surge = Math.max(0, Math.sin(t * 0.78) * Math.sin(t * 1.95)) * (this.windMeanSpeed * 0.34 * this.gustIntensity);
      const surgeX = -Math.sin(rad) * surge;
      const surgeZ = Math.cos(rad) * surge;

      const gy = (Math.sin(t * 1.65) * 0.55 + Math.cos(t * 3.4) * 0.45) * Math.min(1, this.windMeanSpeed) * (0.28 + this.windMeanSpeed * 0.04) * this.gustIntensity;
      // Smooth the field so a slider change or
      // a gust peak cannot inject an instantaneous acceleration into the airframe.
      const blend = 1 - Math.exp(-Math.max(0, dt) / 0.24);
      this.gustState.x += (gx * 0.65 + surgeX - this.gustState.x) * blend;
      this.gustState.y += (gy - this.gustState.y) * blend;
      this.gustState.z += (gz * 0.65 + surgeZ - this.gustState.z) * blend;
      this.baroDrift = Math.min(1, this.windMeanSpeed) * (Math.sin(t * 0.85) * 0.045 + Math.cos(t * 2.1) * 0.025);
    } else {
      this.gustState.set(0, 0, 0);
      this.baroDrift = 0;
    }

    this.currentWindVec.set(
      baseVx + this.gustState.x,
      this.gustState.y,
      baseVz + this.gustState.z
    );
    this.currentWindSpeed = Math.hypot(this.currentWindVec.x, this.currentWindVec.z);
  }

  /**
   * 單步物理積分
   * @param {number} dt 時間步長 (s)
   * @param {object} ctrl 標準化搖桿輸入 { throttle: -1~1, yaw: -1~1, pitch: -1~1, roll: -1~1, throttleType: 'center'|'fpv' }
   */
  step(dt, ctrl) {
    if (!(dt > 0) || !Number.isFinite(dt)) return;
    // Bound catch-up after a stalled tab. Substeps make control and wind response
    // consistent on 30/60/120 Hz displays without changing exam timing.
    const elapsed = Math.min(dt, 0.05);
    const maxStep = this.cfg.PHYSICS_STEP || 1 / 120;
    const steps = Math.max(1, Math.ceil(elapsed / maxStep - 1e-9));
    for (let i = 0; i < steps; i++) this.stepSub(elapsed / steps, ctrl);
  }

  stepSub(safeDt, ctrl) {
    this.updateEnvironment(safeDt);
    // A finite-bandwidth estimate avoids perfect, instantaneous gust cancellation.
    const windBlend = 1 - Math.exp(-safeDt / (this.cfg.WIND_ESTIMATE_TAU || 0.38));
    this.windEstimate.x += (this.currentWindVec.x - this.windEstimate.x) * windBlend;
    this.windEstimate.y += (this.currentWindVec.y - this.windEstimate.y) * windBlend;
    this.windEstimate.z += (this.currentWindVec.z - this.windEstimate.z) * windBlend;

    const m = this.cfg.MASS;
    const g = this.cfg.GRAVITY;
    const maxTilt = THREE.MathUtils.degToRad(this.cfg.MAX_TILT_DEG);

    // 未解鎖狀態：停於地面或受重力落回地面
    if (!this.armed) {
      this.motorThrottle += (0 - this.motorThrottle) * Math.min(1, safeDt * 10);
      if (this.pos.y > 0) {
        this.vel.y -= g * safeDt;
        this.pos.addScaledVector(this.vel, safeDt);
        if (this.pos.y <= 0) {
          this.pos.y = 0;
          this.vel.set(0, 0, 0);
        }
      } else {
        this.pos.y = 0;
        this.vel.set(0, 0, 0);
      }
      this.pitch *= 0.88;
      this.roll *= 0.88;
      this.pitchRate = 0;
      this.rollRate = 0;
      this.yawRate = 0;
      this.updateQuaternion();
      return;
    }

    // 機身水平前向與右向單位向量
    const sinH = Math.sin(this.heading);
    const cosH = Math.cos(this.heading);
    const fwdX = sinH, fwdZ = -cosH;
    const rightX = cosH, rightZ = sinH;

    // 1. 航向角控制 (Yaw)
    const targetYawRate = ctrl.yaw * THREE.MathUtils.degToRad(this.cfg.MAX_YAW_RATE_DEG);
    this.yawRate += (targetYawRate - this.yawRate) * Math.min(1, safeDt * 12);
    if (this.pos.y > 0.03) {
      this.heading = (this.heading + this.yawRate * safeDt) % (Math.PI * 2);
      if (this.heading < 0) this.heading += Math.PI * 2;
    }

    // 2. 水平姿態指令計算：ATTI vs GPS
    let cmdPitch = 0;
    let cmdRoll = 0;

    if (this.flightMode === 'ATTI') {
      // ATTI 姿態模式：搖桿直接對應目標俯仰/橫滾角，放開搖桿僅回平姿態，不煞車亦不抗風鎖位
      cmdPitch = ctrl.pitch * maxTilt;
      cmdRoll = ctrl.roll * maxTilt;
    } else {
      // GPS 定位模式：外迴路位置/速度鎖定 + 主動抗風傾角補償
      const stickMag = Math.hypot(ctrl.pitch, ctrl.roll);
      let desiredWorldVx = 0;
      let desiredWorldVz = 0;

      if (stickMag > 0.02) {
        this.gpsHolding = false;
        const desiredFwdVel = ctrl.pitch * this.cfg.GPS_MAX_SPEED;
        const desiredRightVel = ctrl.roll * this.cfg.GPS_MAX_SPEED;
        desiredWorldVx = fwdX * desiredFwdVel + rightX * desiredRightVel;
        desiredWorldVz = fwdZ * desiredFwdVel + rightZ * desiredRightVel;
        this.gpsHoldPos.x = this.pos.x;
        this.gpsHoldPos.z = this.pos.z;
      } else {
        if (!this.gpsHolding) {
          // 放桿後預留短距離煞停，之後保持單一定位點；不因風擾一直移動目標。
          const speed = Math.hypot(this.vel.x,this.vel.z);
          const brakeTime = Math.min(0.35, 1.6/Math.max(0.01,speed));
          this.gpsHoldPos.x = this.pos.x + this.vel.x*brakeTime;
          this.gpsHoldPos.z = this.pos.z + this.vel.z*brakeTime;
          this.gpsHolding = true;
        }
        const errX = this.gpsHoldPos.x - this.pos.x;
        const errZ = this.gpsHoldPos.z - this.pos.z;
        desiredWorldVx = THREE.MathUtils.clamp(errX * this.cfg.GPS_POS_KP, -4.0, 4.0);
        desiredWorldVz = THREE.MathUtils.clamp(errZ * this.cfg.GPS_POS_KP, -4.0, 4.0);
      }

      // 計算對抗風阻與達成目標速度所需的世界水平加速度
      const relWindX = this.windEstimate.x - this.vel.x;
      const relWindZ = this.windEstimate.z - this.vel.z;
      const relSpeed = Math.hypot(relWindX, relWindZ);
      const windAccCompX = (this.cfg.LINEAR_DRAG * relWindX + this.cfg.QUAD_DRAG * relSpeed * relWindX) / m;
      const windAccCompZ = (this.cfg.LINEAR_DRAG * relWindZ + this.cfg.QUAD_DRAG * relSpeed * relWindZ) / m;

      let reqAccX = (desiredWorldVx - this.vel.x) * this.cfg.GPS_VEL_KP - windAccCompX;
      let reqAccZ = (desiredWorldVz - this.vel.z) * this.cfg.GPS_VEL_KP - windAccCompZ;
      // Limit total horizontal demand (not each axis independently) to avoid
      // diagonal commands exceeding the available thrust and overshooting.
      const demand = Math.hypot(reqAccX, reqAccZ);
      const limit = this.cfg.GPS_MAX_ACCEL || 5;
      if (demand > limit) { reqAccX *= limit / demand; reqAccZ *= limit / demand; }

      // 投影回機身前向/右向並轉換為目標傾角
      const reqAccFwd = reqAccX * fwdX + reqAccZ * fwdZ;
      const reqAccRight = reqAccX * rightX + reqAccZ * rightZ;

      cmdPitch = THREE.MathUtils.clamp(Math.atan2(reqAccFwd, g), -maxTilt, maxTilt);
      cmdRoll = THREE.MathUtils.clamp(Math.atan2(reqAccRight, g), -maxTilt, maxTilt);
    }

    // 地面起飛前限制傾角避免翻覆
    if (this.pos.y <= 0.02) {
      cmdPitch *= 0.25;
      cmdRoll *= 0.25;
    }

    // 3. 內迴路姿態陀螺儀 PD 控制與角速度阻尼
    // GPS 的姿態調節增加阻尼，避免定位補償時來回擺動；ATTI 保留原值。
    const attKp = this.flightMode === 'GPS' ? (this.cfg.GPS_ATTITUDE_KP || 48) : this.cfg.ATTITUDE_KP;
    const attKd = this.flightMode === 'GPS' ? (this.cfg.GPS_ATTITUDE_KD || 13.2) : this.cfg.ATTITUDE_KD;
    const pitchAcc = (cmdPitch - this.pitch) * attKp - this.pitchRate * attKd;
    const rollAcc = (cmdRoll - this.roll) * attKp - this.rollRate * attKd;
    this.pitchRate += pitchAcc * safeDt;
    this.rollRate += rollAcc * safeDt;
    this.pitch += this.pitchRate * safeDt;
    this.roll += this.rollRate * safeDt;

    this.updateQuaternion();

    // 4. 垂直推力與氣壓高度計定高輔助 (Barometer Altitude Hold)
    const hoverThrottle = 1.0 / this.cfg.MAX_THRUST_RATIO; // 約 0.465 懸停油門
    let desiredThrottle = hoverThrottle;

    if (ctrl.throttleType === 'fpv') {
      // FPV 無回中全行程油門搖桿 (-1 ~ +1 映射至 0 ~ 1)，在 42%~58% 區間提供輕柔定高輔助可選，此處保留真實線性油門手感並帶傾角補償
      const normThr = (ctrl.throttle + 1) * 0.5;
      desiredThrottle = normThr;
      this.targetAlt = this.pos.y;
    } else {
      // 標準考照機氣壓定高油門（中立點維持高度，推拉控制垂直升降率）
      const targetClimb = ctrl.throttle * this.cfg.MAX_CLIMB_RATE;

      if (this.pos.y <= 0.01 && targetClimb <= 0.05) {
        // 在地面且未推升油門：保持怠速
        desiredThrottle = 0.18;
        this.targetAlt = 0;
      } else {
        if (Math.abs(ctrl.throttle) > 0.04) {
          this.targetAlt = this.pos.y;
        }
        // ATTI 模式下氣壓計受環境亂流有些微高低浮動；GPS 模式結合融合高度更穩定
        const baroNoise = this.flightMode === 'ATTI' ? this.baroDrift : this.baroDrift * 0.05;
        const altHoldCorrection = Math.abs(ctrl.throttle) <= 0.04
          ? ((this.targetAlt + baroNoise) - this.pos.y) * (this.flightMode === 'GPS' ? 2.1 : 1.65)
          : 0;

        const totalTargetVy = targetClimb + altHoldCorrection;
        let reqAy = (totalTargetVy - this.vel.y) * 3.8;
        if (this.flightMode === 'GPS') {
          const rx=this.vel.x-this.currentWindVec.x, ry=this.vel.y-this.currentWindVec.y*.55, rz=this.vel.z-this.currentWindVec.z;
          reqAy += (this.cfg.LINEAR_DRAG+this.cfg.QUAD_DRAG*Math.hypot(rx,ry,rz))*1.15*ry/m;
        }
        const tiltCos = Math.max(0.55, Math.cos(this.pitch) * Math.cos(this.roll));
        const reqThrust = m * (g + reqAy) / tiltCos;
        const maxThrust = m * g * this.cfg.MAX_THRUST_RATIO;
        desiredThrottle = THREE.MathUtils.clamp(reqThrust / maxThrust, 0.08, 1.0);
      }
    }

    // 馬達一階慣性響應
    const alphaMotor = 1 - Math.exp(-safeDt / this.cfg.MOTOR_TAU);
    this.motorThrottle += (desiredThrottle - this.motorThrottle) * alphaMotor;

    // 5. 計算三維合力：推力向量 + 重力 + 相對空速空氣阻力
    const maxThrustForce = m * g * this.cfg.MAX_THRUST_RATIO;
    const thrustMag = this.motorThrottle * maxThrustForce;
    const force = this._tmpForce.set(0, 1, 0).applyQuaternion(this.quat).multiplyScalar(thrustMag);

    // 重力
    force.y -= m * g;

    // 空氣動力學：相對風速 v_rel = v_drone - v_wind
    if (this.pos.y > 0.01) {
      const relVx = this.vel.x - this.currentWindVec.x;
      const relVy = this.vel.y - this.currentWindVec.y * 0.55;
      const relVz = this.vel.z - this.currentWindVec.z;
      const relSpeed = Math.hypot(relVx, relVy, relVz);

      const dragFactor = this.cfg.LINEAR_DRAG + this.cfg.QUAD_DRAG * relSpeed;
      force.x -= dragFactor * relVx;
      force.y -= (dragFactor * 1.15) * relVy;
      force.z -= dragFactor * relVz;
    }

    // 牛頓第二運動定律積分
    this.acc.copy(force).divideScalar(m);
    this.vel.addScaledVector(this.acc, safeDt);
    this.pos.addScaledVector(this.vel, safeDt);

    // 6. 地面碰撞與起落架阻尼判定
    if (this.pos.y <= 0) {
      this.pos.y = 0;
      if (this.vel.y < 0) this.vel.y = 0;
      // 地面摩擦阻尼
      this.vel.x *= Math.pow(0.02, safeDt);
      this.vel.z *= Math.pow(0.02, safeDt);
      if (Math.hypot(this.vel.x, this.vel.z) < 0.03) {
        this.vel.x = 0;
        this.vel.z = 0;
      }
    }

    // 場地遠端防護邊界與數值穩定性保護
    if (!Number.isFinite(this.pos.x) || !Number.isFinite(this.pos.y) || !Number.isFinite(this.pos.z)) {
      this.reset();
      return;
    }
    // At the virtual field edge remove only outward velocity; otherwise a
    // clamped position accumulates hidden speed and makes recovery sluggish.
    if (this.pos.x < -65 || this.pos.x > 65) {
      this.pos.x = THREE.MathUtils.clamp(this.pos.x, -65, 65);
      if (this.vel.x * Math.sign(this.pos.x) > 0) this.vel.x = 0;
    }
    if (this.pos.z < -80 || this.pos.z > 35) {
      this.pos.z = THREE.MathUtils.clamp(this.pos.z, -80, 35);
      if ((this.pos.z < 0 && this.vel.z < 0) || (this.pos.z > 0 && this.vel.z > 0)) this.vel.z = 0;
    }
    if (this.pos.y > 35) { this.pos.y = 35; if (this.vel.y > 0) this.vel.y = 0; }
  }

  getHeadingDeg() {
    const deg = THREE.MathUtils.radToDeg(this.heading) % 360;
    return deg < 0 ? deg + 360 : deg;
  }

  getGroundSpeed() {
    return Math.hypot(this.vel.x, this.vel.z);
  }

  getTotalSpeed() {
    return this.vel.length();
  }
}

window.DronePhysics = DronePhysics;
