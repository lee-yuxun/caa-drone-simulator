/**
 * 3D 飛行軌跡重播與自由環繞檢視系統（Flight Replay & 360° Orbit Inspector）
 * 支援平滑四元數插值重播、時間軸自由拖曳，以及滑鼠／觸控 360° 俯瞰檢視全場航跡
 */
class FlightReplaySystem {
  constructor(camera, domElement) {
    this.camera = camera;
    this.domElement = domElement;

    this.maxFrames = 12000;
    this.sampleInterval = 1 / 15; // 15Hz 輕量取樣，搭配 60fps 線性與球面插值
    this.sampleAccum = 0;
    this.recordElapsed = 0;
    this.frames = [];

    this.active = false;
    this.playing = false;
    this.playTime = 0;
    this.duration = 0;
    this.playbackRate = 1.0;

    // 自由環繞攝影機球座標（中心對準考場中央 (0, 1.4, -6.5)）
    this.orbitTarget = new THREE.Vector3(0, 1.4, -6.5);
    this.orbitTheta = 0.35;  // 水平方位角
    this.orbitPhi = 0.92;    // 俯仰天頂角 (0=正上方俯視, PI/2=平視)
    this.orbitRadius = 23.0; // 距離

    this.isDragging = false;
    this.lastPointerX = 0;
    this.lastPointerY = 0;

    // 插值輸出暫存（零每幀 GC）
    this.pose = {
      pos: new THREE.Vector3(),
      quat: new THREE.Quaternion(),
      armed: true,
      motorThrottle: 0.45
    };
    this._qA = new THREE.Quaternion();
    this._qB = new THREE.Quaternion();

    this.bindOrbitEvents();
  }

  resetRecording() {
    this.frames.length = 0;
    this.sampleAccum = 0;
    this.recordElapsed = 0;
    this.duration = 0;
    this.playTime = 0;
    this.active = false;
    this.playing = false;
  }

  hasRecording() {
    return this.frames.length >= 4;
  }

  record(dt, physics) {
    if (this.active) return;
    if (!physics.armed && physics.pos.y < 0.03 && this.frames.length === 0) return;

    this.recordElapsed += dt;
    this.sampleAccum += dt;

    if (this.frames.length === 0 || this.sampleAccum >= this.sampleInterval) {
      this.sampleAccum = 0;
      if (this.frames.length >= this.maxFrames) {
        this.frames.shift();
      }
      this.frames.push({
        t: this.recordElapsed,
        x: physics.pos.x,
        y: physics.pos.y,
        z: physics.pos.z,
        qx: physics.quat.x,
        qy: physics.quat.y,
        qz: physics.quat.z,
        qw: physics.quat.w,
        thr: physics.motorThrottle
      });
      this.duration = this.frames[this.frames.length - 1].t - this.frames[0].t;
    }
  }

  enterReplay() {
    if (!this.hasRecording()) return false;
    this.active = true;
    this.playing = true;
    this.playTime = 0;
    this.duration = Math.max(0.01, this.frames[this.frames.length - 1].t - this.frames[0].t);
    this.orbitTheta = 0.38;
    this.orbitPhi = 0.92;
    this.orbitRadius = 23.0;
    this.camera.fov = 50;
    this.camera.updateProjectionMatrix();
    this.samplePoseAt(0);
    this.updateOrbitCamera();
    return true;
  }

  exitReplay() {
    this.active = false;
    this.playing = false;
    this.isDragging = false;
  }

  togglePlay() {
    if (!this.active) return;
    if (this.playTime >= this.duration - 0.02) {
      this.playTime = 0;
    }
    this.playing = !this.playing;
  }

  seekRatio(ratio) {
    if (!this.active || this.frames.length < 2) return;
    const r = THREE.MathUtils.clamp(ratio, 0, 1);
    this.playTime = r * this.duration;
    this.samplePoseAt(this.playTime);
  }

