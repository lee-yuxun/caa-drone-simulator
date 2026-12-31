/**
 * 台灣民航局（CAA）1:1 3D 考場建模、無人機模型、動態風向袋與即時航跡可視化
 */
class CAAFieldScene {
  constructor(container, config) {
    this.container = container;
    this.cfg = config.FIELD;
    this.examCfg = config.EXAM;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x7eb6df);
    this.scene.fog = new THREE.FogExp2(0x9bc5e4, 0.0048);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, window.matchMedia?.("(pointer: coarse)").matches ? 1.5 : 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    // 模組物件索引
    this.coneObjects = {};
    this.rectObjects = {};
    this.rotors = [];
    this.windsockSegments = [];
    this.windsockPivot = null;
    this.windsockPhase = 0;

    // 輔助顯示開關（預設極簡純淨畫面，無多餘投影線與微粒干擾）
    this.showTrajectory = true;
    this.showProjection = false;
    this.showGuideRing = true;

    this.buildSkyAndLights();
    this.buildEnvironmentSurroundings();
    this.buildCampusReferenceSurroundings();
    this.buildCourtTarmac();
    this.buildConesAndMarkers();
    this.buildFiveEdgeReferences();
    this.buildWindsock();
    this.buildPilotAndExaminerZone();
    this.buildDroneModel();
    this.buildGroundProjection();
    this.buildTargetHighlight();
    this.buildTrajectoryLine();
  }

  buildSkyAndLights() {
    this.currentTheme = 'day';
    this.sunMode = 'normal'; // 'normal' | 'side' | 'backlight'

    // 半球環境光
    this.hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x3f4e3c, 0.85);
    this.hemiLight.position.set(0, 50, 0);
    this.scene.add(this.hemiLight);

    // 主太陽光
    this.dirLight = new THREE.DirectionalLight(0xfffbeb, 1.35);
    this.dirLight.position.set(16, 34, 18);
    this.dirLight.castShadow = true;
    this.dirLight.shadow.mapSize.width = 2048;
    this.dirLight.shadow.mapSize.height = 2048;
    this.dirLight.shadow.camera.near = 5;
    this.dirLight.shadow.camera.far = 110;
    const d = 26;
    this.dirLight.shadow.camera.left = -d;
    this.dirLight.shadow.camera.right = d;
    this.dirLight.shadow.camera.top = d;
    this.dirLight.shadow.camera.bottom = -d;
    this.dirLight.shadow.bias = -0.0004;
    this.scene.add(this.dirLight);

    // 逆光眩光太陽圓盤與光暈（僅於日間逆光訓練模式開啟）
    this.sunGroup = new THREE.Group();
    const sunCore = new THREE.Mesh(
      new THREE.CircleGeometry(2.6, 32),
      new THREE.MeshBasicMaterial({ color: 0xfffef0, fog: false })
    );
    const haloCanvas = document.createElement('canvas');
    haloCanvas.width = 128;
    haloCanvas.height = 128;
    const hctx = haloCanvas.getContext('2d');
    const hGrad = hctx.createRadialGradient(64, 64, 4, 64, 64, 64);
    hGrad.addColorStop(0.0, 'rgba(255, 250, 220, 0.92)');
    hGrad.addColorStop(0.35, 'rgba(255, 215, 130, 0.36)');
    hGrad.addColorStop(1.0, 'rgba(255, 200, 110, 0.0)');
    hctx.fillStyle = hGrad;
    hctx.fillRect(0, 0, 128, 128);
    const haloTex = new THREE.CanvasTexture(haloCanvas);
    const sunHalo = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: haloTex, transparent: true, depthWrite: false, fog: false })
    );
    sunHalo.scale.set(28, 28, 1);
    this.sunGroup.add(sunCore, sunHalo);
    this.sunGroup.position.set(0, 15, -68);
    this.sunGroup.visible = false;
    this.scene.add(this.sunGroup);

    const makeSkyTex = (stops) => {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 256;
      const sctx = c.getContext('2d');
      const grad = sctx.createLinearGradient(0, 0, 0, 256);
      stops.forEach(([pos, col]) => grad.addColorStop(pos, col));
      sctx.fillStyle = grad;
      sctx.fillRect(0, 0, c.width, c.height);
      // Soft, seamless high cloud veils add depth without obscuring the aircraft.
      if (stops !== undefined && stops[0][1] !== '#050b18') {
        const im=sctx.getImageData(0,0,c.width,c.height), a=im.data;
        for(let y=0;y<c.height;y++) for(let x=0;x<c.width;x++){
          const i=(y*c.width+x)*4, v=y/c.height;
          const band=Math.max(0,1-Math.abs(v-0.52)/0.32);
          const alpha=window.CAASceneDetail.cloudDensity(x/c.width,v)*band*0.26;
          a[i]+=(245-a[i])*alpha;a[i+1]+=(249-a[i+1])*alpha;a[i+2]+=(255-a[i+2])*alpha;
        }
        sctx.putImageData(im,0,0);
      }
      const tex=new THREE.CanvasTexture(c);
      tex.colorSpace=THREE.SRGBColorSpace;
      tex.wrapS=THREE.RepeatWrapping;
      return tex;
    };

    this.daySkyTex = makeSkyTex([
      [0.0, '#1d4ed8'],
      [0.42, '#60a5fa'],
      [0.72, '#bae6fd'],
      [1.0, '#e2e8f0']
    ]);
    this.backlightSkyTex = makeSkyTex([
      [0.0, '#2563eb'],
      [0.45, '#7dd3fc'],
      [0.76, '#fef3c7'],
      [1.0, '#fffbeb']
    ]);
    this.nightSkyTex = makeSkyTex([
      [0.0, '#050b18'],
      [0.45, '#0f1e3a'],
      [0.78, '#1e3a5f'],
      [1.0, '#2c4870']
    ]);

    const skyGeo = new THREE.SphereGeometry(240, 48, 24);
    this.skyMat = new THREE.MeshBasicMaterial({ map: this.daySkyTex, side: THREE.BackSide, fog: false, toneMapped: false });
    this.scene.add(new THREE.Mesh(skyGeo, this.skyMat));
  }

  applyLightingState() {
    const isNight = this.currentTheme === 'night';
    if (isNight) {
      this.skyMat.map = this.nightSkyTex;
      this.scene.background.setHex(0x0b162c);
      this.scene.fog.color.setHex(0x152847);
      this.hemiLight.intensity = 0.36;
      this.dirLight.intensity = 0.42;
      this.dirLight.color.setHex(0x93c5fd);
      this.dirLight.position.set(16, 34, 18);
      if (this.sunGroup) this.sunGroup.visible = false;
    } else if (this.sunMode === 'backlight') {
      // 逆光訓練模式：太陽位於考場正北方低仰角直視考生，機身正面呈暗部剪影考驗辨識力
      this.skyMat.map = this.backlightSkyTex;
      this.scene.background.setHex(0x93c5fd);
      this.scene.fog.color.setHex(0xdbeafe);
      this.hemiLight.intensity = 0.56;
      this.dirLight.intensity = 1.65;
      this.dirLight.color.setHex(0xffe8b3);
      this.dirLight.position.set(0, 14, -44);
      if (this.sunGroup) this.sunGroup.visible = true;
    } else if (this.sunMode === 'side') {
      // 側光模式：西側斜射陽光拉長地面機影
      this.skyMat.map = this.daySkyTex;
      this.scene.background.setHex(0x7eb6df);
      this.scene.fog.color.setHex(0x9bc5e4);
      this.hemiLight.intensity = 0.78;
      this.dirLight.intensity = 1.42;
      this.dirLight.color.setHex(0xfff3d1);
      this.dirLight.position.set(-32, 18, -6);
      if (this.sunGroup) this.sunGroup.visible = false;
    } else {
      this.skyMat.map = this.daySkyTex;
      this.scene.background.setHex(0x7eb6df);
      this.scene.fog.color.setHex(0x9bc5e4);
      this.hemiLight.intensity = 0.85;
      this.dirLight.intensity = 1.35;
      this.dirLight.color.setHex(0xfffbeb);
      this.dirLight.position.set(16, 34, 18);
      if (this.sunGroup) this.sunGroup.visible = false;
    }
    this.skyMat.needsUpdate = true;
    if (this.clouds) {
      this.clouds.forEach((cl) => { cl.visible = !isNight; });
    }
  }

  setLightingTheme(theme = 'day') {
    this.currentTheme = theme;
    this.applyLightingState();
  }

  setSunDirection(mode = 'normal') {
    this.sunMode = mode;
    this.applyLightingState();
  }

  buildEnvironmentSurroundings() {
    this.clouds = [];

    // 1. 廣闊高質感草地基底（柔和雙色草坪紋理）
    const grassCanvas = document.createElement('canvas');
    grassCanvas.width = 512;
    grassCanvas.height = 512;
    const gctx = grassCanvas.getContext('2d');
    gctx.fillStyle = '#447043';
    gctx.fillRect(0, 0, 512, 512);
    // Multi-scale grass colour, deterministic so the field does not change on reload.
    const random=window.CAASceneDetail.random(1873);
    const grassImage=gctx.getImageData(0,0,512,512), pixels=grassImage.data;
    for(let y=0;y<512;y++)for(let x=0;x<512;x++){
      const i=(y*512+x)*4;
      const patch=window.CAASceneDetail.noise(x/64,y/64,8,17)-0.5;
      const grain=(random()-0.5)*20;
      pixels[i]=70+patch*22+grain;pixels[i+1]=111+patch*28+grain;
      pixels[i+2]=60+patch*12+grain*0.6;pixels[i+3]=255;
    }
    gctx.putImageData(grassImage,0,0);
    const grassTex = new THREE.CanvasTexture(grassCanvas);
    grassTex.colorSpace=THREE.SRGBColorSpace;
    grassTex.anisotropy=Math.min(8,this.renderer.capabilities.getMaxAnisotropy());
    grassTex.wrapS = grassTex.wrapT = THREE.RepeatWrapping;
    grassTex.repeat.set(40, 40);

    const grassGeo = new THREE.PlaneGeometry(460, 460);
    const grassMat = new THREE.MeshStandardMaterial({ map: grassTex, roughness: 0.94, metalness: 0.0 });
    const grassMesh = new THREE.Mesh(grassGeo, grassMat);
    grassMesh.rotation.x = -Math.PI / 2;
    grassMesh.position.y = -0.02;
    grassMesh.receiveShadow = true;
    this.scene.add(grassMesh);

    // 2. 遠景層疊山巒輪廓（營造台灣郊區河濱／飛行場自然景深）
    const hillColors = [0x839e9e, 0x78969b, 0x90a9a8];
    const hills = [
      { x: -115, z: -204, rx: 80, ry: 9, rz: 24, c: 0 },
      { x: -20,  z: -225, rx: 85, ry: 11, rz: 27, c: 1 },
      { x: 95,  z: -205, rx: 72, ry: 8, rz: 24, c: 2 },
      { x: -176, z: -70, rx: 30, ry: 13, rz: 78, c: 1 },
      { x: 178,  z: -65, rx: 30, ry: 12, rz: 82, c: 0 }
    ];
    hills.forEach((h) => {
      const hillMat = new THREE.MeshStandardMaterial({
        color: hillColors[h.c],
        roughness: 0.95,
        metalness: 0.0
      });
      const hill = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 14), hillMat);
      hill.scale.set(h.rx, h.ry, h.rz);
      hill.position.set(h.x, -3.5, h.z);
      this.scene.add(hill);
    });

    // 3. 天空立體積雲群（隨風緩慢漂浮）
    const cloudCanvas=document.createElement('canvas');
    cloudCanvas.width=cloudCanvas.height=128;
    const cc=cloudCanvas.getContext('2d'), ci=cc.createImageData(128,128);
    for(let y=0;y<128;y++)for(let x=0;x<128;x++){
      const dx=(x-63.5)/63.5,dy=(y-63.5)/63.5;
      const edge=Math.max(0,1-dx*dx-dy*dy);
      const n=window.CAASceneDetail.noise(x/18,y/18,8,27);
      const i=(y*128+x)*4, shade=235+16*(1-y/128);
      ci.data[i]=shade;ci.data[i+1]=shade+2;ci.data[i+2]=255;
      ci.data[i+3]=255*Math.min(1,edge*edge*(0.6+n*0.8));
    }
    cc.putImageData(ci,0,0);
    const cloudTex=new THREE.CanvasTexture(cloudCanvas);
    cloudTex.colorSpace=THREE.SRGBColorSpace;
    const cloudMat=new THREE.SpriteMaterial({map:cloudTex,transparent:true,opacity:0.68,depthWrite:false,fog:false});
    const cloudSeeds=[[-65,44,-95,1.2],[25,48,-110,1.45],[88,42,-85,1.1],[-92,40,-25,1.0],[96,46,-15,1.25]];
    cloudSeeds.forEach(([cx,cy,cz,cs])=>{
      const cg=new THREE.Group();
      for(const [x,y,z,w,h] of [[0,0,0,20,6],[-8,-.5,1,14,5],[8,-.5,-1,15,5],[2,1.4,0,12,5]]){
        const m=new THREE.Sprite(cloudMat);
        m.position.set(x*cs,y*cs,z*cs);m.scale.set(w*cs,h*cs,1);cg.add(m);
      }
      cg.position.set(cx,cy,cz);this.scene.add(cg);this.clouds.push(cg);
    });

    // 4. 考場外圍白色安全圍欄（航站標準低矮護欄，界定草地與鋪面邊界）
    const fenceMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.5, metalness: 0.15 });
    const capMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.5 });
    const fenceGroup = new THREE.Group();

    const addFenceSpan = (x1, z1, x2, z2, segments) => {
      const dx = (x2 - x1) / segments;
      const dz = (z2 - z1) / segments;
      const segLen = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz);

      for (let i = 0; i <= segments; i++) {
        const fx = x1 + dx * i;
        const fz = z1 + dz * i;
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.68, 8), fenceMat);
        post.position.set(fx, 0.34, fz);
        post.castShadow = true;
        fenceGroup.add(post);

        if (i % 3 === 0) {
          const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.06, 8), capMat);
          cap.position.set(fx, 0.70, fz);
          fenceGroup.add(cap);
        }

        if (i < segments) {
          [0.24, 0.52].forEach((ry) => {
            const rail = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.045, segLen), fenceMat);
            rail.position.set(fx + dx * 0.5, ry, fz + dz * 0.5);
            rail.rotation.y = angle;
            fenceGroup.add(rail);
          });
        }
      }
    };
    // 城南校區是開放草地與道路，不是封閉公園；側側欄杆僅作外圍參照。
    addFenceSpan(-25.5, -28, -25.5, 9, 12);
    addFenceSpan(25.5, -28, 25.5, 9, 12);
    this.fiveEdgeFenceGroup = fenceGroup;
    this.scene.add(fenceGroup);

    // 5. 精緻自然景觀樹種模型（台灣樟樹/榕樹分枝圓潤闊葉樹 & 多層景觀松柏 + 修剪灌木叢）
    const barkDarkMat = new THREE.MeshStandardMaterial({ color: 0x563d2d, roughness: 0.92 });
    const barkWarmMat = new THREE.MeshStandardMaterial({ color: 0x6b4c38, roughness: 0.88 });
    const leafPalette = [
      new THREE.MeshStandardMaterial({ color: 0x2f6e49, roughness: 0.82 }),
      new THREE.MeshStandardMaterial({ color: 0x3d8456, roughness: 0.80 }),
      new THREE.MeshStandardMaterial({ color: 0x4f9a65, roughness: 0.78 }),
      new THREE.MeshStandardMaterial({ color: 0x27593b, roughness: 0.85 })
    ];
    const puffGeo = new THREE.IcosahedronGeometry(1, 2);

    // 樹種 A：自然分枝闊葉喬木（樟樹／台灣欒樹風格）
    const createBroadleafTree = (scale = 1.0, variant = 0) => {
      const g = new THREE.Group();
      // 樹幹基部根張與微傾主幹
      const lowerTrunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18 * scale, 0.29 * scale, 1.5 * scale, 9), barkDarkMat);
      lowerTrunk.position.y = 0.75 * scale;
      lowerTrunk.rotation.z = 0.03;
      lowerTrunk.castShadow = true;
      g.add(lowerTrunk);

      const upperTrunk = new THREE.Mesh(new THREE.CylinderGeometry(0.11 * scale, 0.18 * scale, 1.35 * scale, 8), barkDarkMat);
      upperTrunk.position.set(-0.04 * scale, 2.05 * scale, 0);
      upperTrunk.rotation.z = -0.04;
      upperTrunk.castShadow = true;
      g.add(upperTrunk);

      // 三向主分枝延伸入樹冠
      const branches = [
        { rx: 0.42, rz: 0.35, y: 2.35, len: 1.15 },
        { rx: -0.38, rz: -0.42, y: 2.25, len: 1.1 },
        { rx: -0.25, rz: 0.45, y: 2.45, len: 1.0 }
      ];
      branches.forEach((b) => {
        const br = new THREE.Mesh(new THREE.CylinderGeometry(0.045 * scale, 0.09 * scale, b.len * scale, 7), barkWarmMat);
        br.position.set(-b.rz * 0.42 * scale, b.y * scale, b.rx * 0.42 * scale);
        br.rotation.set(b.rx, 0, b.rz);
        br.castShadow = true;
        g.add(br);
      });

      // 多團飽滿交錯樹冠葉團
      const clusters = [
        [0.0,  3.55,  0.0,  1.55, 1.15, 1.50, 1],
        [-0.95, 3.05,  0.55, 1.18, 0.92, 1.15, 0],
        [0.95,  3.12,  0.48, 1.22, 0.95, 1.18, 2],
        [0.15,  3.00, -0.95, 1.20, 0.90, 1.12, 3],
        [-0.72, 3.45, -0.68, 1.08, 0.88, 1.05, 1],
        [0.78,  3.50, -0.58, 1.05, 0.86, 1.02, 2],
        [0.05,  4.22,  0.10, 1.12, 0.84, 1.08, 2]
      ];
      clusters.forEach(([cx, cy, cz, sx, sy, sz, matIdx]) => {
        const mat = leafPalette[(matIdx + variant) % leafPalette.length];
        const foliage = new THREE.Mesh(puffGeo, mat);
        foliage.scale.set(sx * scale, sy * scale, sz * scale);
        foliage.position.set(cx * scale, cy * scale, cz * scale);
        foliage.castShadow = true;
        foliage.receiveShadow = true;
        g.add(foliage);
      });

      g.rotation.y = variant * 1.37;
      return g;
    };

    // 樹種 B：優雅多層傘狀松柏（羅漢松／景觀南洋杉風格）
    const createLayeredCypress = (scale = 1.0, variant = 0) => {
      const g = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.08 * scale, 0.22 * scale, 3.8 * scale, 9), barkWarmMat);
      trunk.position.y = 1.9 * scale;
      trunk.castShadow = true;
      g.add(trunk);

      const tiers = [
        { y: 1.75, r: 1.48, h: 0.62, m: 3 },
        { y: 2.55, r: 1.22, h: 0.56, m: 0 },
        { y: 3.28, r: 0.94, h: 0.50, m: 1 },
        { y: 3.92, r: 0.62, h: 0.45, m: 2 }
      ];
      tiers.forEach((t, i) => {
        const pad = new THREE.Mesh(puffGeo, leafPalette[(t.m + variant) % leafPalette.length]);
        pad.scale.set(t.r * scale, t.h * scale, t.r * 0.94 * scale);
        pad.position.set(((i % 2 === 0 ? 1 : -1) * 0.06) * scale, t.y * scale, 0);
        pad.rotation.y = i * 0.8;
        pad.castShadow = true;
        pad.receiveShadow = true;
        g.add(pad);
      });

      g.rotation.y = variant * 0.95;
      return g;
    };

    // 景觀修剪灌木叢
    const createShrub = (scale = 1.0, matIdx = 0) => {
      const g = new THREE.Group();
      [[0, 0.36, 0, 0.62, 0.44, 0.58], [-0.42, 0.28, 0.18, 0.44, 0.34, 0.42], [0.44, 0.30, -0.12, 0.46, 0.36, 0.44]].forEach(
        ([bx, by, bz, sx, sy, sz], j) => {
          const m = new THREE.Mesh(puffGeo, leafPalette[(matIdx + j) % leafPalette.length]);
          m.scale.set(sx * scale, sy * scale, sz * scale);
          m.position.set(bx * scale, by * scale, bz * scale);
          m.castShadow = true;
          g.add(m);
        }
      );
      return g;
    };

    // 環場自然錯落配置喬木與灌木（避開考場視線遮擋，營造精緻飛行公園氛圍）
    const treePlacements = [
      { x: -40.5, z: -62, s: 1.04, type: 'broad', v: 0 },
      { x: -30.5, z: -78, s: 0.86, type: 'broad', v: 1 },
      { x: -12.8, z: -85, s: 0.98, type: 'broad', v: 2 },
      { x:  20.2, z: -81, s: 0.95, type: 'broad', v: 1 },
      { x: 31.5,  z: -66, s: 1.02, type: 'broad', v: 2 },
      { x: 42.8,  z: -55, s: 1.0, type: 'broad', v: 3 },
      { x: -43, z: -16, s: 0.9, type: 'broad', v: 0 },
      { x: -48, z: -4, s: 1.0, type: 'broad', v: 1 },
      { x: -35, z: 16, s: 0.95, type: 'broad', v: 2 },
      { x: 44, z: -21, s: 1.03, type: 'broad', v: 0 },
      { x: 50, z: -3, s: 0.9, type: 'broad', v: 3 },
      { x: 39, z: 15, s: 1.1, type: 'broad', v: 2 },
      { x: -23.5, z:  21.5, s: 1.06, type: 'cypress', v: 1 },
      { x:  24.5, z:  21.0, s: 1.10, type: 'broad', v: 3 }
    ];
    treePlacements.forEach((tp) => {
      const tree = tp.type === 'broad'
        ? createBroadleafTree(tp.s, tp.v)
        : createLayeredCypress(tp.s, tp.v);
      tree.position.set(tp.x, 0, tp.z);
      this.scene.add(tree);
    });

    const shrubPlacements = [
      [-21.8, -26.2, 1.05, 0], [21.8, -26.2, 1.1, 1],
      [-22.6, -10.5, 0.95, 2], [22.6, -9.5, 1.0, 1],
      [-22.4, 5.5, 0.9, 0],    [22.4, 6.2, 0.95, 2]
    ];
    shrubPlacements.forEach(([sx, sz, ss, mi]) => {
      const shrub = createShrub(ss, mi);
      shrub.position.set(sx, 0, sz);
      this.scene.add(shrub);
    });
  }

  /**
   * 參考宜大城南校區公開空拍與現場照片的視覺地物：開闊草地、鄰接道路／跑道、
   * 弧形遮棚與遠端低樓、電桿。位置為示意重建，非實測地圖，皆在考場外。
   * 來源 https://niu-uav.niu.edu.tw/p/404-1060-33734.php
   *      https://www.niu.edu.tw/p/406-1000-36028,r43.php
   */
  buildCampusReferenceSurroundings() {
    const group = new THREE.Group();
    group.name='niu-chengnan-visual-reference';
    this.campusReferenceGroup=group;
    const ground=(w,d,x,z,color,y=0.003)=>{
      const m=new THREE.Mesh(new THREE.PlaneGeometry(w,d),new THREE.MeshStandardMaterial({color,roughness:0.96}));
      m.rotation.x=-Math.PI/2;m.position.set(x,y,z);m.receiveShadow=true;group.add(m);return m;
    };
    // 鄰接的狹長瀝青跑道與遠端道路，各自與多旋翼水泥場隔著草帶。
    ground(8,160,-36,-60,0x51575a);
    ground(88,5,0,-36,0x686c6b);
    [ -39.5,-32.5 ].forEach(x=>ground(0.12,160,x,-60,0xe0e0d2,0.009));
    for(let z=-132;z<18;z+=7)ground(0.15,3.2,-36,z,0xe3e4d7,0.009);
    for(let x=-42;x<42;x+=8)ground(3.5,0.12,x,-36,0xdedbd0,0.009);
    // 低矮路緣草帶與遠方田區色塊，保持利用地面透視的距離感。
    ground(32,30,-17,-62,0x739151,0.001);
    ground(33,30,18,-62,0x618047,0.001);
    const mat=c=>new THREE.MeshStandardMaterial({color:c,roughness:0.84});
    const concrete=mat(0xd4d4cb), gray=mat(0xbcbdb9), roof=mat(0x6d7779), glass=mat(0x56727a);
    const box=(w,h,d,x,y,z,material)=>{
      const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);m.position.set(x,y,z);m.receiveShadow=true;group.add(m);return m;
    };
    // 公開照片中的白灰色弧形棚架以原創 3D 幾何概略表現，並不宣稱精確方位或尺寸。
    const shelterStart = group.children.length;
    const shelterX=-25.7,shelterZ=-12.5,shelterWidth=4.8,shelterLength=12.5;
    const archShape=new THREE.Shape();archShape.moveTo(-shelterWidth/2,0);
    archShape.quadraticCurveTo(0,2.3,shelterWidth/2,0);
    archShape.lineTo(shelterWidth/2,-0.15);archShape.quadraticCurveTo(0,2.12,-shelterWidth/2,-0.15);archShape.closePath();
    const canopy=new THREE.Mesh(new THREE.ExtrudeGeometry(archShape,{depth:shelterLength,bevelEnabled:false,curveSegments:20}),concrete);
    canopy.position.set(shelterX,2.5,shelterZ-shelterLength/2);canopy.castShadow=true;group.add(canopy);
    for(const dx of [-2.1,2.1])for(const dz of [-5.8,0,5.8])box(0.10,2.5,0.10,shelterX+dx,1.25,shelterZ+dz,gray);
    this.fiveEdgeShelterObjects=group.children.slice(shelterStart).map(mesh=>({mesh,x:mesh.position.x}));
    // 遠端低層建物與獨立電桿：出現在公開照片的平原地景中，提供穩定背景而非飛行障礙。
    const buildings=[[-31,-65,9,3.4,6],[-11,-89,12,6.5,8],[14,-72,8,4.7,6],[33,-74,9,8.2,7],[48,-62,12,3.2,7]];
    const facade=[mat(0xbfc4bb),mat(0xd1cbb9),mat(0xc4cecd)];
    const frame=mat(0x717e7f), sill=mat(0xa9b1aa);
    const glazing=[mat(0x466a77),mat(0x698893),mat(0x54727c)];
    buildings.forEach(([x,z,w,h,d],bi)=>{
      box(w,h,d,x,h/2,z,facade[bi%facade.length]);
      box(w+0.5,0.18,d+0.5,x,h+0.09,z,roof);
      box(w+0.18,0.14,d+0.18,x,0.18,z,gray);
      // Roof parapet and service enclosure give buildings a readable silhouette.
      box(w+0.12,0.27,0.14,x,h+0.25,z+d/2,concrete);
      box(1.6,0.55,1.1,x-w*0.22,h+0.43,z,roof);
      const floors=Math.max(1,Math.floor(h/2.6)), cols=Math.max(3,Math.floor(w/2.0));
      for(let k=0;k<floors;k++){
        const y=1.55+k*2.5;
        if(k>0)box(w+0.12,0.12,0.16,x,k*2.5+0.15,z+d/2+0.04,sill);
        for(let j=0;j<cols;j++){
          const wx=x+(j-(cols-1)/2)*(w-0.8)/cols, ww=(w-0.8)/cols*0.71;
          box(ww+0.13,1.12,0.09,wx,y,z+d/2+0.035,frame);
          box(ww,0.94,0.10,wx,y,z+d/2+0.07,glazing[(j+k+bi)%3]);
          box(0.035,0.98,0.12,wx,y,z+d/2+0.09,frame);
          box(ww+0.18,0.07,0.22,wx,y-0.55,z+d/2+0.10,sill);
        }
      }
    });
    // Distant varied tree line, batched into two instanced meshes. It stays
    // outside the training area and is purely a visual distance reference.
    const rng=window.CAASceneDetail.random(823);
    const leafCanvas=document.createElement('canvas');leafCanvas.width=leafCanvas.height=128;
    const lc=leafCanvas.getContext('2d'), li=lc.createImageData(128,128);
    const leafRand=window.CAASceneDetail.random(721);
    for(let y=0;y<128;y++)for(let x=0;x<128;x++){
      const i=(y*128+x)*4;
      const v=195+40*window.CAASceneDetail.noise(x/4,y/4,32,33)+20*leafRand();
      li.data[i]=li.data[i+1]=li.data[i+2]=v;li.data[i+3]=255;
    }
    lc.putImageData(li,0,0);
    const leafMap=new THREE.CanvasTexture(leafCanvas);leafMap.colorSpace=THREE.SRGBColorSpace;
    const crowns=new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1,2),
      new THREE.MeshStandardMaterial({map:leafMap,roughness:0.95}),240);
    const trunks=new THREE.InstancedMesh(new THREE.CylinderGeometry(0.10,0.17,1,7),roof,48);
    const dummy=new THREE.Object3D(), leafColors=[0x416b40,0x567c48,0x60834c,0x375d3c];
    let ci=0, ti=0;
    for(let i=0;i<48;i++){
      const x=-65+i*2.8+(rng()-.5)*2.8,z=-49-rng()*13, h=1.6+rng()*2.8;
      dummy.position.set(x,h*.38,z);dummy.scale.set(1,h*.76,1);dummy.rotation.set(0,0,0);dummy.updateMatrix();trunks.setMatrixAt(ti++,dummy.matrix);
      for(let j=0;j<5;j++){
        const a=j*1.2566, r=j===0?0:0.65;
        dummy.position.set(x+Math.cos(a)*r,h*(j===0?1:0.84),z+Math.sin(a)*r);
        dummy.scale.set(0.75+rng()*.55,0.60+rng()*.48,0.75+rng()*.55);
        dummy.rotation.set(0,rng()*6.28,0);dummy.updateMatrix();
        crowns.setMatrixAt(ci,dummy.matrix);crowns.setColorAt(ci,new THREE.Color(leafColors[Math.floor(rng()*4)]));ci++;
      }
    }
    crowns.instanceMatrix.needsUpdate=true;trunks.instanceMatrix.needsUpdate=true;
    group.add(crowns,trunks);
    const poleMat=mat(0x9b9e93);
    for(const x of [-32,-15,4,25,40]){
      const pole=new THREE.Mesh(new THREE.CylinderGeometry(0.09,0.13,6.7,8),poleMat);
      pole.position.set(x,3.35,-48);group.add(pole);
      box(0.72,0.07,0.08,x,6.4,-48,roof);
    }
    this.scene.add(group);
  }

  /**
   * 模擬宜大城南公開照片的淺灰水泥鋪面；既有考科幾何仍保持 (40m x 36m)
   */
  buildCourtTarmac() {
    const worldW = 40; // X: -20m ~ +20m
    const worldH = 36; // Z: -24m ~ +12m (中心點 Z = -6m)
    const centerZ = -6.0;

    const canvas = document.createElement('canvas');
    canvas.width = 2048;
    canvas.height = Math.round(2048 * (worldH / worldW));
    const ctx = canvas.getContext('2d');

    const scaleX = canvas.width / worldW;
    const scaleZ = canvas.height / worldH;
    const px = (x) => (x + worldW / 2) * scaleX;
    const pz = (z) => (z - (centerZ - worldH / 2)) * scaleZ;
    const m2px = (m) => m * scaleX;

    // 1. 淺灰水泥鋪面、微小顆粒與接縫（公開考場照片參考）
    ctx.fillStyle = '#969b97';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // Broad, subtle concrete curing variation under the painted markings.
    const mottled=document.createElement('canvas');mottled.width=mottled.height=256;
    const mc=mottled.getContext('2d'), mi=mc.createImageData(256,256);
    for(let y=0;y<256;y++)for(let x=0;x<256;x++){
      const i=(y*256+x)*4, n=window.CAASceneDetail.noise(x/16,y/16,16,91);
      const v=115+45*n;mi.data[i]=v;mi.data[i+1]=v+3;mi.data[i+2]=v+1;mi.data[i+3]=255;
    }
    mc.putImageData(mi,0,0);ctx.save();ctx.globalAlpha=0.28;
    ctx.drawImage(mottled,0,0,canvas.width,canvas.height);ctx.restore();
    const surfaceRandom=window.CAASceneDetail.random(401);
    for (let i = 0; i < 72000; i++) {
      const rx = surfaceRandom() * canvas.width;
      const ry = surfaceRandom() * canvas.height;
      const shade = surfaceRandom() > 0.5 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.08)';
      ctx.fillStyle = shade;
      ctx.fillRect(rx, ry, 1, 1);
    }

    // 水泥伸縮縫，讓近／遠地面有等距尺度。
    ctx.save();ctx.strokeStyle='rgba(65,69,67,0.16)';ctx.lineWidth=m2px(0.035);
    for(let x=-20;x<=20;x+=4){ctx.beginPath();ctx.moveTo(px(x),pz(-24));ctx.lineTo(px(x),pz(12));ctx.stroke();}
    for(let z=-24;z<=12;z+=4){ctx.beginPath();ctx.moveTo(px(-20),pz(z));ctx.lineTo(px(20),pz(z));ctx.stroke();}
    ctx.restore();

    // 考場外框安全邊線
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = m2px(0.12);
    ctx.strokeRect(px(-18.5), pz(-22.5), m2px(37), m2px(33));

    // 1 公尺微細參考格線（協助空間距離判讀）
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
    ctx.lineWidth = 1.2;
    for (let x = -18; x <= 18; x += 2) {
      ctx.beginPath();
      ctx.moveTo(px(x), pz(-22.5));
      ctx.lineTo(px(x), pz(10.5));
      ctx.stroke();
    }
    for (let z = -22; z <= 10; z += 2) {
      ctx.beginPath();
      ctx.moveTo(px(-18.5), pz(z));
      ctx.lineTo(px(18.5), pz(z));
      ctx.stroke();
    }

    // 2. 五邊飛行標線（南側第 1、5 邊精確對齊 P3 ↔ P7 延伸白線 z = -3.0m）
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.lineWidth = m2px(0.09);
    ctx.beginPath();
    ctx.moveTo(px(-10.5), pz(-3.0));
    ctx.lineTo(px(10.5), pz(-3.0));
    ctx.stroke();

    ctx.strokeStyle = 'rgba(27, 99, 136, 0.75)';
    ctx.lineWidth = m2px(0.08);
    ctx.setLineDash([m2px(0.5), m2px(0.4)]);
    ctx.strokeRect(px(-8), pz(-16), m2px(16), m2px(13));
    ctx.restore();

    // 考生後方安全禁飛紅線 (z = +2.2m，飛越此線判定重大違失淘汰)
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 69, 58, 0.62)';
    ctx.lineWidth = m2px(0.10);
    ctx.setLineDash([m2px(0.6), m2px(0.35)]);
    ctx.beginPath();
    ctx.moveTo(px(-14), pz(2.2));
    ctx.lineTo(px(14), pz(2.2));
    ctx.stroke();
    ctx.restore();

    // 3. 8 字雙圓環狀跑道填色帶與粉紅/白色邊界線
    const L = this.cfg.LEFT_CENTER;
    const R = this.cfg.RIGHT_CENTER;
    const rNom = this.cfg.CIRCLE_RADIUS;                 // 5.0m
    const rIn = rNom - this.cfg.CORRIDOR_HALF_WIDTH;     // 3.0m
    const rOut = rNom + this.cfg.CORRIDOR_HALF_WIDTH;    // 7.0m

    // 兩外圓 (R=7m, 圓心距 10m) 交點角度 alpha = acos(5 / 7)
    const alpha = Math.acos(rNom / rOut);

    // 跑道微亮鋪面底帶
    ctx.save();
    ctx.fillStyle = 'rgba(244, 114, 182, 0.075)';
    ctx.beginPath();
    ctx.arc(px(L.x), pz(L.z), m2px(rOut), alpha, Math.PI * 2 - alpha, false);
    ctx.arc(px(R.x), pz(R.z), m2px(rOut), Math.PI + alpha, Math.PI * 3 - alpha, false);
    ctx.closePath();
    ctx.fill();

    // 挖空內圓背景色
    ctx.fillStyle = '#8b8e8a';
    [L, R].forEach((c) => {
      ctx.beginPath();
      ctx.arc(px(c.x), pz(c.z), m2px(rIn), 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.restore();

    // 粉紅色外圈與內圈邊界線（民航局考場經典粉紅/白雙色高對比標線）
    ctx.strokeStyle = '#d65d57';
    ctx.lineWidth = m2px(0.14);

    // 左外圈連續弧 + 右外圈連續弧（形成完整無重疊 8 字外框）
    ctx.beginPath();
    ctx.arc(px(L.x), pz(L.z), m2px(rOut), alpha, Math.PI * 2 - alpha, false);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(px(R.x), pz(R.z), m2px(rOut), Math.PI + alpha, Math.PI * 3 - alpha, false);
    ctx.stroke();

    // 左右內圈粉紅邊界 (R = 3.0m)
    [L, R].forEach((c) => {
      ctx.beginPath();
      ctx.arc(px(c.x), pz(c.z), m2px(rIn), 0, Math.PI * 2);
      ctx.stroke();

      // 內側白色細副線提升立體感
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.65)';
      ctx.lineWidth = m2px(0.04);
      ctx.beginPath();
      ctx.arc(px(c.x), pz(c.z), m2px(rIn + 0.1), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    });

    // H 點至 P4 進退場走廊邊線与中線
    ctx.save();
    ctx.strokeStyle = 'rgba(244, 114, 182, 0.55)';
    ctx.lineWidth = m2px(0.08);
    ctx.setLineDash([m2px(0.45), m2px(0.35)]);
    [-2.0, 2.0].forEach((cx) => {
      ctx.beginPath();
      ctx.moveTo(px(cx), pz(0));
      ctx.lineTo(px(cx), pz(-3.2));
      ctx.stroke();
    });
    ctx.restore();

    // H -> P4 白色導引中線
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
    ctx.lineWidth = m2px(0.09);
    ctx.setLineDash([m2px(0.5), m2px(0.35)]);
    ctx.beginPath();
    ctx.moveTo(px(0), pz(-1.05));
    ctx.lineTo(px(0), pz(this.cfg.P4_Z));
    ctx.stroke();
    ctx.restore();

    // 8 字標準中心航線虛線 (R = 5.0m)
    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = m2px(0.1);
    ctx.setLineDash([m2px(0.55), m2px(0.4)]);
    [L, R].forEach((c) => {
      ctx.beginPath();
      ctx.arc(px(c.x), pz(c.z), m2px(rNom), 0, Math.PI * 2);
      ctx.stroke();
    });
    ctx.restore();

    // 繪製 8 字繞行方向地面箭頭（左圓逆時針 CCW，右圓順時針 CW）
    const drawDirArrow = (wx, wz, headingRad, color) => {
      ctx.save();
      ctx.translate(px(wx), pz(wz));
      ctx.rotate(headingRad);
      ctx.fillStyle = color;
      const s = m2px(0.42);
      ctx.beginPath();
      ctx.moveTo(0, -s);
      ctx.lineTo(s * 0.72, s * 0.7);
      ctx.lineTo(0, s * 0.32);
      ctx.lineTo(-s * 0.72, s * 0.7);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };
    // 左圓逆時針箭頭 (NE, NW, SW, SE)
    drawDirArrow(L.x + 3.53, L.z - 3.53, -Math.PI / 4, 'rgba(255,255,255,0.75)');
    drawDirArrow(L.x - 3.53, L.z - 3.53, -3 * Math.PI / 4, 'rgba(255,255,255,0.75)');
    drawDirArrow(L.x - 3.53, L.z + 3.53, 3 * Math.PI / 4, 'rgba(255,255,255,0.75)');
    // 右圓順時針箭頭
    drawDirArrow(R.x - 3.53, R.z - 3.53, Math.PI / 4, 'rgba(255,255,255,0.75)');
    drawDirArrow(R.x + 3.53, R.z - 3.53, 3 * Math.PI / 4, 'rgba(255,255,255,0.75)');
    drawDirArrow(R.x + 3.53, R.z + 3.53, -3 * Math.PI / 4, 'rgba(255,255,255,0.75)');

    // 4. 起降點 H（照片所示深色 H / 圓圈；維持既有 2m 尺寸）
    const hx = px(this.cfg.H_POS.x);
    const hz = pz(this.cfg.H_POS.z);
    const hRadPx = m2px(this.cfg.H_RADIUS); // 半徑 1.0m = 直徑 2.0m

    ctx.beginPath();
    ctx.arc(hx, hz, hRadPx, 0, Math.PI * 2);
    ctx.fillStyle = '#a0a19b';
    ctx.fill();
    ctx.lineWidth = m2px(0.14);
    ctx.strokeStyle = '#40464b';
    ctx.stroke();

    // H 字樣
    ctx.fillStyle = '#40464b';
    const hw = m2px(0.76);
    const hh = m2px(0.96);
    const bar = m2px(0.18);
    ctx.fillRect(hx - hw / 2, hz - hh / 2, bar, hh);
    ctx.fillRect(hx + hw / 2 - bar, hz - hh / 2, bar, hh);
    ctx.fillRect(hx - hw / 2, hz - bar / 2, hw, bar);

    // H 前方正北指向小三角標記
    drawDirArrow(0, -1.35, 0, '#facc15');

    // P1 ~ P7 地面清爽噴漆編號（取代空中懸浮黑框，保持視野純淨無干擾）
    ctx.save();
    ctx.font = `700 ${Math.round(m2px(0.52))}px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(35, 42, 46, 0.94)';
    const coneLabelOffsets = {
      P4: [0.68, 0.62],
      P1: [0, -0.78],
      P2: [-0.82, 0],
      P3: [0, 0.78],
      P5: [0, -0.78],
      P6: [0.82, 0],
      P7: [0, 0.78]
    };
    Object.values(this.cfg.CONES).forEach((c) => {
      const [ox, oz] = coneLabelOffsets[c.id] || [0, 0.72];
      ctx.fillText(c.id, px(c.x + ox), pz(c.z + oz));
    });
    ctx.restore();

    // 5. 考生站位區與監評區地面標線 (Z = +7.0m)
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = m2px(0.08);
    ctx.strokeRect(px(-1.0), pz(6.2), m2px(2.0), m2px(1.6));
    ctx.fillStyle = 'rgba(250, 204, 21, 0.85)';
    ctx.font = `bold ${Math.round(m2px(0.32))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('考生站位區', px(0), pz(8.25));

    ctx.strokeStyle = '#38bdf8';
    ctx.strokeRect(px(1.8), pz(6.4), m2px(1.8), m2px(1.4));
    ctx.fillStyle = 'rgba(56, 189, 248, 0.85)';
    ctx.fillText('監評席', px(2.7), pz(8.25));

    const tarmacTex = new THREE.CanvasTexture(canvas);
    tarmacTex.colorSpace=THREE.SRGBColorSpace;
    tarmacTex.anisotropy = Math.min(8,this.renderer.capabilities.getMaxAnisotropy());

    const tarmacGeo = new THREE.PlaneGeometry(worldW, worldH);
    const tarmacMat = new THREE.MeshStandardMaterial({
      map: tarmacTex,
      roughness: 0.86,
      metalness: 0.04
    });
    const tarmacMesh = new THREE.Mesh(tarmacGeo, tarmacMat);
    tarmacMesh.rotation.x = -Math.PI / 2;
    tarmacMesh.position.set(0, 0.001, centerZ);
    tarmacMesh.receiveShadow = true;
    this.scene.add(tarmacMesh);
  }

  /**
   * 建立 P1 ~ P7 標準橘白相間交通錐與科目三角點標記
   */
  buildConesAndMarkers() {
    // 橘白相間角錐貼圖
    const coneCanvas = document.createElement('canvas');
    coneCanvas.width = 64;
    coneCanvas.height = 128;
    const cctx = coneCanvas.getContext('2d');
    cctx.fillStyle = '#f97316';
    cctx.fillRect(0, 0, 64, 128);
    cctx.fillStyle = '#ffffff';
    cctx.fillRect(0, 28, 64, 22);
    cctx.fillRect(0, 68, 64, 20);
    const coneTex = new THREE.CanvasTexture(coneCanvas);

    const coneMat = new THREE.MeshStandardMaterial({ map: coneTex, roughness: 0.45 });
    const baseMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });

    Object.values(this.cfg.CONES).forEach((c) => {
      const group = new THREE.Group();

      // 方形黑橡膠底座 (0.28m x 0.28m)
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.03, 0.28), baseMat);
      base.position.y = 0.015;
      base.castShadow = true;
      base.receiveShadow = true;

      // 錐體 (高 0.45m)
      const body = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.44, 18, 1, true), coneMat);
      body.position.y = 0.24;
      body.castShadow = true;

      group.add(base, body);
      group.position.set(c.x, 0, c.z);
      this.scene.add(group);
      this.coneObjects[c.id] = group;
    });

    // 科目三矩形航點地面藍光標記盤與標籤（預設半透明，切換至科目三時高亮）
    this.rectGroup = new THREE.Group();
    const markerMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide
    });

    Object.values(this.cfg.RECT_POINTS).forEach((rp) => {
      const g = new THREE.Group();
      const ring = new THREE.Mesh(new THREE.RingGeometry(rp.id==='H'?1.04:0.75, rp.id==='H'?1.15:1.05, 32), markerMat.clone());
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.012;

      const isHome = rp.id === 'H';
      const label = this.createTextBillboard(isHome?'HOME':rp.id+' · 20m', '#7dd3fc', 'rgba(15, 23, 42, 0.82)', isHome?1.2:3.1, isHome?0.5:0.85);
      label.position.y = isHome?0.65:2.0;

      g.add(ring, label);
      g.position.set(rp.x, 0, rp.z);
      this.rectGroup.add(g);
      this.rectObjects[rp.id] = g;
    });
    this.rectGroup.visible = false;
    this.scene.add(this.rectGroup);

    // --- G1 視距外 / 夜航 10m 儀表導引光門與夜間助航燈 ---
    this.g1Group = new THREE.Group();
    const hNightRing = new THREE.Mesh(
      new THREE.RingGeometry(1.02, 1.16, 40),
      new THREE.MeshBasicMaterial({ color: 0x34d399, side: THREE.DoubleSide })
    );
    hNightRing.rotation.x = -Math.PI / 2;
    hNightRing.position.y = 0.015;
    this.g1Group.add(hNightRing);

    const g1Alt = this.cfg.G1_POINTS.ALT;
    ['W1', 'W2', 'W3'].forEach((k) => {
      const wp = this.cfg.G1_POINTS[k];
      const wg = new THREE.Group();
      const gate = new THREE.Mesh(
        new THREE.TorusGeometry(1.25, 0.055, 10, 36),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
      );
      gate.position.y = g1Alt;
      const beamGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0, g1Alt - 1.25, 0)
      ]);
      const beam = new THREE.Line(
        beamGeo,
        new THREE.LineDashedMaterial({ color: 0x38bdf8, dashSize: 0.4, gapSize: 0.3, transparent: true, opacity: 0.5 })
      );
      beam.computeLineDistances();
      const lbl = this.createTextBillboard(`${wp.id} (10m)`, '#7dd3fc', 'rgba(15,23,42,0.88)', 1.8, 0.6);
      lbl.position.y = g1Alt + 1.9;
      wg.add(gate, beam, lbl);
      wg.position.set(wp.x, 0, wp.z);
      this.g1Group.add(wg);
    });
    this.g1Group.visible = false;
    this.scene.add(this.g1Group);

    // --- G2 農噴柵格航線與定點投擲標靶 ---
    this.g2Group = new THREE.Group();
    const g2p = this.cfg.G2_POINTS;
    const sprayPathGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(g2p.S1.x, 0.02, g2p.S1.z),
      new THREE.Vector3(g2p.S2.x, 0.02, g2p.S2.z),
      new THREE.Vector3(g2p.S3.x, 0.02, g2p.S3.z),
      new THREE.Vector3(g2p.S4.x, 0.02, g2p.S4.z)
    ]);
    const sprayPathLine = new THREE.Line(
      sprayPathGeo,
      new THREE.LineBasicMaterial({ color: 0x2dd4bf })
    );
    this.g2Group.add(sprayPathLine);

    ['S1', 'S2', 'S3', 'S4'].forEach((sk) => {
      const sp = g2p[sk];
      const lbl = this.createTextBillboard(sp.id, '#5eead4', 'rgba(15,23,42,0.84)', 0.9, 0.42);
      lbl.position.set(sp.x, 0.75, sp.z);
      this.g2Group.add(lbl);
    });

    // 定點投擲同心圓標靶
    const dropPad = new THREE.Group();
    dropPad.position.set(g2p.DROP.x, 0.015, g2p.DROP.z);
    const outerTarget = new THREE.Mesh(
      new THREE.CircleGeometry(1.1, 32),
      new THREE.MeshBasicMaterial({ color: 0xf97316 })
    );
    outerTarget.rotation.x = -Math.PI / 2;
    const midTarget = new THREE.Mesh(
      new THREE.CircleGeometry(0.68, 32),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    midTarget.rotation.x = -Math.PI / 2;
    midTarget.position.y = 0.003;
    const bullseye = new THREE.Mesh(
      new THREE.CircleGeometry(0.28, 24),
      new THREE.MeshBasicMaterial({ color: 0xef4444 })
    );
    bullseye.rotation.x = -Math.PI / 2;
    bullseye.position.y = 0.006;
    const dropLbl = this.createTextBillboard('投擲標靶', '#fed7aa', 'rgba(154,52,18,0.9)', 1.4, 0.5);
    dropLbl.position.y = 0.85;
    dropPad.add(outerTarget, midTarget, bullseye, dropLbl);
    this.g2Group.add(dropPad);

    // 已投擲落地包裹示意物
    this.droppedPackage = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.22, 0.28),
      new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.5 })
    );
    this.droppedPackage.position.set(g2p.DROP.x, 0.12, g2p.DROP.z);
    this.droppedPackage.visible = false;
    this.g2Group.add(this.droppedPackage);

    this.g2Group.visible = false;
    this.scene.add(this.g2Group);

    // --- G3 人群聚集上空 / POI 興趣點中心標靶塔與 8m 環繞光環 ---
    this.g3Group = new THREE.Group();
    const poi = this.cfg.G3_POI;
    const poiMonument = new THREE.Group();
    poiMonument.position.set(poi.CENTER.x, 0, poi.CENTER.z);

    const podium = new THREE.Mesh(
      new THREE.CylinderGeometry(0.65, 0.85, 0.45, 20),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6 })
    );
    podium.position.y = 0.225;
    podium.castShadow = true;

    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.30, 1.8, 16),
      new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.4 })
    );
    pillar.position.y = 1.35;
    pillar.castShadow = true;

    const beaconTop = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.38, 0),
      new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.3, metalness: 0.3 })
    );
    beaconTop.position.y = 2.55;

    const poiLbl = this.createTextBillboard('POI 興趣點中心', '#fde047', 'rgba(15,23,42,0.88)', 1.85, 0.55);
    poiLbl.position.y = 3.35;
    poiMonument.add(podium, pillar, beaconTop, poiLbl);
    this.g3Group.add(poiMonument);

    // 8m 高空環繞參考軌道圈
    const orbitRing = new THREE.Mesh(
      new THREE.TorusGeometry(poi.RADIUS, 0.035, 8, 64),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.5 })
    );
    orbitRing.rotation.x = Math.PI / 2;
    orbitRing.position.set(poi.CENTER.x, poi.ALT, poi.CENTER.z);
    this.g3Group.add(orbitRing);

    this.g3Group.visible = false;
    this.scene.add(this.g3Group);
  }

  /**
   * 五邊飛行的固定訓練參照物：四角外側 1.5m 標尺與每 2m 的地面刻度。
   * 全部以現有導航點計算，僅視覺輔助，不加入物理碰撞／評分。
   */
  buildFiveEdgeReferences() {
    const refs = window.CAAPilotView.fiveEdgeReferences(this.cfg.RECT_POINTS);
    this.fiveEdgeReferenceGroup = new THREE.Group();
    this.fiveEdgeReferenceGroup.name = 'five-edge-distance-reference';
    const route = ['M0','R1','R2','R3','R4','M0'].map(id=>this.cfg.RECT_POINTS[id]);
    // Independent ground and altitude guides; no collision geometry is added.
    const groundGeo = new THREE.BufferGeometry().setFromPoints(route.map(p=>new THREE.Vector3(p.x,0.04,p.z)));
    const ground = new THREE.Line(groundGeo,new THREE.LineDashedMaterial({color:0xffd54a,dashSize:1.6,gapSize:0.8,transparent:true,opacity:0.9}));
    ground.computeLineDistances(); ground.name='five-edge-ground-route';
    this.fiveEdgeReferenceGroup.add(ground);
    const routeGeo=new THREE.BufferGeometry().setFromPoints(route.map(p=>new THREE.Vector3(p.x,p.y,p.z)));
    const airborne=new THREE.Line(routeGeo,new THREE.LineDashedMaterial({color:0x0e7490,dashSize:2,gapSize:1.5,transparent:true,opacity:0.74}));
    airborne.computeLineDistances();airborne.name='five-edge-air-route';
    this.fiveEdgeReferenceGroup.add(airborne);
    for (const p of route.slice(1,5)) {
      const column=new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(p.x,0,p.z),new THREE.Vector3(p.x,p.y,p.z)]),
        new THREE.LineDashedMaterial({color:0x7dd3fc,dashSize:1,gapSize:1.3,transparent:true,opacity:0.4}));
      column.computeLineDistances();this.fiveEdgeReferenceGroup.add(column);
      const gateLabel=this.createTextBillboard(p.id+' 20m','#bae6fd','rgba(15,23,42,0.72)',3.2,0.8);
      gateLabel.position.set(p.x,p.y+1.15,p.z);this.fiveEdgeReferenceGroup.add(gateLabel);
    }
    const poleOrange = new THREE.MeshStandardMaterial({color:0xf97316,roughness:0.7});
    const poleWhite = new THREE.MeshStandardMaterial({color:0xf8fafc,roughness:0.65});
    const baseMaterial = new THREE.MeshStandardMaterial({color:0x334155,roughness:0.9});
    for (const p of refs.posts) {
      const post = new THREE.Group();
      post.name = 'distance-post-' + p.id;
      // 每段 0.5m，固定尺度：遠近由透視自然改變，不自動放大。
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.16,0.21,0.06,12),baseMaterial);
      base.position.y = 0.03;
      post.add(base);
      for(let i=0;i<3;i++){
        const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.05,0.05,0.5,12),i===1?poleWhite:poleOrange);
        stripe.position.y = 0.25+i*0.5;
        stripe.castShadow=true;
        post.add(stripe);
      }
      // 高度標尺帽顏色與白／橘段一致，保持遠端辨識。
      const cap=new THREE.Mesh(new THREE.SphereGeometry(0.07,10,8),poleWhite);
      cap.position.y=1.49;
      post.add(cap);
      post.position.set(p.x,0,p.z);
      this.fiveEdgeReferenceGroup.add(post);
    }
    const tickMaterial=new THREE.MeshBasicMaterial({color:0xcbd5e1,transparent:true,opacity:0.9,side:THREE.DoubleSide});
    for(const tick of refs.ticks){
      // 方向指向航線外側，與考場原有標線保持小間距。
      const length=tick.d%4===0?0.67:0.42;
      const mark=new THREE.Mesh(new THREE.PlaneGeometry(0.065,length),tickMaterial);
      mark.rotation.x=-Math.PI/2;
      mark.rotation.z=Math.atan2(tick.nx,tick.nz);
      mark.position.set(tick.x+tick.nx*(0.12+length/2),0.025,tick.z+tick.nz*(0.12+length/2));
      this.fiveEdgeReferenceGroup.add(mark);
    }
    this.fiveEdgeReferenceGroup.visible=false;
    this.scene.add(this.fiveEdgeReferenceGroup);
  }

  setCourseVisuals(courseId, activeStage = 1, levelId = 'pro') {
    // 五邊與同航線的緊急返航才顯示 80×20m 輔助標線。
    this.fiveEdgeReferenceGroup.visible = courseId === 'course3' || courseId === 'course_emerg' ||
      (courseId === 'full_exam' && (activeStage === 4 || activeStage === 5));
    const wide = this.fiveEdgeReferenceGroup.visible;
    // 寬航線需要開闊視野：監評帳篷移至飛手後方，外圍欄杆與棚架退出航線。
    // 切回小場地即恢復原場景位置。
    if (this.examinerGroup) this.examinerGroup.position.z = wide ? 3.2 : 0;
    if (this.fiveEdgeFenceGroup) for (const mesh of this.fiveEdgeFenceGroup.children) {
      const base = mesh.userData.baseX ?? (mesh.userData.baseX=mesh.position.x);
      mesh.position.x = base + (wide ? Math.sign(base)*22 : 0);
    }
    for(const {mesh,x} of this.fiveEdgeShelterObjects || []) mesh.position.x=x+(wide?-23:0);
    for(const cloud of this.clouds || []) { const y=cloud.userData.baseY ?? (cloud.userData.baseY=cloud.position.y); cloud.position.y=y+(wide?55:0); }
    this.rectGroup.visible =
      (courseId === 'course3') ||
      (courseId === 'course_emerg') ||
      (courseId === 'full_exam' && (activeStage === 4 || activeStage === 5));
    this.g1Group.visible = (courseId === 'g1_exam') || (levelId === 'g1' && courseId === 'free');
    this.g2Group.visible = (courseId === 'g2_exam') || (levelId === 'g2' && courseId === 'free');
    this.g3Group.visible = (courseId === 'g3_exam') || (levelId === 'g3' && courseId === 'free');
    if (this.g2TankGroup) {
      this.g2TankGroup.visible = (levelId === 'g2' || courseId === 'g2_exam');
    }
    if (this.droppedPackage) {
      this.droppedPackage.visible = false;
    }
  }

  /**
   * 建立動態風向袋（Windsock）：隨即時風速與風向轉向、充氣抬升並產生布料波動
   */
  buildWindsock() {
    const pos = this.cfg.WINDSOCK_POS;
    const h = this.cfg.WINDSOCK_HEIGHT;
    const root = new THREE.Group();
    root.position.set(pos.x, 0, pos.z);

    const poleMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.65, roughness: 0.35 });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.065, h, 12), poleMat);
    pole.position.y = h / 2;
    pole.castShadow = true;
    root.add(pole);

    // 頂部方位十字指標
    const cross1 = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.9, 8), poleMat);
    cross1.rotation.x = Math.PI / 2;
    cross1.position.y = h - 0.25;
    const cross2 = cross1.clone();
    cross2.rotation.z = Math.PI / 2;
    root.add(cross1, cross2);

    // 旋轉樞紐（對準氣流吹向）
    this.windsockPivot = new THREE.Group();
    this.windsockPivot.position.y = h - 0.05;
    root.add(this.windsockPivot);

    // 橫臂框架
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.28, 8), poleMat);
    arm.rotation.x = Math.PI / 2;
    arm.position.z = 0.14;
    this.windsockPivot.add(arm);

    // 5 節橘白相間布質錐環（依風速彎曲下垂或水平飄揚）
    const numSegs = 5;
    const segLen = 0.34;
    const radii = [0.22, 0.19, 0.16, 0.13, 0.10, 0.075];

    let parentNode = new THREE.Group();
    parentNode.position.set(0, 0, 0.26);
    this.windsockPivot.add(parentNode);

    for (let i = 0; i < numSegs; i++) {
      const segPivot = new THREE.Group();
      if (i > 0) segPivot.position.set(0, 0, segLen);

      const isOrange = i % 2 === 0;
      const mat = new THREE.MeshStandardMaterial({
        color: isOrange ? 0xf97316 : 0xf8fafc,
        roughness: 0.7,
        side: THREE.DoubleSide
      });
      // Cylinder 沿 Y 建立，轉為沿 +Z 延伸
      const geo = new THREE.CylinderGeometry(radii[i + 1], radii[i], segLen + 0.015, 14, 1, true);
      geo.rotateX(Math.PI / 2);
      geo.translate(0, 0, segLen / 2);

      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      segPivot.add(mesh);

      parentNode.add(segPivot);
      this.windsockSegments.push(segPivot);
      parentNode = segPivot;
    }

    this.scene.add(root);
  }

  /**
   * 考生與監評站位區立體配件（Z = +7m）
   */
  buildPilotAndExaminerZone() {
    const group = new THREE.Group();
    this.examinerGroup = group;

    // 監評桌與遮陽標誌桿（位於右側 +2.6m，不遮擋考生目視鏡頭）
    const tableMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.7 });
    const tableTop = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.05, 0.65), tableMat);
    tableTop.position.set(2.7, 0.78, 7.1);
    tableTop.castShadow = true;
    group.add(tableTop);

    [[-0.48, -0.26], [0.48, -0.26], [-0.48, 0.26], [0.48, 0.26]].forEach(([dx, dz]) => {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.78, 8), tableMat);
      leg.position.set(2.7 + dx, 0.39, 7.1 + dz);
      group.add(leg);
    });

    // 監評帳篷（深藍遮陽帳，位於考生視線右後方不遮擋考場）
    const poleMetal = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.6, roughness: 0.35 });
    const tentRoofMat = new THREE.MeshStandardMaterial({ color: 0x1e3a8a, roughness: 0.75 });
    [[-1.05, -0.85], [1.05, -0.85], [-1.05, 0.85], [1.05, 0.85]].forEach(([px, pz]) => {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 2.35, 8), poleMetal);
      p.position.set(2.7 + px, 1.175, 7.35 + pz);
      group.add(p);
    });
    const canopyRoof = new THREE.Mesh(new THREE.ConeGeometry(1.65, 0.55, 4), tentRoofMat);
    canopyRoof.rotation.y = Math.PI / 4;
    canopyRoof.position.set(2.7, 2.62, 7.35);
    canopyRoof.castShadow = true;
    group.add(canopyRoof);

    // 簡約監評人員示意模型
    const suitMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.75 });
    const headMat = new THREE.MeshStandardMaterial({ color: 0xfde68a, roughness: 0.65 });
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.85, 10), suitMat);
    torso.position.set(2.7, 1.05, 7.65);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 12), headMat);
    head.position.set(2.7, 1.62, 7.65);
    group.add(torso, head);

    this.scene.add(group);
  }

  /**
   * 空氣微粒流線系統（協助視覺感知環境風速與風向）
   */
  buildWindParticles() {
    const count = 160;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 34;
      positions[i * 3 + 1] = 0.4 + Math.random() * 5.5;
      positions[i * 3 + 2] = -22 + Math.random() * 30;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xe0f2fe,
      size: 0.09,
      transparent: true,
      opacity: 0.45,
      depthWrite: false
    });
    this.windParticles = new THREE.Points(geo, mat);
    this.scene.add(this.windParticles);
  }

  /**
   * 建立高辨識度考照級四旋翼無人機模型
   * 前臂鮮紅 + 機頂黃色機頭指向箭頭 + 前向白紅航行燈；後臂碳纖黑 + 綠色機尾狀態燈
   */
  buildDroneModel() {
    this.droneGroup = new THREE.Group();

    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.35, roughness: 0.45 });
    const shellMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, metalness: 0.15, roughness: 0.35 });
    const frontArmMat = new THREE.MeshStandardMaterial({ color: 0xef4444, metalness: 0.25, roughness: 0.4 });
    const rearArmMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.35, roughness: 0.5 });
    const skidMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.4, roughness: 0.5 });

    // 起落架高度偏移，使 pos.y = 0 時腳架剛好貼齊地面
    const chassis = new THREE.Group();
    chassis.position.y = 0.17;
    this.droneGroup.add(chassis);

    // 中心機身與白色上蓋
    const core = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.085, 0.26), bodyMat);
    core.castShadow = true;
    chassis.add(core);

    const topCap = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.035, 0.22), shellMat);
    topCap.position.y = 0.055;
    topCap.castShadow = true;
    chassis.add(topCap);

    // 機頂鮮明黃色機頭方向指標（遠距 LOS 目視也能一眼辨別機頭朝向 -Z）
    const arrowShape = new THREE.ConeGeometry(0.085, 0.19, 3);
    arrowShape.rotateX(-Math.PI / 2);
    const noseArrowMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
    const noseArrow = new THREE.Mesh(arrowShape, noseArrowMat);
    noseArrow.position.set(0, 0.082, -0.04);
    chassis.add(noseArrow);

    // 機鼻 FPV 雲台相機模組
    const camPod = new THREE.Mesh(new THREE.SphereGeometry(0.038, 12, 12), bodyMat);
    camPod.position.set(0, -0.025, -0.13);
    chassis.add(camPod);

    // GPS 蘑菇頭天線
    const gpsMast = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.07, 8), skidMat);
    gpsMast.position.set(0, 0.10, 0.04);
    const gpsDisk = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.014, 14), shellMat);
    gpsDisk.position.set(0, 0.138, 0.04);
    chassis.add(gpsMast, gpsDisk);

    // G1 夜航高亮度防撞爆閃燈 (Strobe Beacon)
    this.strobeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.strobeDome = new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 10), this.strobeMat);
    this.strobeDome.position.set(0, 0.095, 0.09);
    this.strobeDome.visible = false;
    chassis.add(this.strobeDome);

    // G2 農噴藥箱與雙側噴灑橫桿模組
    this.g2TankGroup = new THREE.Group();
    const tankMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.15, 0.09, 0.18),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35 })
    );
    tankMesh.position.set(0, -0.085, 0);
    const sprayBoom = new THREE.Mesh(
      new THREE.CylinderGeometry(0.007, 0.007, 0.62, 8),
      skidMat
    );
    sprayBoom.rotation.z = Math.PI / 2;
    sprayBoom.position.set(0, -0.125, 0);
    this.g2TankGroup.add(tankMesh, sprayBoom);
    this.g2TankGroup.visible = false;
    chassis.add(this.g2TankGroup);

    // G2 動態農噴水霧粒子系統
    const mistCount = 90;
    const mistPos = new Float32Array(mistCount * 3);
    for (let i = 0; i < mistCount; i++) {
      mistPos[i * 3] = (Math.random() - 0.5) * 0.6;
      mistPos[i * 3 + 1] = -Math.random() * 2.5;
      mistPos[i * 3 + 2] = (Math.random() - 0.5) * 0.3;
    }
    const mistGeo = new THREE.BufferGeometry();
    mistGeo.setAttribute('position', new THREE.BufferAttribute(mistPos, 3));
    this.sprayMist = new THREE.Points(
      mistGeo,
      new THREE.PointsMaterial({ color: 0xccfbf1, size: 0.13, transparent: true, opacity: 0.62, depthWrite: false })
    );
    this.sprayMist.visible = false;
    this.scene.add(this.sprayMist);

    // 雙側雪橇式起落架
    [-0.12, 0.12].forEach((sx) => {
      const skid = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.34, 8), skidMat);
      skid.rotation.x = Math.PI / 2;
      skid.position.set(sx, -0.158, 0);
      skid.castShadow = true;
      chassis.add(skid);

      [-0.09, 0.09].forEach((sz) => {
        const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.16, 8), skidMat);
        strut.position.set(sx, -0.08, sz);
        strut.rotation.z = sx > 0 ? 0.18 : -0.18;
        chassis.add(strut);
      });
    });

    // 四軸機臂、馬達、螺旋槳、護槳圈與航行燈
    // 前左 (-X, -Z), 前右 (+X, -Z), 後左 (-X, +Z), 後右 (+X, +Z)
    const armConfigs = [
      { x: -0.23, z: -0.23, isFront: true, spinDir: -1 },
      { x:  0.23, z: -0.23, isFront: true, spinDir:  1 },
      { x: -0.23, z:  0.23, isFront: false, spinDir: 1 },
      { x:  0.23, z:  0.23, isFront: false, spinDir: -1 }
    ];

    const propBladeMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4 });
    const propBlurMat = new THREE.MeshBasicMaterial({
      color: 0xcbd5e1,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false
    });

    armConfigs.forEach((ac) => {
      const armLen = Math.hypot(ac.x, ac.z);
      const armGeo = new THREE.CylinderGeometry(0.016, 0.02, armLen, 8);
      armGeo.rotateZ(Math.PI / 2);
      const arm = new THREE.Mesh(armGeo, ac.isFront ? frontArmMat : rearArmMat);
      arm.position.set(ac.x / 2, 0.01, ac.z / 2);
      arm.rotation.y = -Math.atan2(ac.z, ac.x);
      arm.castShadow = true;
      chassis.add(arm);

      // 馬達座
      const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.042, 12), bodyMat);
      motor.position.set(ac.x, 0.03, ac.z);
      chassis.add(motor);

      // 輕量化護槳外環（提高遠距機體輪廓辨識度）
      const guard = new THREE.Mesh(
        new THREE.TorusGeometry(0.165, 0.007, 6, 22),
        ac.isFront ? frontArmMat : rearArmMat
      );
      guard.rotation.x = Math.PI / 2;
      guard.position.set(ac.x, 0.038, ac.z);
      chassis.add(guard);

      // LED 高亮度方向燈（前紅燈、後綠燈）
      const ledMat = new THREE.MeshBasicMaterial({
        color: ac.isFront ? 0xff3b30 : 0x10b981
      });
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.024, 10, 10), ledMat);
      led.position.set(ac.x, -0.008, ac.z);
      chassis.add(led);

      // 螺旋槳組
      const rotorPivot = new THREE.Group();
      rotorPivot.position.set(ac.x, 0.056, ac.z);

      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.005, 0.028), propBladeMat);
      blade.castShadow = true;
      const blurDisk = new THREE.Mesh(new THREE.CircleGeometry(0.152, 20), propBlurMat);
      blurDisk.rotation.x = -Math.PI / 2;
      blurDisk.visible = false;

      rotorPivot.add(blade, blurDisk);
      chassis.add(rotorPivot);
      this.rotors.push({ pivot: rotorPivot, blurDisk, blade, dir: ac.spinDir });
    });

    this.scene.add(this.droneGroup);
  }

  /**
   * 地面垂直投影輔助光環與垂線（協助訓練時判讀無人機精確水平落點，可隨時關閉）
   */
  buildGroundProjection() {
    this.projGroup = new THREE.Group();

    const ringGeo = new THREE.RingGeometry(0.24, 0.30, 32);
    ringGeo.rotateX(-Math.PI / 2);
    this.projRingMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.projRing = new THREE.Mesh(ringGeo, this.projRingMat);
    this.projRing.position.y = 0.015;
    this.projGroup.add(this.projRing);

    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 1, 0)
    ]);
    this.projLineMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.42 });
    this.projLine = new THREE.Line(lineGeo, this.projLineMat);
    this.projLine.position.y = 0.02;
    this.projGroup.add(this.projLine);

    this.scene.add(this.projGroup);
  }

  /**
   * 當前測驗目標點動態導引光圈
   */
  buildTargetHighlight() {
    this.targetGroup = new THREE.Group();

    const groundHaloGeo = new THREE.RingGeometry(0.75, 0.95, 40);
    groundHaloGeo.rotateX(-Math.PI / 2);
    this.targetHaloMat = new THREE.MeshBasicMaterial({
      color: 0x10b981,
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.targetHalo = new THREE.Mesh(groundHaloGeo, this.targetHaloMat);
    this.targetHalo.position.y = 0.02;
    this.targetGroup.add(this.targetHalo);

    // 1.5m 標準高度空中目標環
    const airRingGeo = new THREE.TorusGeometry(0.65, 0.022, 8, 36);
    airRingGeo.rotateX(Math.PI / 2);
    this.targetAirRing = new THREE.Mesh(
      airRingGeo,
      new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.55 })
    );
    this.targetAirRing.position.y = 1.5;
    this.targetGroup.add(this.targetAirRing);

    this.targetGroup.visible = false;
    this.scene.add(this.targetGroup);
  }

  setTargetMarker(targetInfo) {
    if (!targetInfo || !this.showGuideRing) {
      this.targetGroup.visible = false;
      return;
    }
    this.targetGroup.visible = true;
    this.targetGroup.position.set(targetInfo.x, 0, targetInfo.z);
    // 僅在 G1/G3 等高空任務 (>= 4.5m) 顯示空中導引環，低空課目僅保留純淨地面光圈
    this.targetAirRing.visible = targetInfo.alt >= 4.5;
    if (targetInfo.alt >= 4.5) {
      this.targetAirRing.position.y = targetInfo.alt;
    }
  }

  /**
   * 即時與重播 3D 飛行軌跡線（支援「偏移誤差 / 飛行速度 / 轉頭平順度」三模式漸層著色）
   */
  buildTrajectoryLine() {
    this.maxTrailPoints = 2600;
    this.trailColorMode = 'offset'; // 'offset' | 'speed' | 'yaw'
    this.trailPositions = new Float32Array(this.maxTrailPoints * 3);
    this.trailColors = new Float32Array(this.maxTrailPoints * 3);
    this.trailMetaOffset = new Float32Array(this.maxTrailPoints);
    this.trailMetaSpeed = new Float32Array(this.maxTrailPoints);
    this.trailMetaYaw = new Float32Array(this.maxTrailPoints);
    this.trailMetaComp = new Uint8Array(this.maxTrailPoints);
    this.trailCount = 0;
    this.lastTrailPos = new THREE.Vector3(999, 999, 999);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.trailPositions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.trailColors, 3));
    geo.setDrawRange(0, 0);

    const mat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.90
    });
    this.trailLine = new THREE.Line(geo, mat);
    this.trailLine.frustumCulled = false;
    this.scene.add(this.trailLine);
  }

  clearTrajectory() {
    this.trailCount = 0;
    this.lastTrailPos.set(999, 999, 999);
    this.trailLine.geometry.setDrawRange(0, 0);
  }

  writeTrailVertexColor(pointIdx) {
    const cIdx = pointIdx * 3;
    const comp = this.trailMetaComp[pointIdx] === 1;
    const latErr = this.trailMetaOffset[pointIdx];
    const spd = this.trailMetaSpeed[pointIdx];
    const yawRateDeg = this.trailMetaYaw[pointIdx];

    let r = 0.19, g = 0.82, b = 0.35;

    if (this.trailColorMode === 'speed') {
      // 飛行速度著色：低速藍 (#0A84FF) -> 巡航青綠 (#30D158) -> 高速橘紅 (#FF9F0A -> #FF453A)
      const t = THREE.MathUtils.clamp(spd / 4.2, 0, 1);
      if (t < 0.5) {
        const u = t * 2;
        r = THREE.MathUtils.lerp(0.04, 0.19, u);
        g = THREE.MathUtils.lerp(0.52, 0.82, u);
        b = THREE.MathUtils.lerp(1.00, 0.35, u);
      } else {
        const u = (t - 0.5) * 2;
        r = THREE.MathUtils.lerp(0.19, 1.00, u);
        g = THREE.MathUtils.lerp(0.82, 0.32, u);
        b = THREE.MathUtils.lerp(0.35, 0.22, u);
      }
    } else if (this.trailColorMode === 'yaw') {
      // 偏航轉頭快慢平順度著色：平穩冰藍 (#64D2FF) -> 協調轉向紫橘 -> 急轉紅 (#FF453A)
      const t = THREE.MathUtils.clamp(yawRateDeg / 80.0, 0, 1);
      if (t < 0.5) {
        const u = t * 2;
        r = THREE.MathUtils.lerp(0.39, 0.75, u);
        g = THREE.MathUtils.lerp(0.82, 0.35, u);
        b = THREE.MathUtils.lerp(1.00, 0.95, u);
      } else {
        const u = (t - 0.5) * 2;
        r = THREE.MathUtils.lerp(0.75, 1.00, u);
        g = THREE.MathUtils.lerp(0.35, 0.27, u);
        b = THREE.MathUtils.lerp(0.95, 0.23, u);
      }
    } else {
      // 預設偏移誤差著色：精準綠 (#30D158) -> 擦邊橘黃 (#FF9F0A) -> 違規紅 (#FF453A)
      if (!comp) {
        r = 1.00; g = 0.27; b = 0.23;
      } else {
        const t = THREE.MathUtils.clamp((latErr - 0.4) / 1.4, 0, 1);
        r = THREE.MathUtils.lerp(0.19, 1.00, t);
        g = THREE.MathUtils.lerp(0.82, 0.62, t);
        b = THREE.MathUtils.lerp(0.35, 0.04, t);
      }
    }

    this.trailColors[cIdx] = r;
    this.trailColors[cIdx + 1] = g;
    this.trailColors[cIdx + 2] = b;
  }

  setTrajectoryColorMode(mode) {
    if (!['offset', 'speed', 'yaw'].includes(mode)) return;
    this.trailColorMode = mode;
    for (let i = 0; i < this.trailCount; i++) {
      this.writeTrailVertexColor(i);
    }
    this.trailLine.geometry.attributes.color.needsUpdate = true;
  }

  appendTrajectoryPoint(pos, isCompliant, metrics = null) {
    if (pos.y < 0.08) return;
    if (pos.distanceToSquared(this.lastTrailPos) < 0.025) return;

    if (this.trailCount >= this.maxTrailPoints) {
      this.trailPositions.copyWithin(0, 3);
      this.trailColors.copyWithin(0, 3);
      this.trailMetaOffset.copyWithin(0, 1);
      this.trailMetaSpeed.copyWithin(0, 1);
      this.trailMetaYaw.copyWithin(0, 1);
      this.trailMetaComp.copyWithin(0, 1);
      this.trailCount = this.maxTrailPoints - 1;
    }

    const pIdx = this.trailCount;
    const idx = pIdx * 3;
    this.trailPositions[idx] = pos.x;
    this.trailPositions[idx + 1] = pos.y + 0.12;
    this.trailPositions[idx + 2] = pos.z;

    this.trailMetaComp[pIdx] = isCompliant ? 1 : 0;
    this.trailMetaOffset[pIdx] = metrics ? (metrics.latErr || 0) : (isCompliant ? 0.2 : 2.2);
    this.trailMetaSpeed[pIdx] = metrics ? (metrics.speed || 0) : 0;
    this.trailMetaYaw[pIdx] = metrics ? Math.abs(metrics.yawRateDeg || 0) : 0;

    this.writeTrailVertexColor(pIdx);

    this.trailCount++;
    this.lastTrailPos.copy(pos);
    this.trailLine.geometry.attributes.position.needsUpdate = true;
    this.trailLine.geometry.attributes.color.needsUpdate = true;
    this.trailLine.geometry.setDrawRange(0, this.trailCount);
  }

  createTextBillboard(text, textColor, bgColor, worldW, worldH) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = bgColor;
    const r = 26;
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(12, 18, 232, 92, r);
    } else {
      ctx.rect(12, 18, 232, 92);
    }
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.fillStyle = textColor;
    ctx.font = 'bold 52px "Inter", "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, 66);

    const tex = new THREE.CanvasTexture(canvas);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(worldW, worldH, 1);
    return sprite;
  }

  update(dt, physics, isCompliant = true, extraState = {}) {
    // 1. 更新無人機空間座標與姿態四元數
    this.droneGroup.position.copy(physics.pos);
    this.droneGroup.quaternion.copy(physics.quat);

    // G1 夜航雙閃防撞爆閃燈動畫
    if (this.strobeDome) {
      const cycle = (performance.now() * 0.001) % 1.1;
      const flash = this.currentTheme === 'night' && (cycle < 0.09 || (cycle > 0.18 && cycle < 0.26));
      this.strobeDome.visible = flash;
    }

    // G2 農噴水霧粒子與投擲包裹顯示
    if (this.sprayMist) {
      const spraying = Boolean(extraState.isSpraying) && physics.pos.y > 0.5;
      this.sprayMist.visible = spraying;
      if (spraying) {
        this.sprayMist.position.set(physics.pos.x, physics.pos.y, physics.pos.z);
        const mAttr = this.sprayMist.geometry.attributes.position;
        const mArr = mAttr.array;
        const maxDrop = Math.min(physics.pos.y, 3.4);
        for (let i = 0; i < mArr.length; i += 3) {
          mArr[i + 1] -= 4.2 * dt;
          if (mArr[i + 1] < -maxDrop) {
            mArr[i] = (Math.random() - 0.5) * 0.65;
            mArr[i + 1] = -0.05;
            mArr[i + 2] = (Math.random() - 0.5) * 0.35;
          }
        }
        mAttr.needsUpdate = true;
      }
    }
    if (this.droppedPackage && extraState.payloadDropped !== undefined) {
      this.droppedPackage.visible = Boolean(extraState.payloadDropped);
    }

    // 螺旋槳轉速動畫
    const spinSpeed = physics.armed ? (18 + physics.motorThrottle * 58) : 0;
    this.rotors.forEach((r) => {
      if (spinSpeed > 0) {
        r.pivot.rotation.y += spinSpeed * dt * r.dir;
        r.blurDisk.visible = physics.motorThrottle > 0.25;
      } else {
        r.blurDisk.visible = false;
      }
    });

    // 2. 更新地面投影光環（純矩陣縮放，零每幀 GPU Buffer 重傳開銷）
    this.projGroup.visible = this.showProjection;
    if (this.showProjection) {
      this.projGroup.position.set(physics.pos.x, 0, physics.pos.z);
      const col = isCompliant ? 0x38bdf8 : 0xf43f5e;
      this.projRingMat.color.setHex(col);
      this.projLineMat.color.setHex(col);
      this.projLine.scale.y = Math.max(0.02, physics.pos.y + 0.14);
    }

    // 3. 軌跡可見性
    this.trailLine.visible = this.showTrajectory;

    // 4. 更新動態風向袋（依風向旋轉、依風速抬升充氣並產生布料波浪）
    const wind = physics.currentWindVec;
    const windSpd = physics.currentWindSpeed;
    if (this.windsockPivot) {
      if (windSpd > 0.05) {
        const targetYaw = Math.atan2(wind.x, wind.z);
        // 平滑角度插值
        let diff = targetYaw - this.windsockPivot.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.windsockPivot.rotation.y += diff * Math.min(1, dt * 4.5);
      }

      // 民航風向袋標準：0 m/s 自然下垂 (~74°)，7.5 m/s (約 15 kt) 幾乎完全水平伸直 (~5°)
      const inflateRatio = THREE.MathUtils.clamp(windSpd / 7.8, 0, 1);
      this.windsockPhase += dt * (2.5 + windSpd * 1.9);

      const totalDroop = THREE.MathUtils.lerp(1.28, 0.08, inflateRatio);
      const perSegDroop = totalDroop / this.windsockSegments.length;

      this.windsockSegments.forEach((seg, idx) => {
        const waveAmp = (0.02 + inflateRatio * 0.065) * (1 + idx * 0.28);
        const flutterPitch = Math.sin(this.windsockPhase - idx * 0.9) * waveAmp;
        const flutterYaw = Math.cos(this.windsockPhase * 0.85 - idx * 1.05) * waveAmp * 0.85;
        // 僅在首節承擔主要下垂角，後續節微彎呈現自然懸鏈曲線
        const baseDroop = idx === 0 ? totalDroop * 0.55 : perSegDroop * 0.45;
        seg.rotation.x = baseDroop + flutterPitch;
        seg.rotation.y = flutterYaw;
      });
    }

    // 5. 更新空氣流線微粒
    if (this.windParticles) {
      this.windParticles.visible = windSpd > 0.15;
      if (windSpd > 0.15) {
        const attr = this.windParticles.geometry.attributes.position;
        const arr = attr.array;
        for (let i = 0; i < arr.length; i += 3) {
          arr[i] += wind.x * dt;
          arr[i + 1] += wind.y * 0.25 * dt;
          arr[i + 2] += wind.z * dt;

          if (arr[i] > 18) arr[i] = -18;
          if (arr[i] < -18) arr[i] = 18;
          if (arr[i + 2] > 10) arr[i + 2] = -22;
          if (arr[i + 2] < -22) arr[i + 2] = 10;
          if (arr[i + 1] < 0.3 || arr[i + 1] > 6.5) arr[i + 1] = 1.2 + Math.random() * 3.5;
        }
        attr.needsUpdate = true;
      }
    }

    // 6. 目標導引光圈呼吸動畫與天空積雲微幅漂移
    if (this.clouds && this.clouds.length > 0) {
      // In zero wind clouds remain still; never substitute a fake wind vector.
      const driftX = wind.x * 0.14 * dt;
      const driftZ = wind.z * 0.14 * dt;
      this.clouds.forEach((cl) => {
        cl.position.x += driftX;
        cl.position.z += driftZ;
        if (cl.position.x > 130) cl.position.x = -130;
        if (cl.position.x < -130) cl.position.x = 130;
        if (cl.position.z > 60) cl.position.z = -135;
        if (cl.position.z < -135) cl.position.z = 60;
      });
    }

    if (this.targetGroup.visible) {
      const pulse = 1 + Math.sin(performance.now() * 0.005) * 0.08;
      this.targetHalo.scale.set(pulse, pulse, 1);
      this.targetAirRing.rotation.z += dt * 0.8;
    }
  }

  onResize() {
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }
}

window.CAAFieldScene = CAAFieldScene;
