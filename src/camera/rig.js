// ─── src/camera/rig.js ───────────────────────────────────────────────────────
// Spring-damped third-person follow camera, mouse/touch orbit, wall collision,
// speed-based FOV, and speed-line particles

import * as THREE from 'three';
import { NON_BORDER_FILTER_GROUPS } from '../world/city.js';

const _v = new THREE.Vector3();
const _target = new THREE.Vector3();
const _pivot = new THREE.Vector3();
const _rayDir = new THREE.Vector3();

export class CameraRig {
  constructor(camera, rapierWorld, RAPIER, playerCollider) {
    this.camera = camera;
    this.world = rapierWorld;
    this.R = RAPIER;
    this.playerCollider = playerCollider;

    // Orbit angles
    this.yaw = Math.PI;
    this.pitch = 0.25;

    // Spring-damped position
    this._currentPos = new THREE.Vector3();
    this._currentLookAt = new THREE.Vector3();
    this._pendingTouchDx = 0;
    this._pendingTouchDy = 0;

    // Settings
    this.distance = 10.5;
    this.heightOffset = 2.6;
    this.lookSensitivity = 0.0024;
    this.baseFov = 65;
    this.maxFov = 98;
    this.springStiffness = 11;

    // Speed lines
    this.speedLines = null;
    this.speedLinePositions = null;
    this.speedLineAlphas = null;
    this._speedLineCount = 60;
    this._speedLinePool = [];

    // Camera shake
    this._shakeIntensity = 0;
    this._shakeDuration = 0;
    this._shakeTimer = 0;

    this._initSpeedLines();
  }

