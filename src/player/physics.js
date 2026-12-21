// ─── src/player/physics.js ───────────────────────────────────────────────────
// Rapier KinematicCharacterController, pendulum web-swinging constraint,
// cone-raycast anchor finder, release boost, dive, web-zip, and wall-run

import * as THREE from 'three';
import { BORDER_COLLISION_GROUPS, NON_BORDER_FILTER_GROUPS } from '../world/city.js';

const _v3 = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _nextPos = new THREE.Vector3();

// Precomputed cone-ray offsets for swing anchor detection (5 elevations × 9 azimuths)
const SWING_ELEVATIONS = [0.18, 0.32, 0.48, 0.68, 0.92];
const SWING_AZIMUTHS = [-0.85, -0.58, -0.35, -0.18, 0, 0.18, 0.35, 0.58, 0.85];
const SWING_RAY_OFFSETS = [];
for (const elev of SWING_ELEVATIONS) {
  const invLen = 1 / Math.hypot(1, elev);
  for (const az of SWING_AZIMUTHS) {
    SWING_RAY_OFFSETS.push({
      cosAz: Math.cos(az),
      sinAz: Math.sin(az),
      xzScale: invLen,
      yDir: elev * invLen,
    });
  }
}

export const STATE = {
  IDLE: 'IDLE',
  RUNNING: 'RUNNING',
  AIRBORNE: 'AIRBORNE',
  SWINGING: 'SWINGING',
  DIVING: 'DIVING',
  WALL_RUN: 'WALL-RUN',
  WALL_STICK: 'WALL_STICK',
  ZIPPING: 'ZIPPING',
  ZIP_TO_PERCH: 'ZIP_TO_PERCH',
  PERCHING: 'PERCHING',
  SLAM_RECOVERY: 'SLAM_RECOVERY',
};

const PLAYER_HALF_HEIGHT = 1.05;
const PLAYER_RADIUS = 0.5;
const CAPSULE_HALF_EXTENT = PLAYER_HALF_HEIGHT + PLAYER_RADIUS; // 1.55m center-to-feet

