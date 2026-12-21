// ─── src/world/city.js ───────────────────────────────────────────────────────
// InstancedMesh skyscrapers, rooftops, streets, Rapier static colliders, instanced traffic

import * as THREE from 'three';

// ── Procedural Canvas Textures ──────────────────────────────────────────────

function makeWindowTexture(width, height, floors, cols, baseColor, windowColor, litChance) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, width, height);

  // Subtle LEGO block horizontal seams
  ctx.fillStyle = 'rgba(0,0,0,0.14)';
  for (let row = 0; row < floors; row++) {
    const y = (row / floors) * height;
    ctx.fillRect(0, y, width, 1);
  }

  const padX = width * 0.08;
  const padY = height * 0.04;
  const cellW = (width - padX * 2) / cols;
  const cellH = (height - padY * 2) / floors;
  const winW = cellW * 0.62;
  const winH = cellH * 0.56;

  for (let row = 0; row < floors; row++) {
    for (let col = 0; col < cols; col++) {
      const x = padX + col * cellW + (cellW - winW) / 2;
      const y = padY + row * cellH + (cellH - winH) / 2;
      const lit = Math.random() < litChance;
      ctx.fillStyle = lit ? windowColor : '#1d2738';
      ctx.fillRect(x, y, winW, winH);
      if (lit) {
        ctx.fillStyle = 'rgba(255, 250, 220, 0.35)';
        ctx.fillRect(x + 1, y + 1, winW - 2, winH - 2);
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipMapLinearFilter;
  return tex;
}

function makeCityGroundTexture(blockSize, avenueWidth) {
  const tileUnits = blockSize + avenueWidth;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  // Asphalt base
  ctx.fillStyle = '#2d3038';
  ctx.fillRect(0, 0, size, size);

  const avePx = (avenueWidth / tileUnits) * size;
  const midAve = avePx / 2;

  // Yellow dashed center lines along both avenues (X and Z)
  ctx.strokeStyle = '#e6c229';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([10, 8]);

  // Vertical avenue center line
  ctx.beginPath();
  ctx.moveTo(midAve, avePx);
  ctx.lineTo(midAve, size);
  ctx.stroke();

  // Horizontal avenue center line
  ctx.beginPath();
  ctx.moveTo(avePx, midAve);
  ctx.lineTo(size, midAve);
  ctx.stroke();

  // Crosswalks at intersection
  ctx.setLineDash([]);
  ctx.fillStyle = '#d8dde6';
  for (let i = 0; i < 4; i++) {
    const offset = avePx * 0.18 + i * (avePx * 0.18);
    ctx.fillRect(offset, avePx + 2, 4, 8);
    ctx.fillRect(avePx + 2, offset, 8, 4);
  }

  // City block plaza/sidewalk pad visual
  ctx.fillStyle = '#7b828e';
  ctx.fillRect(avePx, avePx, size - avePx, size - avePx);
  ctx.strokeStyle = '#9aa1ad';
  ctx.lineWidth = 3;
  ctx.strokeRect(avePx + 1.5, avePx + 1.5, size - avePx - 3, size - avePx - 3);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ── City Generator ──────────────────────────────────────────────────────────

const BLOCK_SIZE = 38;    // Size of a city block
const AVENUE_WIDTH = 26;  // Wide avenues between blocks for comfortable flying/swinging
const GRID_COUNT = 24;    // 24x24 grid (~1.56km x 1.56km, instanced for 4GB RAM budget)

// Border walls keep bit 1 membership (0x0002) while colliding with everything (0xffff),
// so web and camera raycasts can skip them via NON_BORDER_FILTER_GROUPS (~0x0002 mask).
export const BORDER_COLLISION_GROUPS = 0x0002ffff;
export const NON_BORDER_FILTER_GROUPS = 0x0001fffd;

export class CityWorld {
  constructor(scene, rapierWorld, RAPIER) {
    this.scene = scene;
    this.rapierWorld = rapierWorld;
    this.RAPIER = RAPIER;

    this.buildings = [];      // { x, z, w, d, h } for physics & spawn queries
    this.props = [];
    this.perchPoints = [];    // THREE.Vector3[] for Point-Launch (rooftop corners + prop tops)
    this.trafficPool = [];
    this._trafficMesh = null;
    this._trafficCount = 90;
    this._dummy = new THREE.Object3D();
    this.worldSize = (BLOCK_SIZE + AVENUE_WIDTH) * GRID_COUNT + AVENUE_WIDTH;

    this._buildCity();
    this._buildBorders();
    this._buildTraffic();
  }

  _buildCity() {
    const RAPIER = this.RAPIER;
    const tileUnits = BLOCK_SIZE + AVENUE_WIDTH;
    const groundSize = tileUnits * GRID_COUNT + AVENUE_WIDTH;

    // ── Ground plane ──────────────────────────────────────────────
    const roadTex = makeCityGroundTexture(BLOCK_SIZE, AVENUE_WIDTH);
    roadTex.repeat.set(groundSize / tileUnits, groundSize / tileUnits);

    const groundGeo = new THREE.PlaneGeometry(groundSize, groundSize);
    const groundMat = new THREE.MeshLambertMaterial({ map: roadTex });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(groundSize / 2, 0, groundSize / 2);
    ground.receiveShadow = true;
    this.scene.add(ground);

    // Ground collider
    const groundBody = this.rapierWorld.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(groundSize / 2, -0.5, groundSize / 2)
    );
    this.rapierWorld.createCollider(
      RAPIER.ColliderDesc.cuboid(groundSize / 2, 0.5, groundSize / 2),
      groundBody
    );

    // ── Sidewalk slabs (1 per block) ──────────────────────────────
    const sidewalkGeo = new THREE.BoxGeometry(BLOCK_SIZE, 0.3, BLOCK_SIZE);
    const sidewalkMat = new THREE.MeshLambertMaterial({ color: 0x8d95a3 });
    const sidewalkMesh = new THREE.InstancedMesh(sidewalkGeo, sidewalkMat, GRID_COUNT * GRID_COUNT);
    sidewalkMesh.receiveShadow = true;
    let swIdx = 0;

    // ── Buildings ─────────────────────────────────────────────────
    const buildingColors = ['#53687e', '#6f7f90', '#485a70', '#837368', '#5c6e58'];
    const windowColors = ['#fff2aa', '#d8f3ff', '#ffe2b8', '#ffffff'];

    const windowTextures = [];
    for (let i = 0; i < 5; i++) {
      windowTextures.push(
        makeWindowTexture(
          128,
          256,
          10 + Math.floor(Math.random() * 8),
          4 + Math.floor(Math.random() * 3),
          buildingColors[i],
          windowColors[i % windowColors.length],
          0.45 + Math.random() * 0.25
        )
      );
    }

    const buildingData = [];
    const propData = [];
    const centerBlock = Math.floor(GRID_COUNT / 2);

    for (let bx = 0; bx < GRID_COUNT; bx++) {
      for (let bz = 0; bz < GRID_COUNT; bz++) {
        const originX = AVENUE_WIDTH + bx * tileUnits;
        const originZ = AVENUE_WIDTH + bz * tileUnits;

        // Place raised sidewalk slab
        this._dummy.position.set(originX + BLOCK_SIZE / 2, 0.15, originZ + BLOCK_SIZE / 2);
        this._dummy.rotation.set(0, 0, 0);
        this._dummy.scale.set(1, 1, 1);
        this._dummy.updateMatrix();
        sidewalkMesh.setMatrixAt(swIdx++, this._dummy.matrix);

        const swBody = this.rapierWorld.createRigidBody(
          RAPIER.RigidBodyDesc.fixed().setTranslation(originX + BLOCK_SIZE / 2, 0.15, originZ + BLOCK_SIZE / 2)
        );
        this.rapierWorld.createCollider(
          RAPIER.ColliderDesc.cuboid(BLOCK_SIZE / 2, 0.15, BLOCK_SIZE / 2),
          swBody
        );

        const isSpawnBlock = bx === centerBlock && bz === centerBlock;

        // 1 well-spaced skyscraper per block so wide avenues & plazas stay open for flying
        const w = isSpawnBlock ? 26 : (16 + Math.random() * 10);
        const d = isSpawnBlock ? 26 : (16 + Math.random() * 10);
        const isTallSkyscraper = !isSpawnBlock && Math.random() < 0.25;
        const h = isSpawnBlock
          ? 55
          : isTallSkyscraper
            ? (130 + Math.random() * 75)
            : (28 + Math.random() * 87);

        const px = originX + (BLOCK_SIZE - w) / 2;
        const pz = originZ + (BLOCK_SIZE - d) / 2;

        buildingData.push({ x: px, z: pz, w, d, h, texIdx: Math.floor(Math.random() * 5) });
        this.buildings.push({ x: px + w / 2, z: pz + d / 2, w, d, h, isSpawn: isSpawnBlock });

        // Register 4 rooftop corners as perch points
        this.perchPoints.push(
          new THREE.Vector3(px, h, pz),
          new THREE.Vector3(px + w, h, pz),
          new THREE.Vector3(px, h, pz + d),
          new THREE.Vector3(px + w, h, pz + d)
        );

        // Rooftop props (water tower, AC box) — keep spawn center clear
        if (Math.random() > 0.35) {
          const propW = 2 + Math.random() * 2.2;
          const propH = 2 + Math.random() * 3;
          const propX = isSpawnBlock ? px + 2 : px + 1 + Math.random() * Math.max(1, w - propW - 2);
          const propZ = isSpawnBlock ? pz + 2 : pz + 1 + Math.random() * Math.max(1, d - propW - 2);
          propData.push({
            x: propX,
            z: propZ,
            w: propW,
            d: propW,
            h: propH,
            y: h,
            isWaterTower: Math.random() > 0.5
          });
          // Register top-center of rooftop prop as perch point
          this.perchPoints.push(
            new THREE.Vector3(propX + propW / 2, h + propH, propZ + propW / 2)
          );
        }
      }
    }

    sidewalkMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(sidewalkMesh);

    // Build instanced meshes grouped by texture
    for (let texIdx = 0; texIdx < 5; texIdx++) {
      const subset = buildingData.filter(b => b.texIdx === texIdx);
      if (subset.length === 0) continue;

      const geo = new THREE.BoxGeometry(1, 1, 1);
      const mat = new THREE.MeshLambertMaterial({ map: windowTextures[texIdx] });
      const mesh = new THREE.InstancedMesh(geo, mat, subset.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      subset.forEach((b, i) => {
        this._dummy.position.set(b.x + b.w / 2, b.h / 2, b.z + b.d / 2);
        this._dummy.rotation.set(0, 0, 0);
        this._dummy.scale.set(b.w, b.h, b.d);
        this._dummy.updateMatrix();
        mesh.setMatrixAt(i, this._dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      this.scene.add(mesh);
    }

    // ── Building colliders ───────────────────────────────────────
    for (const b of this.buildings) {
      const body = this.rapierWorld.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(b.x, b.h / 2, b.z)
      );
      this.rapierWorld.createCollider(
        RAPIER.ColliderDesc.cuboid(b.w / 2, b.h / 2, b.d / 2),
        body
      );
    }

    // ── Rooftop props (InstancedMesh + colliders) ─────────────────
    if (propData.length > 0) {
      const propGeo = new THREE.BoxGeometry(1, 1, 1);
      const propMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
      const propMesh = new THREE.InstancedMesh(propGeo, propMat, propData.length);
      propMesh.castShadow = true;
      propMesh.receiveShadow = true;

      propData.forEach((p, i) => {
        const cx = p.x + p.w / 2;
        const cy = p.y + p.h / 2;
        const cz = p.z + p.d / 2;

        this._dummy.position.set(cx, cy, cz);
        this._dummy.rotation.set(0, 0, 0);
        this._dummy.scale.set(p.w, p.h, p.d);
        this._dummy.updateMatrix();
        propMesh.setMatrixAt(i, this._dummy.matrix);
        propMesh.setColorAt(i, new THREE.Color(p.isWaterTower ? 0x8b5a2b : 0x6f7885));

        const pBody = this.rapierWorld.createRigidBody(
          RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy, cz)
        );
        this.rapierWorld.createCollider(
          RAPIER.ColliderDesc.cuboid(p.w / 2, p.h / 2, p.d / 2),
          pBody
        );
      });
      propMesh.instanceMatrix.needsUpdate = true;
      propMesh.instanceColor.needsUpdate = true;
      this.scene.add(propMesh);
    }

    // ── Crisp stylized daytime sky ───────────────────────────────
    this.scene.background = new THREE.Color(0x7cc0e8);
    this.scene.fog = new THREE.Fog(0x7cc0e8, 180, 580);
  }

  // ── City Perimeter Borders (prevent falling off the world) ─────────────────

  _buildBorders() {
    const RAPIER = this.RAPIER;
    const S = this.worldSize;
    const wallHeight = 280;
    const wallThick = 4;

    const walls = [
      { x: S / 2, z: -wallThick / 2, w: S + wallThick * 2, d: wallThick },
      { x: S / 2, z: S + wallThick / 2, w: S + wallThick * 2, d: wallThick },
      { x: -wallThick / 2, z: S / 2, w: wallThick, d: S },
      { x: S + wallThick / 2, z: S / 2, w: wallThick, d: S },
    ];

    const barrierMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const curbMat = new THREE.MeshLambertMaterial({ color: 0xe63946 });

    for (const w of walls) {
      // Solid Rapier wall collider (tagged as border so webs never latch onto it)
      const body = this.rapierWorld.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(w.x, wallHeight / 2 - 10, w.z)
      );
      this.rapierWorld.createCollider(
        RAPIER.ColliderDesc.cuboid(w.w / 2, wallHeight / 2 + 10, w.d / 2)
          .setCollisionGroups(BORDER_COLLISION_GROUPS),
        body
      );

      // Subtle translucent boundary energy wall + red LEGO border curb
      const curb = new THREE.Mesh(new THREE.BoxGeometry(w.w, 1.5, w.d), curbMat);
      curb.position.set(w.x, 0.75, w.z);
      this.scene.add(curb);

      const barrier = new THREE.Mesh(new THREE.BoxGeometry(w.w, wallHeight, w.d), barrierMat);
      barrier.position.set(w.x, wallHeight / 2, w.z);
      this.scene.add(barrier);
    }
  }

  // ── Traffic ────────────────────────────────────────────────────────────────

  _buildTraffic() {
    const carGeo = new THREE.BoxGeometry(2.8, 1.25, 1.6);
    const carMat = new THREE.MeshLambertMaterial();
    this._trafficMesh = new THREE.InstancedMesh(carGeo, carMat, this._trafficCount);
    this._trafficMesh.castShadow = true;

    const carColors = [0xe63946, 0x2a9d8f, 0x3a86ff, 0xffbe0b, 0xf8f9fa, 0x343a40, 0xfb5607, 0x8338ec];
    const tileUnits = BLOCK_SIZE + AVENUE_WIDTH;
    const totalLength = tileUnits * GRID_COUNT + AVENUE_WIDTH;

    for (let i = 0; i < this._trafficCount; i++) {
      const isXAxis = Math.random() > 0.5;
      const laneIdx = Math.floor(Math.random() * (GRID_COUNT + 1));
      const laneCenter = AVENUE_WIDTH / 2 + laneIdx * tileUnits;
      const laneOffset = Math.random() > 0.5 ? 3.5 : -3.5;
      const dir = laneOffset > 0 ? 1 : -1;
      const spd = 10 + Math.random() * 14;

      const car = {
        pos: Math.random() * totalLength,
        laneCenter,
        laneOffset,
        isXAxis,
        dir,
        speed: spd * dir,
        totalLength
      };
      this.trafficPool.push(car);

      this._trafficMesh.setColorAt(i, new THREE.Color(carColors[i % carColors.length]));
    }
    this._trafficMesh.instanceColor.needsUpdate = true;
    this.scene.add(this._trafficMesh);
  }

  updateTraffic(dt) {
    for (let i = 0; i < this._trafficCount; i++) {
      const car = this.trafficPool[i];
      car.pos += car.speed * dt;
      if (car.pos > car.totalLength) car.pos -= car.totalLength;
      if (car.pos < 0) car.pos += car.totalLength;

      if (car.isXAxis) {
        this._dummy.position.set(car.pos, 0.65, car.laneCenter + car.laneOffset);
        this._dummy.rotation.set(0, 0, 0);
      } else {
        this._dummy.position.set(car.laneCenter + car.laneOffset, 0.65, car.pos);
        this._dummy.rotation.set(0, Math.PI / 2, 0);
      }
      this._dummy.scale.set(1, 1, 1);
      this._dummy.updateMatrix();
      this._trafficMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._trafficMesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * Returns the highest-scoring perch point in view (12m to maxRange, dot > 0.88)
   * Zero per-frame allocations and zero Rapier raycasts.
   */
  getBestPerchTarget(playerPos, cameraDir, maxRange = 95) {
    const minRangeSq = 144; // 12^2
    const maxRangeSq = maxRange * maxRange;
    const camLen = Math.hypot(cameraDir.x, cameraDir.y, cameraDir.z) || 1;
    const cx = cameraDir.x / camLen;
    const cy = cameraDir.y / camLen;
    const cz = cameraDir.z / camLen;

    let bestPoint = null;
    let bestScore = -Infinity;

    for (let i = 0; i < this.perchPoints.length; i++) {
      const p = this.perchPoints[i];
      const dx = p.x - playerPos.x;
      const dy = p.y - playerPos.y;
      const dz = p.z - playerPos.z;
      const distSq = dx * dx + dy * dy + dz * dz;

      if (distSq < minRangeSq || distSq > maxRangeSq) continue;

      const dist = Math.sqrt(distSq);
      const dot = (dx * cx + dy * cy + dz * cz) / dist;
      if (dot <= 0.88) continue;

      // Prioritize reticle alignment while breaking ties toward nearer front edges
      const score = dot * 100 - dist * 0.08;
      if (score > bestScore) {
        bestScore = score;
        bestPoint = p;
      }
    }

    return bestPoint;
  }

  /**
   * Returns the spawn position (center of the city, standing cleanly on rooftop)
   */
  getSpawnPosition() {
    const spawnBuilding = this.buildings.find(b => b.isSpawn) || this.buildings[0];
    // Player capsule half-height is 1.55m, so +1.6m puts feet cleanly on rooftop
    return { x: spawnBuilding.x, y: spawnBuilding.h + 1.65, z: spawnBuilding.z };
  }
}