  _initSpeedLines() {
    const count = this._speedLineCount;
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(count * 6);
    const alphas = new Float32Array(count * 2);

    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('alpha', new THREE.BufferAttribute(alphas, 1));

    const mat = new THREE.ShaderMaterial({
      vertexShader: `
        attribute float alpha;
        varying float vAlpha;
        void main() {
          vAlpha = alpha;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying float vAlpha;
        void main() {
          gl_FragColor = vec4(1.0, 1.0, 1.0, vAlpha * 0.45);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    this.speedLines = new THREE.LineSegments(geo, mat);
    this.speedLines.frustumCulled = false;
    this.speedLinePositions = positions;
    this.speedLineAlphas = alphas;

    for (let i = 0; i < count; i++) {
      this._speedLinePool.push({
        active: false,
        life: 0,
        maxLife: 0,
        startX: 0, startY: 0, startZ: 0,
        dirX: 0, dirY: 0, dirZ: 0,
        length: 0
      });
    }
  }

  getSpeedLines() { return this.speedLines; }

  triggerShake(intensity = 0.7, duration = 0.35) {
    this._shakeIntensity = intensity;
    this._shakeDuration = duration;
    this._shakeTimer = duration;
  }

  // ── Update ────────────────────────────────────────────────────────────────

  update(dt, playerPos, playerVel, controls, playerState = '') {
    // Desktop raw mouse orbit (1:1 immediate response)
    this.yaw -= controls.look.dx * this.lookSensitivity;
    this.pitch += controls.look.dy * this.lookSensitivity;

    // Mobile touch orbit: lightly smoothed across frames to eliminate 60Hz touch-vs-render judder
    if (controls.touchLook) {
      this._pendingTouchDx += controls.touchLook.dx;
      this._pendingTouchDy += controls.touchLook.dy;
      const touchSmooth = 1 - Math.exp(-34 * dt);
      const stepDx = this._pendingTouchDx * touchSmooth;
      const stepDy = this._pendingTouchDy * touchSmooth;
      this._pendingTouchDx -= stepDx;
      this._pendingTouchDy -= stepDy;
      this.yaw -= stepDx * this.lookSensitivity;
      this.pitch += stepDy * this.lookSensitivity;
    }

    // Gentle mobile camera auto-follow along velocity when not manually panning
    if (controls.usingTouch && !controls.isTouchLooking && controls.touchLookCooldown <= 0 &&
        playerState !== 'PERCHING' && playerState !== 'WALL_STICK') {
      const horizSpeed = Math.hypot(playerVel.x, playerVel.z);
      if (horizSpeed > 7) {
        const fwdX = -Math.sin(this.yaw);
        const fwdZ = -Math.cos(this.yaw);
        const forwardDot = (fwdX * playerVel.x + fwdZ * playerVel.z) / horizSpeed;
        // Don't whip camera around if player intentionally moves toward the camera
        if (forwardDot > -0.45) {
          const targetYaw = Math.atan2(-playerVel.x, -playerVel.z);
          let diff = targetYaw - this.yaw;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;

          const baseRate = playerState === 'SWINGING' ? 1.65 : (playerState === 'RUNNING' ? 0.95 : 1.15);
          const speedFactor = Math.min(1, horizSpeed / 24);
          const alignK = 1 - Math.exp(-baseRate * speedFactor * dt);
          this.yaw += diff * alignK;
        }
      }
    }

    this.pitch = Math.max(-0.45, Math.min(1.15, this.pitch));

    const speed = Math.hypot(playerVel.x, playerVel.y, playerVel.z);

    // Pull back slightly at high swing speeds
    const dynDist = this.distance + Math.min(speed * 0.045, 4.5);

    const cosP = Math.cos(this.pitch);
    const idealX = playerPos.x + Math.sin(this.yaw) * cosP * dynDist;
    const idealY = playerPos.y + this.heightOffset + Math.sin(this.pitch) * dynDist;
    const idealZ = playerPos.z + Math.cos(this.yaw) * cosP * dynDist;

    // Subtle camera drop during fast descent / bottom of swing
    const isDescending = playerVel.y < -6;
    const heightDrop = isDescending ? Math.min(Math.abs(playerVel.y) * 0.07, 2.2) : 0;

    _pivot.set(playerPos.x, playerPos.y + 1.4, playerPos.z);
    _target.set(idealX, Math.max(0.8, idealY - heightDrop), idealZ);

    // Prevent camera from clipping inside skyscrapers
    if (this.world && this.R) {
      _rayDir.subVectors(_target, _pivot);
      const maxLen = _rayDir.length();
      if (maxLen > 0.1) {
        _rayDir.divideScalar(maxLen);
        const ray = new this.R.Ray(
          { x: _pivot.x, y: _pivot.y, z: _pivot.z },
          { x: _rayDir.x, y: _rayDir.y, z: _rayDir.z }
        );
        const hit = this.world.castRay(
          ray,
          maxLen,
          true,
          undefined,
          NON_BORDER_FILTER_GROUPS,
          this.playerCollider
        );
        if (hit && hit.timeOfImpact > 0.8 && hit.timeOfImpact < maxLen) {
          _target.copy(_pivot).addScaledVector(_rayDir, hit.timeOfImpact - 0.6);
        }
      }
    }

    const k = 1 - Math.exp(-this.springStiffness * dt);
    this._currentPos.lerp(_target, k);

    // Look ahead slightly along velocity
    _v.set(
      playerPos.x + playerVel.x * 0.12,
      playerPos.y + 1.2,
      playerPos.z + playerVel.z * 0.12
    );
    this._currentLookAt.lerp(_v, Math.min(dt * 16, 1));

    this.camera.position.copy(this._currentPos);
    this.camera.lookAt(this._currentLookAt);

    if (this._shakeTimer > 0) {
      this._shakeTimer = Math.max(0, this._shakeTimer - dt);
      const decay = this._shakeDuration > 0 ? (this._shakeTimer / this._shakeDuration) : 0;
      const amp = this._shakeIntensity * decay;
      this.camera.position.x += (Math.random() * 2 - 1) * amp;
      this.camera.position.y += (Math.random() * 2 - 1) * amp;
      this.camera.position.z += (Math.random() * 2 - 1) * amp;
    }

    // Dynamic FOV (65° -> 98°)
    const fovTarget = this.baseFov + (this.maxFov - this.baseFov) * Math.min(speed / 65, 1);
    const nextFov = this.camera.fov + (fovTarget - this.camera.fov) * k;
    if (Math.abs(nextFov - this.camera.fov) > 0.01) {
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    }

    this._updateSpeedLines(dt, playerVel, speed);
  }

  _updateSpeedLines(dt, playerVel, speed) {
    const threshold = 22;
    const spawnRate = Math.min((speed - threshold) / 45, 1);
    const pool = this._speedLinePool;
    const positions = this.speedLinePositions;
    const alphas = this.speedLineAlphas;

    if (speed > threshold) {
      for (let i = 0; i < pool.length; i++) {
        if (!pool[i].active && Math.random() < spawnRate * dt * 18) {
          const p = pool[i];
          p.active = true;
          p.life = 0;
          p.maxLife = 0.18 + Math.random() * 0.25;
          const camPos = this.camera.position;
          p.startX = camPos.x + (Math.random() - 0.5) * 20;
          p.startY = camPos.y + (Math.random() - 0.5) * 10;
          p.startZ = camPos.z + (Math.random() - 0.5) * 20;
          const invSpeed = 1 / (speed + 0.01);
          p.dirX = -playerVel.x * invSpeed;
          p.dirY = -playerVel.y * invSpeed;
          p.dirZ = -playerVel.z * invSpeed;
          p.length = 2 + speed * 0.08;
          break;
        }
      }
    }

    for (let i = 0; i < pool.length; i++) {
      const p = pool[i];
      const idx = i * 6;
      const aidx = i * 2;
      if (p.active) {
        p.life += dt;
        if (p.life > p.maxLife) {
          p.active = false;
          alphas[aidx] = 0;
          alphas[aidx + 1] = 0;
        } else {
          const t = p.life / p.maxLife;
          const a = Math.sin(t * Math.PI);
          positions[idx]     = p.startX;
          positions[idx + 1] = p.startY;
          positions[idx + 2] = p.startZ;
          positions[idx + 3] = p.startX + p.dirX * p.length;
          positions[idx + 4] = p.startY + p.dirY * p.length;
          positions[idx + 5] = p.startZ + p.dirZ * p.length;
          alphas[aidx] = a;
          alphas[aidx + 1] = a * 0.3;

          p.startX += p.dirX * speed * dt;
          p.startY += p.dirY * speed * dt;
          p.startZ += p.dirZ * speed * dt;
        }
      } else {
        alphas[aidx] = 0;
        alphas[aidx + 1] = 0;
      }
    }

    this.speedLines.geometry.attributes.position.needsUpdate = true;
    this.speedLines.geometry.attributes.alpha.needsUpdate = true;
  }

  snapTo(playerPos) {
    this._pendingTouchDx = 0;
    this._pendingTouchDy = 0;
    this._shakeTimer = 0;
    const cosP = Math.cos(this.pitch);
    this._currentPos.set(
      playerPos.x + Math.sin(this.yaw) * cosP * this.distance,
      playerPos.y + this.heightOffset + Math.sin(this.pitch) * this.distance,
      playerPos.z + Math.cos(this.yaw) * cosP * this.distance
    );
    this._currentLookAt.set(playerPos.x, playerPos.y + 1.2, playerPos.z);
    this.camera.position.copy(this._currentPos);
    this.camera.lookAt(this._currentLookAt);
  }
}