export class PlayerPhysics {
  constructor(rapierWorld, RAPIER, buildings, spawnPos, bounds = null) {
    this.world = rapierWorld;
    this.R = RAPIER;
    this.buildings = buildings;
    this.bounds = bounds;
    this.spawnPos = new THREE.Vector3(spawnPos.x, spawnPos.y, spawnPos.z);

    // Player state
    this.state = STATE.IDLE;
    this.position = new THREE.Vector3(spawnPos.x, spawnPos.y, spawnPos.z);
    this.velocity = new THREE.Vector3(0, 0, 0);

    // Rapier kinematic rigid body + capsule collider + character controller
    this.body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spawnPos.x, spawnPos.y, spawnPos.z)
    );
    this.collider = this.world.createCollider(
      RAPIER.ColliderDesc.capsule(PLAYER_HALF_HEIGHT, PLAYER_RADIUS),
      this.body
    );

    this.controller = this.world.createCharacterController(0.05);
    this.controller.setUp({ x: 0, y: 1, z: 0 });
    this.controller.setSlideEnabled(true);
    this.controller.setMaxSlopeClimbAngle((45 * Math.PI) / 180);
    this.controller.setMinSlopeSlideAngle((30 * Math.PI) / 180);
    this.controller.enableAutostep(0.45, 0.3, false);

    // Physics config
    this.gravity = -30;
    this.moveSpeed = 18;
    this.jumpImpulse = 19;
    this.maxSpeed = 95;
    this.diveGravityMult = 2.4;

    // Swing state
    this.swingAnchor = null;
    this.swingLength = 0;
    this._flipTriggered = false;
    this._swingJustStarted = false;

    // Web-zip & Point-Launch (Perch)
    this.zipCooldown = 0;
    this.zipTarget = null;
    this.zipTimer = 0;
    this._perchTargetVec = new THREE.Vector3();
    this._perchLandingPos = new THREE.Vector3();
    this.perchTimer = 0;
    this.perchLaunchWindow = 0;

    // Wall-run & Wall-stick
    this.wallNormal = null;
    this.wallRunTimer = 0;
    this.wallRunMaxTime = 1.8;
    this._wallDetachTimer = 0;

    // Dive Ground-Slam
    this._slamTimer = 0;
    this._groundSlamPos = new THREE.Vector3();
    this._groundSlamEvent = null;
    this.onGroundSlam = null;

    // Grounded & jump lock
    this._grounded = false;
    this._jumpTimer = 0;

    // Dual web line visuals (main swing/zip + secondary zip line)
    this.webLine = this._makeWebLine();
    this.webLine2 = this._makeWebLine();
  }

  _makeWebLine() {
    const geo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(), new THREE.Vector3()
    ]);
    const mat = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
    });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    line.visible = false;
    return line;
  }

  getWebLines() {
    return [this.webLine, this.webLine2];
  }

  respawn() {
    this.position.copy(this.spawnPos);
    this.velocity.set(0, 0, 0);
    this.swingAnchor = null;
    this.zipTarget = null;
    this.wallNormal = null;
    this.perchTimer = 0;
    this.perchLaunchWindow = 0;
    this._wallDetachTimer = 0;
    this._slamTimer = 0;
    this._groundSlamEvent = null;
    this.state = STATE.IDLE;
    this._grounded = false;
    this._jumpTimer = 0;
    this.body.setTranslation(this.position, true);
    this.world.propagateModifiedBodyPositionsToColliders();
    this.webLine.visible = false;
    this.webLine2.visible = false;
  }

  // ── Anchor search: forward-upward cone raycast ────────────────────────────

  _findSwingAnchor(cameraYaw, moveDir, cameraPitch = 0.25) {
    const R = this.R;
    const pos = this.position;

    // Aim direction driven primarily by camera yaw, gently nudged by WASD steering
    let fwdX = -Math.sin(cameraYaw);
    let fwdZ = -Math.cos(cameraYaw);
    if (moveDir && (moveDir.x !== 0 || moveDir.z !== 0)) {
      fwdX = fwdX * 0.85 + moveDir.x * 0.15;
      fwdZ = fwdZ * 0.85 + moveDir.z * 0.15;
      const fl = Math.hypot(fwdX, fwdZ) || 1;
      fwdX /= fl;
      fwdZ /= fl;
    }

    const speed = Math.hypot(this.velocity.x, this.velocity.z);
    // Negative cameraPitch means player actively tilted camera upward toward taller buildings
    const lookUpBoost = cameraPitch < -0.05
      ? Math.min(1, (-cameraPitch - 0.05) / 0.4)
      : 0;
    const idealDist = THREE.MathUtils.clamp(25 + speed * 0.3, 25, 42) + lookUpBoost * 10;
    const targetElevRatio = 0.48 + lookUpBoost * 0.25;

    let bestHit = null;
    let bestScore = -Infinity;

    for (let i = 0; i < SWING_RAY_OFFSETS.length; i++) {
      const r = SWING_RAY_OFFSETS[i];
      const dirX = fwdX * r.cosAz + fwdZ * r.sinAz;
      const dirZ = -fwdX * r.sinAz + fwdZ * r.cosAz;

      const origin = new R.Ray(
        { x: pos.x, y: pos.y + 1.0, z: pos.z },
        { x: dirX * r.xzScale, y: r.yDir, z: dirZ * r.xzScale }
      );
      const hit = this.world.castRay(
        origin,
        110,
        true,
        undefined,
        NON_BORDER_FILTER_GROUPS,
        this.collider
      );
      if (!hit || hit.timeOfImpact <= 7) continue;

      const dist = hit.timeOfImpact;
      const hitPoint = origin.pointAt(dist);
      const dx = hitPoint.x - pos.x;
      const dy = hitPoint.y - pos.y;
      const dz = hitPoint.z - pos.z;
      const fwdDot = dx * fwdX + dz * fwdZ;
      const horizDist = Math.hypot(dx, dz);

      if (dy <= 4 || fwdDot <= 2 || horizDist <= 2) continue;

      // 1. Strong angular alignment so aimed buildings beat off-axis skyscrapers
      const align = THREE.MathUtils.clamp(fwdDot / horizDist, 0, 1);
      const alignScore = align * align * align * 65;

      // 2. Nearby swing range preference: prevents grabbing distant tall towers behind foreground buildings
      let distScore;
      if (dist < 16) {
        distScore = -(16 - dist) * 1.4;
      } else if (dist <= 45) {
        distScore = -Math.abs(dist - idealDist) * 0.35;
      } else {
        distScore = -Math.abs(45 - idealDist) * 0.35 - (dist - 45) * 1.2;
      }

      // 3. Capped height & elevation score: high enough to swing cleanly without rewarding extreme skyscraper height
      const elevRatio = dy / dist;
      const heightScore = Math.min(dy, 18) * 0.55 - Math.abs(elevRatio - targetElevRatio) * 12;

      // 4. Penalize shallow low-altitude anchors whose pendulum arc would scrape the ground
      const clearancePenalty = Math.max(0, 3.0 - (hitPoint.y - dist)) * 1.0;

      const score = alignScore + distScore + heightScore - clearancePenalty;
      if (score > bestScore) {
        bestScore = score;
        bestHit = new THREE.Vector3(hitPoint.x, hitPoint.y, hitPoint.z);
      }
    }

    return bestHit;
  }

  // ── Main update ───────────────────────────────────────────────────────────

  update(dt, controls, cameraYaw, bestPerchTarget = null, cameraPitch = 0.25) {
    dt = Math.min(dt, 1 / 30);
    if (dt <= 0) return;

    this._swingJustStarted = false;
    if (this.zipCooldown > 0) this.zipCooldown -= dt;
    if (this._jumpTimer > 0) this._jumpTimer -= dt;
    if (this._wallDetachTimer > 0) this._wallDetachTimer -= dt;

    // Camera-relative world movement direction
    const fwdX = -Math.sin(cameraYaw);
    const fwdZ = -Math.cos(cameraYaw);
    const rightX = Math.cos(cameraYaw);
    const rightZ = -Math.sin(cameraYaw);

    const worldMoveX = controls.move.x * rightX + controls.move.z * fwdX;
    const worldMoveZ = controls.move.x * rightZ + controls.move.z * fwdZ;
    const moveLen = Math.hypot(worldMoveX, worldMoveZ);
    const moveDir = moveLen > 0.01
      ? { x: worldMoveX / moveLen, z: worldMoveZ / moveLen, len: Math.min(moveLen, 1) }
      : { x: 0, z: 0, len: 0 };

    // ── Input transitions ────────────────────────────────────────

    let skipDiveThisFrame = false;

    // Web-Zip / Zip-to-Perch (Shift / Mobile ZIP)
    if (controls.zipJustPressed && this.zipCooldown <= 0 &&
        this.state !== STATE.ZIPPING && this.state !== STATE.ZIP_TO_PERCH) {
      if (bestPerchTarget) {
        this._startZipToPerch(bestPerchTarget);
      } else {
        this._startZip(cameraYaw);
      }
    }

    // Perching: Point-Launch or clean drop
    if (this.state === STATE.PERCHING) {
      this.perchTimer += dt;
      if (this.perchLaunchWindow > 0) {
        this.perchLaunchWindow = Math.max(0, this.perchLaunchWindow - dt);
      }
      if (controls.swingJustPressed) {
        const inSweetSpot = this.perchLaunchWindow > 0;
        const fwdSpeed = inSweetSpot ? 48 : 36;
        const upSpeed = inSweetSpot ? 26 : 20;
        this.velocity.set(fwdX * fwdSpeed, upSpeed, fwdZ * fwdSpeed);
        this._grounded = false;
        this._jumpTimer = 0.25;
        this.perchLaunchWindow = 0;
        this.state = STATE.AIRBORNE;
        this._flipTriggered = true;
      } else if ((this.perchTimer > 0.15 && moveDir.len > 0.15) || controls.dive) {
        this.perchLaunchWindow = 0;
        if (controls.dive) {
          this.velocity.set(fwdX * 6, -4, fwdZ * 6);
          skipDiveThisFrame = true;
        } else {
          this.velocity.set(moveDir.x * this.moveSpeed * 0.75, -2.0, moveDir.z * this.moveSpeed * 0.75);
        }
        this.state = this._grounded ? STATE.RUNNING : STATE.AIRBORNE;
      }
    }

    // Dive Ground-Slam Recovery: 0.28s crouch, immediately jump-cancelable
    if (this.state === STATE.SLAM_RECOVERY) {
      this._slamTimer -= dt;
      if (controls.swingJustPressed) {
        this.velocity.y = this.jumpImpulse * 1.45;
        if (moveDir.len > 0.05) {
          this.velocity.x = moveDir.x * 26;
          this.velocity.z = moveDir.z * 26;
        } else {
          this.velocity.x = fwdX * 14;
          this.velocity.z = fwdZ * 14;
        }
        this._grounded = false;
        this._jumpTimer = 0.12;
        this.state = STATE.AIRBORNE;
        this._flipTriggered = true;
        skipDiveThisFrame = true;
      } else if (this._slamTimer <= 0) {
        this.state = moveDir.len > 0.08 ? STATE.RUNNING : STATE.IDLE;
      }
    }

    // Wall-Stick Idle exits
    if (this.state === STATE.WALL_STICK) {
      if (controls.swingJustPressed && this.wallNormal) {
        this.velocity.x = this.wallNormal.x * 18 + moveDir.x * 10;
        this.velocity.z = this.wallNormal.z * 18 + moveDir.z * 10;
        this.velocity.y = 19;
        this.wallNormal = null;
        this._jumpTimer = 0.18;
        this._wallDetachTimer = 0.2;
        this.state = STATE.AIRBORNE;
      } else if (controls.dive && this.wallNormal) {
        this.velocity.set(this.wallNormal.x * 4, -2, this.wallNormal.z * 4);
        this.wallNormal = null;
        this._wallDetachTimer = 0.25;
        this.state = STATE.AIRBORNE;
        skipDiveThisFrame = true;
      } else if (moveDir.len >= 0.1) {
        this.wallRunTimer = 0;
        this.state = STATE.WALL_RUN;
      }
    }

    // Ground Jump (tap or press swing while grounded)
    if (this._grounded && controls.swingJustPressed &&
        this.state !== STATE.ZIPPING && this.state !== STATE.ZIP_TO_PERCH &&
        this.state !== STATE.PERCHING && this.state !== STATE.WALL_STICK &&
        this.state !== STATE.SLAM_RECOVERY) {
      this.velocity.y = this.jumpImpulse;
      this._grounded = false;
      this._jumpTimer = 0.2;
      this.state = STATE.AIRBORNE;
    }

    // Wall-kick if pressing swing during wall-run
    if (this.state === STATE.WALL_RUN && controls.swingJustPressed && this.wallNormal) {
      this.velocity.x = this.wallNormal.x * 16 + moveDir.x * 10;
      this.velocity.z = this.wallNormal.z * 16 + moveDir.z * 10;
      this.velocity.y = 17;
      this.wallNormal = null;
      this._jumpTimer = 0.16;
      this.state = STATE.AIRBORNE;
    }

    // Start swinging when airborne & holding swing
    if (controls.swing && !this._grounded && this._jumpTimer <= 0 &&
        this.state !== STATE.SWINGING && this.state !== STATE.ZIPPING &&
        this.state !== STATE.ZIP_TO_PERCH && this.state !== STATE.PERCHING &&
        this.state !== STATE.WALL_RUN && this.state !== STATE.WALL_STICK &&
        this.state !== STATE.SLAM_RECOVERY) {
      const anchor = this._findSwingAnchor(cameraYaw, moveDir, cameraPitch);
      if (anchor) {
        this.swingAnchor = anchor;
        this.swingLength = Math.max(8, this.position.distanceTo(anchor));
        // Add subtle initial momentum if almost stationary
        if (Math.hypot(this.velocity.x, this.velocity.z) < 8) {
          this.velocity.x += fwdX * 10;
          this.velocity.z += fwdZ * 10;
        }
        this.state = STATE.SWINGING;
        this._swingJustStarted = true;
      }
    } else if (!controls.swing && this.state === STATE.SWINGING) {
      this._releaseSwing();
    }

    // Dive toggle in air
    if (!skipDiveThisFrame && controls.dive && !this._grounded &&
        this.state !== STATE.SWINGING && this.state !== STATE.ZIPPING &&
        this.state !== STATE.ZIP_TO_PERCH && this.state !== STATE.PERCHING &&
        this.state !== STATE.WALL_RUN && this.state !== STATE.WALL_STICK &&
        this.state !== STATE.SLAM_RECOVERY) {
      this.state = STATE.DIVING;
    } else if (this.state === STATE.DIVING && !controls.dive) {
      this.state = STATE.AIRBORNE;
    }

    // ── Velocity & Desired Translation ───────────────────────────

    let desired = null;

    switch (this.state) {
      case STATE.SWINGING:
        desired = this._stepSwinging(dt, moveDir, controls.dive);
        break;
      case STATE.ZIPPING:
        this._stepZipping(dt);
        break;
      case STATE.ZIP_TO_PERCH:
        desired = this._stepZipToPerch(dt);
        break;
      case STATE.PERCHING:
      case STATE.WALL_STICK:
        this.velocity.set(0, 0, 0);
        desired = { x: 0, y: 0, z: 0 };
        break;
      case STATE.SLAM_RECOVERY:
        this.velocity.set(0, -2.0, 0);
        desired = { x: 0, y: -2.0 * dt, z: 0 };
        break;
      case STATE.WALL_RUN:
        this._stepWallRun(dt, moveDir);
        break;
      default:
        this._stepFreefall(dt, moveDir, controls.dive);
        break;
    }

    // Clamp max speed
    const spd = this.velocity.length();
    if (spd > this.maxSpeed) {
      this.velocity.multiplyScalar(this.maxSpeed / spd);
    }

    if (!desired) {
      desired = {
        x: this.velocity.x * dt,
        y: this.velocity.y * dt,
        z: this.velocity.z * dt
      };
    }

    // Track pre-impact diving state & vertical velocity for Ground-Slam detection
    const wasDiving = (this.state === STATE.DIVING);
    const preImpactVy = this.velocity.y;

    // ── Rapier Character Controller Collision Resolution ──────────

    const allowSnap = this._grounded && this._jumpTimer <= 0 &&
      this.state !== STATE.SWINGING && this.state !== STATE.WALL_RUN &&
      this.state !== STATE.WALL_STICK && this.state !== STATE.ZIPPING &&
      this.state !== STATE.ZIP_TO_PERCH && this.state !== STATE.PERCHING;
    if (allowSnap) {
      this.controller.enableSnapToGround(0.35);
    } else {
      this.controller.disableSnapToGround();
    }

    this.controller.computeColliderMovement(this.collider, desired);
    const moved = this.controller.computedMovement();

    this.position.x += moved.x;
    this.position.y += moved.y;
    this.position.z += moved.z;

    // Hard safety net against border fall-off
    if (this.bounds) {
      if (this.position.x < this.bounds.min) { this.position.x = this.bounds.min; this.velocity.x = Math.max(0, this.velocity.x); }
      if (this.position.x > this.bounds.max) { this.position.x = this.bounds.max; this.velocity.x = Math.min(0, this.velocity.x); }
      if (this.position.z < this.bounds.min) { this.position.z = this.bounds.min; this.velocity.z = Math.max(0, this.velocity.z); }
      if (this.position.z > this.bounds.max) { this.position.z = this.bounds.max; this.velocity.z = Math.min(0, this.velocity.z); }
    }
    if (this.position.y < -5) {
      this.respawn();
      return;
    }

    // Keep kinematic body & collider synced
    this.body.setTranslation(this.position, true);
    this.world.timestep = dt;
    this.world.step();

    // ── Handle Collisions (walls, floor, ceiling, wall-run) ──────

    let hitWallNormal = null;
    const numCols = this.controller.numComputedCollisions();

    for (let i = 0; i < numCols; i++) {
      const col = this.controller.computedCollision(i);
      if (!col) continue;
      const n = col.normal1;

      if (n.y > 0.65) {
        // Landed on floor/rooftop
        if (this.velocity.y < 0) this.velocity.y = 0;
      } else if (n.y < -0.65) {
        // Hit ceiling/underside
        if (this.velocity.y > 0) this.velocity.y = 0;
      } else if (Math.abs(n.y) < 0.45) {
        // Vertical wall
        const vn = this.velocity.x * n.x + this.velocity.z * n.z;
        if (vn < 0) {
          this.velocity.x -= vn * n.x;
          this.velocity.z -= vn * n.z;
        }
        const isBorderWall = col.collider && col.collider.collisionGroups() === BORDER_COLLISION_GROUPS;
        if (!isBorderWall) {
          hitWallNormal = { x: n.x, y: 0, z: n.z };
        }
      }
    }

    // Update grounded state
    this._grounded = (this._jumpTimer <= 0) && this.controller.computedGrounded();

    // Dive Ground-Slam impact detection
    if (wasDiving && this._grounded && preImpactVy <= -32) {
      const intensity = THREE.MathUtils.clamp(0.5 + ((Math.abs(preImpactVy) - 32) / 40) * 0.5, 0.5, 1.0);
      this._groundSlamPos.set(this.position.x, this.position.y - CAPSULE_HALF_EXTENT, this.position.z);
      const eventData = { position: this._groundSlamPos, intensity };
      this._groundSlamEvent = eventData;
      if (this.onGroundSlam) this.onGroundSlam(eventData);
      this.velocity.set(0, 0, 0);
      this.state = STATE.SLAM_RECOVERY;
      this._slamTimer = 0.28;
    }

    // Wall-run / Wall-stick state transitions
    if (this.state === STATE.WALL_RUN) {
      if (this._grounded) {
        this.wallNormal = null;
        this.state = moveDir.len > 0.1 ? STATE.RUNNING : STATE.IDLE;
      } else if (moveDir.len < 0.1) {
        // Transition into Wall-Stick Idle instead of falling off the building
        this.velocity.set(0, 0, 0);
        this.state = STATE.WALL_STICK;
      } else {
        // Probe wall with a short ray so KCC skin-offset never falsely detaches us mid-wall
        const probedNormal = hitWallNormal || this._probeWall(this.wallNormal);
        if (!probedNormal) {
          // Reached top/edge of wall — vault cleanly onto rooftop!
          if (this.wallNormal) {
            this.velocity.x = -this.wallNormal.x * 14 + moveDir.x * 8;
            this.velocity.z = -this.wallNormal.z * 14 + moveDir.z * 8;
          }
          this.velocity.y = 13;
          this.wallNormal = null;
          this.state = STATE.AIRBORNE;
        } else {
          this.wallNormal = probedNormal;
        }
      }
    } else if (hitWallNormal && !this._grounded && this._wallDetachTimer <= 0 && moveDir.len > 0.2 &&
               (this.state === STATE.AIRBORNE || this.state === STATE.DIVING || this.state === STATE.ZIPPING)) {
      // Check player is pressing into/along the wall
      const intoWall = moveDir.x * hitWallNormal.x + moveDir.z * hitWallNormal.z;
      if (intoWall < -0.1) {
        this.wallNormal = hitWallNormal;
        this.wallRunTimer = 0;
        this.zipTarget = null;
        this.state = STATE.WALL_RUN;
      }
    }

    // Final grounded / airborne state label update
    if (this.state !== STATE.SWINGING && this.state !== STATE.ZIPPING &&
        this.state !== STATE.ZIP_TO_PERCH && this.state !== STATE.PERCHING &&
        this.state !== STATE.WALL_RUN && this.state !== STATE.WALL_STICK &&
        this.state !== STATE.SLAM_RECOVERY) {
      if (this._grounded) {
        this.state = moveDir.len > 0.08 ? STATE.RUNNING : STATE.IDLE;
      } else if (this.state !== STATE.DIVING) {
        this.state = STATE.AIRBORNE;
      }
    }
  }

  // ── Swinging physics (true pendulum) ──────────────────────────────────────

  _stepSwinging(dt, moveDir, diving) {
    const grav = diving ? this.gravity * 1.8 : this.gravity;
    this.velocity.y += grav * dt;

    // Swing pump: steering/pumping builds tangential momentum
    if (moveDir.len > 0.05) {
      this.velocity.x += moveDir.x * 26 * dt;
      this.velocity.z += moveDir.z * 26 * dt;
    }

    if (!this.swingAnchor) {
      return { x: this.velocity.x * dt, y: this.velocity.y * dt, z: this.velocity.z * dt };
    }

    // Slightly reel in rope if skimming low above the street
    if (this.position.y < 10 && this.velocity.y < 0) {
      this.swingLength = Math.max(6, this.swingLength - dt * 6);
    }

    // Predict next position and enforce rope constraint L
    _nextPos.copy(this.position).addScaledVector(this.velocity, dt);
    _v3.subVectors(_nextPos, this.swingAnchor);
    const dist = _v3.length();

    if (dist > this.swingLength && dist > 0.001) {
      const ropeDir = _v3.divideScalar(dist); // unit vector from anchor -> player

      // Clamp predicted position onto sphere of radius swingLength
      _nextPos.copy(this.swingAnchor).addScaledVector(ropeDir, this.swingLength);

      // Remove outward radial velocity component (converting fall into tangential arc speed)
      const velAlongRope = this.velocity.dot(ropeDir);
      if (velAlongRope > 0) {
        this.velocity.addScaledVector(ropeDir, -velAlongRope);
      }
    }

    return {
      x: _nextPos.x - this.position.x,
      y: _nextPos.y - this.position.y,
      z: _nextPos.z - this.position.z
    };
  }

  _releaseSwing() {
    if (!this.swingAnchor) {
      this.state = STATE.AIRBORNE;
      return;
    }

    // Measure angle past vertical (0° = straight down, 90° = horizontal)
    _v3.subVectors(this.position, this.swingAnchor);
    const horizDist = Math.hypot(_v3.x, _v3.z);
    const angleFromVerticalDeg = Math.atan2(horizDist, -_v3.y) * (180 / Math.PI);

    // Sweet-spot release boost: 18°–55° past vertical while swinging upward
    if (this.velocity.y > 1.5 && angleFromVerticalDeg >= 18 && angleFromVerticalDeg <= 58) {
      const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
      if (horizSpeed > 0.5) {
        const boost = 1.3;
        this.velocity.x *= boost;
        this.velocity.z *= boost;
        this.velocity.y = Math.max(this.velocity.y * boost, horizSpeed * 0.38);
      }
      this._flipTriggered = true;
    }

    this.swingAnchor = null;
    this.webLine.visible = false;
    this.state = STATE.AIRBORNE;
  }

  // ── Ground & Freefall physics ─────────────────────────────────────────────

  _stepFreefall(dt, moveDir, diving) {
    if (this._grounded) {
      if (moveDir.len > 0.05) {
        const targetVx = moveDir.x * this.moveSpeed * moveDir.len;
        const targetVz = moveDir.z * this.moveSpeed * moveDir.len;
        const k = 1 - Math.exp(-16 * dt);
        this.velocity.x += (targetVx - this.velocity.x) * k;
        this.velocity.z += (targetVz - this.velocity.z) * k;
      } else {
        // Crisp stopping — zero oily ice-skating
        const k = 1 - Math.exp(-22 * dt);
        this.velocity.x *= (1 - k);
        this.velocity.z *= (1 - k);
        if (Math.hypot(this.velocity.x, this.velocity.z) < 0.2) {
          this.velocity.x = 0;
          this.velocity.z = 0;
        }
      }
      // Small downward bias keeps KCC grounded cleanly on rooftops and roads
      this.velocity.y = -2.0;
    } else {
      const grav = diving ? this.gravity * this.diveGravityMult : this.gravity;
      this.velocity.y += grav * dt;

      // Responsive air steering that preserves high swing speed
      if (moveDir.len > 0.05) {
        this.velocity.x += moveDir.x * 26 * dt;
        this.velocity.z += moveDir.z * 26 * dt;
      }
      const airDrag = Math.exp(-0.08 * dt);
      this.velocity.x *= airDrag;
      this.velocity.z *= airDrag;
    }
  }

  // ── Web-zip ───────────────────────────────────────────────────────────────

  _startZip(cameraYaw) {
    const R = this.R;
    const fwdX = -Math.sin(cameraYaw);
    const fwdZ = -Math.cos(cameraYaw);

    // Search a forward cone so Shift reliably locks onto buildings/rooftops ahead
    const pitches = [0.05, 0.2, 0.35, -0.08];
    const yaws = [0, -0.18, 0.18, -0.36, 0.36, -0.55, 0.55];

    let bestHit = null;
    let bestScore = -Infinity;

    for (const py of pitches) {
      for (const az of yaws) {
        const dx = fwdX * Math.cos(az) + fwdZ * Math.sin(az);
        const dz = -fwdX * Math.sin(az) + fwdZ * Math.cos(az);
        const len = Math.hypot(dx, py, dz);
        const ray = new R.Ray(
          { x: this.position.x, y: this.position.y + 0.8, z: this.position.z },
          { x: dx / len, y: py / len, z: dz / len }
        );
        const hit = this.world.castRay(
          ray,
          120,
          true,
          undefined,
          NON_BORDER_FILTER_GROUPS,
          this.collider
        );
        if (hit && hit.timeOfImpact > 5) {
          const p = ray.pointAt(hit.timeOfImpact);
          // Only lock onto buildings/elevated structures, not the flat ground/sidewalk
          if (p.y < 0.5) continue;
          // Prefer center-screen aim, nearby-to-mid zip distance, and capped elevation bonus
          const centerBonus = (1 - Math.abs(az) / 0.4) * 35;
          const heightBonus = THREE.MathUtils.clamp((p.y - this.position.y) * 0.35, -8, 12);
          const distPenalty = Math.abs(hit.timeOfImpact - 55) * 0.3 + Math.max(0, hit.timeOfImpact - 75) * 0.4;
          const score = centerBonus + heightBonus - distPenalty;
          if (score > bestScore) {
            bestScore = score;
            bestHit = p;
          }
        }
      }
    }

    if (bestHit) {
      this.zipTarget = new THREE.Vector3(bestHit.x, bestHit.y, bestHit.z);
      this._zipHasSurface = true;
      // Quick, punchy pull burst (~0.18s) that launches you fast instead of dragging to the wall
      this._zipMaxTime = 0.18;
      this.zipTimer = 0;
      this.zipCooldown = 0.7;
      this.state = STATE.ZIPPING;
      this.swingAnchor = null;
      this.wallNormal = null;
      this.perchLaunchWindow = 0;
      this._grounded = false;
      this._jumpTimer = 0.15;
    }
  }

  _startZipToPerch(perchPoint) {
    this._perchTargetVec.copy(perchPoint);
    this.zipTarget = this._perchTargetVec;
    this._perchLandingPos.set(
      perchPoint.x,
      perchPoint.y + CAPSULE_HALF_EXTENT + 0.1,
      perchPoint.z
    );
    this.zipTimer = 0;
    this.zipCooldown = 0.5;
    this.swingAnchor = null;
    this.wallNormal = null;
    this.perchLaunchWindow = 0;
    this._grounded = false;
    this._jumpTimer = 0.15;
    this.state = STATE.ZIP_TO_PERCH;
  }

  _stepZipToPerch(dt) {
    this.zipTimer += dt;
    _dir.subVectors(this._perchLandingPos, this.position);
    const dist = _dir.length();
    const zipSpeed = 85;
    const stepDist = zipSpeed * dt;

    if (dist <= Math.max(2.0, stepDist * 1.15) || this.zipTimer > 1.8) {
      if (dist <= Math.max(4.5, stepDist * 1.5)) {
        this.position.copy(this._perchLandingPos);
        this.body.setTranslation(this.position, true);
        this.world.propagateModifiedBodyPositionsToColliders();
        this.velocity.set(0, 0, 0);
        this.zipTarget = null;
        this.perchTimer = 0;
        this.perchLaunchWindow = 0.45;
        this.state = STATE.PERCHING;
        return { x: 0, y: 0, z: 0 };
      }
      // Safety fallback if obstructed far from perch
      this.velocity.set(0, 8, 0);
      this.zipTarget = null;
      this.state = STATE.AIRBORNE;
      return { x: 0, y: 8 * dt, z: 0 };
    }

    // Subtle upward arc while far from perch so Spidey clears rooftop parapets cleanly
    if (dist > 6 && this.position.y < this._perchLandingPos.y + 3.0) {
      _dir.y += Math.min((dist - 6) * 0.12, 4.0);
    }
    _dir.normalize();
    this.velocity.copy(_dir).multiplyScalar(zipSpeed);
    return {
      x: this.velocity.x * dt,
      y: this.velocity.y * dt,
      z: this.velocity.z * dt
    };
  }

  _stepZipping(dt) {
    if (!this.zipTarget || !this._zipHasSurface) {
      this.state = STATE.AIRBORNE;
      return;
    }

    this.zipTimer += dt;
    _dir.subVectors(this.zipTarget, this.position);
    const dist = _dir.length();

    if (dist < 5.0 || this.zipTimer >= (this._zipMaxTime || 0.18)) {
      _dir.normalize();
      // Release webs with high-speed forward + upward slingshot momentum
      this.velocity.set(_dir.x * 46, Math.max(_dir.y * 32, 13), _dir.z * 46);
      this.zipTarget = null;
      this._zipHasSurface = false;
      this.state = STATE.AIRBORNE;
      return;
    }

    _dir.normalize();
    const zipSpeed = 78;
    this.velocity.copy(_dir.multiplyScalar(zipSpeed));
  }

  // ── Wall-run ──────────────────────────────────────────────────────────────

  _probeWall(normal) {
    if (!normal) return null;
    const R = this.R;
    const origin = new R.Ray(
      { x: this.position.x, y: this.position.y, z: this.position.z },
      { x: -normal.x, y: 0, z: -normal.z }
    );
    const hit = this.world.castRayAndGetNormal(
      origin,
      1.35,
      true,
      undefined,
      NON_BORDER_FILTER_GROUPS,
      this.collider
    );
    if (hit && Math.abs(hit.normal.y) < 0.45) {
      return { x: hit.normal.x, y: 0, z: hit.normal.z };
    }
    return null;
  }

  _stepWallRun(dt, moveDir) {
    this.wallRunTimer += dt;
    if (!this.wallNormal) {
      this.state = STATE.AIRBORNE;
      return;
    }

    // Project player move input onto wall plane
    const wallDot = moveDir.x * this.wallNormal.x + moveDir.z * this.wallNormal.z;
    const rawTanX = moveDir.x - wallDot * this.wallNormal.x;
    const rawTanZ = moveDir.z - wallDot * this.wallNormal.z;
    const tanLen = Math.hypot(rawTanX, rawTanZ);

    // Normalize tangent direction so angled running doesn't lose speed
    const tanX = tanLen > 0.12 ? rawTanX / tanLen : 0;
    const tanZ = tanLen > 0.12 ? rawTanZ / tanLen : 0;

    const wallSpeed = 28; // crisp, fast horizontal wall-sprint
    // Straight into wall -> fast vertical climb; angled -> fast horizontal sprint + steady climb
    const upSpeed = tanLen < 0.35 ? 26 : 14;

    // Gentle inward suction (-2) keeps capsule hugging the wall without KCC friction
    this.velocity.x = tanX * wallSpeed - this.wallNormal.x * 2.0;
    this.velocity.z = tanZ * wallSpeed - this.wallNormal.z * 2.0;
    this.velocity.y = upSpeed;
  }

  // ── Web line visuals (called from main.js with live hand positions) ───────

  updateWebVisuals(leftHandPos, rightHandPos) {
    if (this.state === STATE.SWINGING && this.swingAnchor) {
      this.webLine.visible = true;
      this.webLine2.visible = false;
      const arr = this.webLine.geometry.attributes.position.array;
      arr[0] = rightHandPos.x; arr[1] = rightHandPos.y; arr[2] = rightHandPos.z;
      arr[3] = this.swingAnchor.x; arr[4] = this.swingAnchor.y; arr[5] = this.swingAnchor.z;
      this.webLine.geometry.attributes.position.needsUpdate = true;
    } else if ((this.state === STATE.ZIPPING && this.zipTarget && this._zipHasSurface) ||
               (this.state === STATE.ZIP_TO_PERCH && this.zipTarget)) {
      this.webLine.visible = true;
      this.webLine2.visible = true;
      const arr1 = this.webLine.geometry.attributes.position.array;
      arr1[0] = rightHandPos.x; arr1[1] = rightHandPos.y; arr1[2] = rightHandPos.z;
      arr1[3] = this.zipTarget.x; arr1[4] = this.zipTarget.y; arr1[5] = this.zipTarget.z;
      this.webLine.geometry.attributes.position.needsUpdate = true;

      const arr2 = this.webLine2.geometry.attributes.position.array;
      arr2[0] = leftHandPos.x; arr2[1] = leftHandPos.y; arr2[2] = leftHandPos.z;
      arr2[3] = this.zipTarget.x; arr2[4] = this.zipTarget.y; arr2[5] = this.zipTarget.z;
      this.webLine2.geometry.attributes.position.needsUpdate = true;
    } else {
      this.webLine.visible = false;
      this.webLine2.visible = false;
    }
  }

  consumeSwingStart() {
    if (this._swingJustStarted) {
      this._swingJustStarted = false;
      return true;
    }
    return false;
  }

  consumeFlipTrigger() {
    if (this._flipTriggered) {
      this._flipTriggered = false;
      return true;
    }
    return false;
  }

  consumeGroundSlam() {
    if (this._groundSlamEvent) {
      const evt = this._groundSlamEvent;
      this._groundSlamEvent = null;
      return evt;
    }
    return null;
  }

  getSpeed() {
    return this.velocity.length();
  }

  getSpeedKmh() {
    return Math.round(this.velocity.length() * 3.6);
  }
}