  samplePoseAt(relTime) {
    if (this.frames.length === 0) return this.pose;
    const t0 = this.frames[0].t;
    const targetT = t0 + THREE.MathUtils.clamp(relTime, 0, this.duration);

    // 二分搜尋定位相鄰取樣幀
    let lo = 0;
    let hi = this.frames.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (this.frames[mid].t <= targetT) lo = mid;
      else hi = mid;
    }

    const fA = this.frames[lo];
    const fB = this.frames[hi];
    const span = Math.max(1e-5, fB.t - fA.t);
    const alpha = THREE.MathUtils.clamp((targetT - fA.t) / span, 0, 1);

    this.pose.pos.set(
      THREE.MathUtils.lerp(fA.x, fB.x, alpha),
      THREE.MathUtils.lerp(fA.y, fB.y, alpha),
      THREE.MathUtils.lerp(fA.z, fB.z, alpha)
    );

    this._qA.set(fA.qx, fA.qy, fA.qz, fA.qw);
    this._qB.set(fB.qx, fB.qy, fB.qz, fB.qw);
    this.pose.quat.copy(this._qA);
    if (typeof this.pose.quat.slerp === 'function') {
      this.pose.quat.slerp(this._qB, alpha);
    }
    this.pose.motorThrottle = THREE.MathUtils.lerp(fA.thr, fB.thr, alpha);
    this.pose.armed = this.pose.pos.y > 0.02 || this.pose.motorThrottle > 0.1;
    return this.pose;
  }

  updateOrbitCamera() {
    const sinPhi = Math.sin(this.orbitPhi);
    const cosPhi = Math.cos(this.orbitPhi);
    const sinTheta = Math.sin(this.orbitTheta);
    const cosTheta = Math.cos(this.orbitTheta);

    this.camera.position.set(
      this.orbitTarget.x + this.orbitRadius * sinPhi * sinTheta,
      this.orbitTarget.y + this.orbitRadius * cosPhi,
      this.orbitTarget.z + this.orbitRadius * sinPhi * cosTheta
    );
    this.camera.lookAt(this.orbitTarget);
  }

  update(dt) {
    if (!this.active) return null;

    if (this.playing) {
      this.playTime += dt * this.playbackRate;
      if (this.playTime >= this.duration) {
        this.playTime = this.duration;
        this.playing = false;
      }
    }

    this.samplePoseAt(this.playTime);
    this.updateOrbitCamera();
    return this.pose;
  }

  getProgressRatio() {
    if (this.duration <= 0.001) return 0;
    return THREE.MathUtils.clamp(this.playTime / this.duration, 0, 1);
  }

  static formatTime(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = String(Math.floor(s / 60)).padStart(2, '0');
    const rem = String(s % 60).padStart(2, '0');
    return `${m}:${rem}`;
  }

  bindOrbitEvents() {
    if (!this.domElement || !this.domElement.addEventListener) return;

    this.domElement.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      this.isDragging = true;
      this.lastPointerX = e.clientX || 0;
      this.lastPointerY = e.clientY || 0;
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.active || !this.isDragging) return;
      const cx = e.clientX || 0;
      const cy = e.clientY || 0;
      const dx = cx - this.lastPointerX;
      const dy = cy - this.lastPointerY;
      this.lastPointerX = cx;
      this.lastPointerY = cy;

      this.orbitTheta -= dx * 0.0065;
      this.orbitPhi = THREE.MathUtils.clamp(this.orbitPhi - dy * 0.0055, 0.14, 1.44);
      this.updateOrbitCamera();
    });

    window.addEventListener('pointerup', () => {
      this.isDragging = false;
    });

    this.domElement.addEventListener('wheel', (e) => {
      if (!this.active) return;
      e.preventDefault();
      this.orbitRadius = THREE.MathUtils.clamp(this.orbitRadius + (e.deltaY || 0) * 0.02, 7.0, 48.0);
      this.updateOrbitCamera();
    }, { passive: false });
  }
}

window.FlightReplaySystem = FlightReplaySystem;
