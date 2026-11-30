// ─── src/player/model.js ─────────────────────────────────────────────────────
// Procedural blocky LEGO-style Spider-Man with hierarchical groups + animation

import * as THREE from 'three';

function box(w, h, d, color) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const mat = new THREE.MeshLambertMaterial({ color });
  return new THREE.Mesh(geo, mat);
}

function makeEye(w, h, d) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0xdddddd, emissiveIntensity: 0.45 });
  return new THREE.Mesh(geo, mat);
}

const RED = 0xd61a1a;
const BLUE = 0x1642b8;
const BLACK = 0x16161a;

const _worldPos = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _parentQuat = new THREE.Quaternion();
const _invQuat = new THREE.Quaternion();

export class SpideyModel {
  constructor() {
    this.group = new THREE.Group();
    // Root body container shifted +0.22 so model center aligns with Rapier capsule (±1.55m)
    this.root = new THREE.Group();
    this.root.position.y = 0.22;
    this.group.add(this.root);

    // ── Torso ─────────────────────────
    this.torso = box(1.05, 1.25, 0.6, RED);
    const torsoSideL = box(0.16, 1.25, 0.6, BLUE);
    torsoSideL.position.x = -0.605;
    this.torso.add(torsoSideL);
    const torsoSideR = box(0.16, 1.25, 0.6, BLUE);
    torsoSideR.position.x = 0.605;
    this.torso.add(torsoSideR);

    // Chest & back spider emblems
    const emblemFront = box(0.28, 0.32, 0.05, BLACK);
    emblemFront.position.set(0, 0.14, 0.31);
    this.torso.add(emblemFront);
    const emblemBack = box(0.32, 0.34, 0.05, RED);
    emblemBack.position.set(0, 0.14, -0.31);
    this.torso.add(emblemBack);
    this.root.add(this.torso);

    // ── Head ──────────────────────────
    this.head = box(0.88, 0.84, 0.84, RED);
    this.head.position.y = 1.08;

    const eyeOutL = box(0.34, 0.24, 0.06, BLACK);
    eyeOutL.position.set(-0.2, 0.07, 0.41);
    eyeOutL.rotation.z = 0.18;
    this.head.add(eyeOutL);

    const eyeOutR = box(0.34, 0.24, 0.06, BLACK);
    eyeOutR.position.set(0.2, 0.07, 0.41);
    eyeOutR.rotation.z = -0.18;
    this.head.add(eyeOutR);

    const eyeL = makeEye(0.26, 0.17, 0.07);
    eyeL.position.set(-0.2, 0.07, 0.43);
    eyeL.rotation.z = 0.18;
    this.head.add(eyeL);

    const eyeR = makeEye(0.26, 0.17, 0.07);
    eyeR.position.set(0.2, 0.07, 0.43);
    eyeR.rotation.z = -0.18;
    this.head.add(eyeR);

    this.root.add(this.head);

    // ── Arms ──────────────────────────
    this.shoulderL = new THREE.Group();
    this.shoulderL.position.set(-0.76, 0.48, 0);
    this.armL = box(0.34, 0.96, 0.34, BLUE);
    this.armL.position.y = -0.48;
    this.handL = box(0.3, 0.24, 0.3, RED);
    this.handL.position.y = -0.56;
    this.armL.add(this.handL);
    this.shoulderL.add(this.armL);
    this.root.add(this.shoulderL);

    this.shoulderR = new THREE.Group();
    this.shoulderR.position.set(0.76, 0.48, 0);
    this.armR = box(0.34, 0.96, 0.34, BLUE);
    this.armR.position.y = -0.48;
    this.handR = box(0.3, 0.24, 0.3, RED);
    this.handR.position.y = -0.56;
    this.armR.add(this.handR);
    this.shoulderR.add(this.armR);
    this.root.add(this.shoulderR);

    // ── Legs ──────────────────────────
    this.hipL = new THREE.Group();
    this.hipL.position.set(-0.3, -0.62, 0);
    this.legL = box(0.4, 1.06, 0.4, BLUE);
    this.legL.position.y = -0.53;
    const bootL = box(0.42, 0.34, 0.5, RED);
    bootL.position.set(0, -0.64, 0.05);
    this.legL.add(bootL);
    this.hipL.add(this.legL);
    this.root.add(this.hipL);

    this.hipR = new THREE.Group();
    this.hipR.position.set(0.3, -0.62, 0);
    this.legR = box(0.4, 1.06, 0.4, BLUE);
    this.legR.position.y = -0.53;
    const bootR = box(0.42, 0.34, 0.5, RED);
    bootR.position.set(0, -0.64, 0.05);
    this.legR.add(bootR);
    this.hipR.add(this.legR);
    this.root.add(this.hipR);

    this.group.scale.setScalar(0.9);
    this.group.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = false;
      }
    });

    this._runPhase = 0;
    this._flipAngle = 0;
    this._flipActive = false;
  }

  triggerFlip() {
    this._flipActive = true;
    this._flipAngle = 0;
  }

  getRightHandWorldPos(out) {
    this.handR.getWorldPosition(out);
    return out;
  }

  getLeftHandWorldPos(out) {
    this.handL.getWorldPosition(out);
    return out;
  }

  // ── Animate per frame ─────────────────────────────────────────────────────

  animate(dt, state, velocity, anchorPos) {
    const horizSpeed = Math.hypot(velocity.x, velocity.z);

    if (this._flipActive) {
      this._flipAngle += dt * 11;
      if (this._flipAngle >= Math.PI * 2) {
        this._flipActive = false;
        this._flipAngle = 0;
      }
    }

    // Reset root offsets smoothly unless overridden by specific crouch/wall poses
    const k = Math.min(dt * 10, 1);
    if (state !== 'PERCHING' && state !== 'SLAM_RECOVERY' && state !== 'RUNNING') {
      this.root.position.y += (0.22 - this.root.position.y) * k;
    }
    if (state !== 'WALL_STICK') {
      this.root.position.z += (0 - this.root.position.z) * k;
    }
    if (state !== 'WALL_STICK' && state !== 'PERCHING') {
      this.hipL.rotation.z += (0 - this.hipL.rotation.z) * k;
      this.hipR.rotation.z += (0 - this.hipR.rotation.z) * k;
    }

    switch (state) {
      case 'SWINGING':
        this._animateSwinging(dt, velocity, anchorPos, horizSpeed);
        break;
      case 'ZIPPING':
      case 'ZIP_TO_PERCH':
        this._animateZipping(dt);
        break;
      case 'PERCHING':
        this._animatePerching(dt);
        break;
      case 'WALL-RUN':
        this._animateRunning(dt, Math.max(horizSpeed, Math.abs(velocity.y)), 1.35);
        this.root.rotation.x += (-0.25 - this.root.rotation.x) * k;
        break;
      case 'WALL_STICK':
        this._animateWallStick(dt);
        break;
      case 'SLAM_RECOVERY':
        this._animateSlamRecovery(dt);
        break;
      case 'DIVING':
        this._animateDiving(dt);
        break;
      case 'RUNNING':
        this._animateRunning(dt, horizSpeed, 1.0);
        this.root.rotation.x += (0.12 - this.root.rotation.x) * k;
        break;
      case 'AIRBORNE':
        this._animateAirborne(dt, velocity);
        break;
      default:
        this._animateIdle(dt);
        this.root.rotation.x += (0 - this.root.rotation.x) * k;
        break;
    }

    if (this._flipActive) {
      this.root.rotation.x = this._flipAngle;
    }
  }

  _animateSwinging(dt, velocity, anchorPos, horizSpeed) {
    const k = Math.min(dt * 10, 1);
    const pitchAngle = Math.atan2(-velocity.y, Math.max(horizSpeed, 4));
    this.root.rotation.x += (pitchAngle * 0.55 - this.root.rotation.x) * k;
    this.head.rotation.x = -this.root.rotation.x * 0.35;

    // Point right arm directly toward anchor in local space (+Z is model forward)
    if (anchorPos) {
      this.shoulderR.getWorldPosition(_worldPos);
      _dir.subVectors(anchorPos, _worldPos).normalize();
      this.root.getWorldQuaternion(_parentQuat);
      _invQuat.copy(_parentQuat).invert();
      _dir.applyQuaternion(_invQuat);

      // Arm hangs along -Y at rx=0; rotating rx maps (0,-1,0) -> (0, -cos(rx), -sin(rx))
      const armRx = Math.atan2(-_dir.z, -_dir.y);
      this.shoulderR.rotation.x += (armRx - this.shoulderR.rotation.x) * Math.min(dt * 14, 1);
      this.shoulderR.rotation.z += (Math.atan2(_dir.x, Math.hypot(_dir.y, _dir.z)) * 0.6 - this.shoulderR.rotation.z) * k;
    } else {
      this.shoulderR.rotation.x += ((-Math.PI * 0.85) - this.shoulderR.rotation.x) * k;
    }

    this.shoulderL.rotation.x += (0.55 - this.shoulderL.rotation.x) * k;
    this.shoulderL.rotation.z += (0.25 - this.shoulderL.rotation.z) * k;

    // Tuck legs in classic Spidey swing pose
    this.hipL.rotation.x += (-0.75 - this.hipL.rotation.x) * k;
    this.hipR.rotation.x += (-0.45 - this.hipR.rotation.x) * k;
  }

  _animateZipping(dt) {
    const k = Math.min(dt * 14, 1);
    this.root.rotation.x += (0.6 - this.root.rotation.x) * k;
    this.head.rotation.x = -0.35;
    // Both arms reaching straight forward (-PI/2 points -Y arm toward +Z forward)
    this.shoulderL.rotation.x += (-Math.PI * 0.5 - this.shoulderL.rotation.x) * k;
    this.shoulderR.rotation.x += (-Math.PI * 0.5 - this.shoulderR.rotation.x) * k;
    this.shoulderL.rotation.z += (0 - this.shoulderL.rotation.z) * k;
    this.shoulderR.rotation.z += (0 - this.shoulderR.rotation.z) * k;
    this.hipL.rotation.x += (0.4 - this.hipL.rotation.x) * k;
    this.hipR.rotation.x += (0.6 - this.hipR.rotation.x) * k;
  }

  _animateDiving(dt) {
    const k = Math.min(dt * 8, 1);
    this.root.rotation.x += (1.15 - this.root.rotation.x) * k;
    this.head.rotation.x = -0.5;
    // Arms swept back
    this.shoulderL.rotation.x += (0.8 - this.shoulderL.rotation.x) * k;
    this.shoulderR.rotation.x += (0.8 - this.shoulderR.rotation.x) * k;
    this.shoulderL.rotation.z += (-0.35 - this.shoulderL.rotation.z) * k;
    this.shoulderR.rotation.z += (0.35 - this.shoulderR.rotation.z) * k;
    this.hipL.rotation.x += (0.2 - this.hipL.rotation.x) * k;
    this.hipR.rotation.x += (0.2 - this.hipR.rotation.x) * k;
  }

  _animateAirborne(dt, velocity) {
    const k = Math.min(dt * 6, 1);
    const pitchAngle = Math.atan2(-velocity.y, 12) * 0.25;
    this.root.rotation.x += (pitchAngle - this.root.rotation.x) * k;
    this.head.rotation.x = -this.root.rotation.x * 0.3;
    this.shoulderL.rotation.x += (-0.4 - this.shoulderL.rotation.x) * k;
    this.shoulderR.rotation.x += (0.35 - this.shoulderR.rotation.x) * k;
    this.shoulderL.rotation.z += (-0.25 - this.shoulderL.rotation.z) * k;
    this.shoulderR.rotation.z += (0.25 - this.shoulderR.rotation.z) * k;
    this.hipL.rotation.x += (-0.35 - this.hipL.rotation.x) * k;
    this.hipR.rotation.x += (0.25 - this.hipR.rotation.x) * k;
  }

  _animateRunning(dt, speed, scale) {
    this._runPhase += dt * Math.max(speed, 4) * 0.65 * scale;
    const s = Math.sin(this._runPhase);
    const c = Math.cos(this._runPhase);
    const amp = Math.min(speed * 0.055, 0.95) * scale;

    this.shoulderL.rotation.x = s * amp;
    this.shoulderR.rotation.x = -s * amp;
    this.shoulderL.rotation.z = 0;
    this.shoulderR.rotation.z = 0;
    this.hipL.rotation.x = -s * amp * 0.95;
    this.hipR.rotation.x = s * amp * 0.95;

    this.root.position.y = 0.22 + Math.abs(c) * 0.07;
    this.head.rotation.x = 0;
  }

  _animateIdle(dt) {
    const k = Math.min(dt * 10, 1);
    this.root.position.y = 0.22;
    this.head.rotation.x = 0;
    this.shoulderL.rotation.x += (0 - this.shoulderL.rotation.x) * k;
    this.shoulderR.rotation.x += (0 - this.shoulderR.rotation.x) * k;
    this.shoulderL.rotation.z += (0 - this.shoulderL.rotation.z) * k;
    this.shoulderR.rotation.z += (0 - this.shoulderR.rotation.z) * k;
    this.hipL.rotation.x += (0 - this.hipL.rotation.x) * k;
    this.hipR.rotation.x += (0 - this.hipR.rotation.x) * k;
  }

  _animatePerching(dt) {
    const k = Math.min(dt * 16, 1);
    // Classic Spider-Man low crouch: deeply bent knees, torso pitched forward,
    // right hand braced down on the ledge, head looking along camera forward
    this.root.position.y += (-0.18 - this.root.position.y) * k;
    this.root.rotation.x += (0.58 - this.root.rotation.x) * k;
    this.head.rotation.x += (-0.48 - this.head.rotation.x) * k;

    this.shoulderR.rotation.x += (-0.75 - this.shoulderR.rotation.x) * k;
    this.shoulderR.rotation.z += (0.18 - this.shoulderR.rotation.z) * k;
    this.shoulderL.rotation.x += (0.55 - this.shoulderL.rotation.x) * k;
    this.shoulderL.rotation.z += (-0.52 - this.shoulderL.rotation.z) * k;

    this.hipL.rotation.x += (-1.15 - this.hipL.rotation.x) * k;
    this.hipR.rotation.x += (-0.85 - this.hipR.rotation.x) * k;
    this.hipL.rotation.z += (-0.28 - this.hipL.rotation.z) * k;
    this.hipR.rotation.z += (0.28 - this.hipR.rotation.z) * k;
  }

  _animateWallStick(dt) {
    const k = Math.min(dt * 14, 1);
    // Flat against wallNormal with hands and feet planted wide in a spider-cling crouch
    this.root.position.z += (0.16 - this.root.position.z) * k;
    this.root.rotation.x += (-0.06 - this.root.rotation.x) * k;
    this.head.rotation.x += (-0.35 - this.head.rotation.x) * k;

    this.shoulderL.rotation.x += (-2.05 - this.shoulderL.rotation.x) * k;
    this.shoulderR.rotation.x += (-2.05 - this.shoulderR.rotation.x) * k;
    this.shoulderL.rotation.z += (-0.58 - this.shoulderL.rotation.z) * k;
    this.shoulderR.rotation.z += (0.58 - this.shoulderR.rotation.z) * k;

    this.hipL.rotation.x += (-1.05 - this.hipL.rotation.x) * k;
    this.hipR.rotation.x += (-1.05 - this.hipR.rotation.x) * k;
    this.hipL.rotation.z += (-0.48 - this.hipL.rotation.z) * k;
    this.hipR.rotation.z += (0.48 - this.hipR.rotation.z) * k;
  }

  _animateSlamRecovery(dt) {
    const k = Math.min(dt * 18, 1);
    // Superhero-landing crouch
    this.root.position.y += (-0.2 - this.root.position.y) * k;
    this.root.rotation.x += (0.48 - this.root.rotation.x) * k;
    this.head.rotation.x += (-0.35 - this.head.rotation.x) * k;

    this.shoulderR.rotation.x += (-0.5 - this.shoulderR.rotation.x) * k;
    this.shoulderR.rotation.z += (0.15 - this.shoulderR.rotation.z) * k;
    this.shoulderL.rotation.x += (0.8 - this.shoulderL.rotation.x) * k;
    this.shoulderL.rotation.z += (-0.45 - this.shoulderL.rotation.z) * k;

    this.hipL.rotation.x += (-1.0 - this.hipL.rotation.x) * k;
    this.hipR.rotation.x += (0.6 - this.hipR.rotation.x) * k;
  }
}
