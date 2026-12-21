// ─── src/main.js ─────────────────────────────────────────────────────────────
// Init, Three.js renderer, game loop, HUD, resize

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { CityWorld } from './world/city.js';
import { ShockwaveFX } from './world/fx.js';
import { SpideyModel } from './player/model.js';
import { PlayerPhysics } from './player/physics.js';
import { CameraRig } from './camera/rig.js';
import { Controls, isMobile } from './input/controls.js';
import { SFX } from './audio/sfx.js';

let renderer, scene, camera, dirLight;
let city, shockwaveFX, spidey, physics, cameraRig, controls, sfx;
let clock;

let hudSpeedValue, hudState, hudFps, hudReticle;
let fpsFrames = 0, fpsTime = 0, fpsDisplay = 60;
let _prevState = '';
let _prevLaunchWindow = false;
let _prevKmh = -1;
let _reticleVisible = false;
let viewportW = window.innerWidth;
let viewportH = window.innerHeight;

const _handL = new THREE.Vector3();
const _handR = new THREE.Vector3();
const _camDir = new THREE.Vector3();
const _projVec = new THREE.Vector3();

async function boot() {
  await RAPIER.init();

  // ── Renderer ─────────────────────────────────────────────────
  renderer = new THREE.WebGLRenderer({ antialias: !isMobile, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, isMobile ? 1.25 : 1.5));
  renderer.setSize(viewportW, viewportH);
  // Lightweight shadows on desktop, disabled on mobile for 60 FPS budget
  renderer.shadowMap.enabled = !isMobile;
  renderer.shadowMap.type = THREE.BasicShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  document.body.appendChild(renderer.domElement);

  // ── Scene & Camera ───────────────────────────────────────────
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.4, 650);

  // ── Lighting ─────────────────────────────────────────────────
  const ambient = new THREE.AmbientLight(0x88aacc, 0.9);
  scene.add(ambient);

  const hemi = new THREE.HemisphereLight(0xdbeeff, 0x3b4252, 0.9);
  scene.add(hemi);

  dirLight = new THREE.DirectionalLight(0xfff5e0, 1.6);
  dirLight.position.set(50, 80, 30);
  if (!isMobile) {
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(1024, 1024);
    dirLight.shadow.camera.near = 10;
    dirLight.shadow.camera.far = 200;
    dirLight.shadow.camera.left = -45;
    dirLight.shadow.camera.right = 45;
    dirLight.shadow.camera.top = 45;
    dirLight.shadow.camera.bottom = -45;
    dirLight.shadow.bias = -0.002;
  }
  scene.add(dirLight);
  const shadowTarget = new THREE.Object3D();
  scene.add(shadowTarget);
  dirLight.target = shadowTarget;

  // ── Rapier world & City ──────────────────────────────────────
  const rapierWorld = new RAPIER.World({ x: 0, y: -30, z: 0 });
  city = new CityWorld(scene, rapierWorld, RAPIER);
  shockwaveFX = new ShockwaveFX(scene);

  // ── Player ───────────────────────────────────────────────────
  const spawnPos = city.getSpawnPosition();
  spidey = new SpideyModel();
  spidey.group.position.set(spawnPos.x, spawnPos.y, spawnPos.z);
  scene.add(spidey.group);

  physics = new PlayerPhysics(rapierWorld, RAPIER, city.buildings, spawnPos, {
    min: 1.5,
    max: city.worldSize - 1.5
  });
  for (const line of physics.getWebLines()) {
    scene.add(line);
  }

  // ── Camera rig ───────────────────────────────────────────────
  cameraRig = new CameraRig(camera, rapierWorld, RAPIER, physics.collider);
  cameraRig.snapTo(physics.position);
  scene.add(cameraRig.getSpeedLines());

  // ── Controls & Audio ─────────────────────────────────────────
  controls = new Controls(renderer.domElement);
  sfx = new SFX();

  hudSpeedValue = document.getElementById('speed-value');
  hudState = document.getElementById('state-badge');
  hudFps = document.getElementById('fps-counter');
  hudReticle = document.getElementById('perch-reticle');

  clock = new THREE.Clock();
  window.addEventListener('resize', onResize);

  // Render initial frame so scene is visible behind start overlay
  renderer.render(scene, camera);

  // ── Start overlay ────────────────────────────────────────────
  const overlay = document.getElementById('start-overlay');
  let started = false;
  const startGame = (e) => {
    if (e.type === 'touchend') e.preventDefault();
    if (started) return;
    started = true;
    overlay.style.display = 'none';
    sfx.init();
    if (!isMobile && renderer.domElement.requestPointerLock && e.type === 'click') {
      renderer.domElement.requestPointerLock();
    }
    clock.getDelta();
    gameLoop();
  };
  overlay.addEventListener('click', startGame);
  overlay.addEventListener('touchend', startGame, { passive: false });
}

function onResize() {
  viewportW = window.innerWidth;
  viewportH = window.innerHeight;
  camera.aspect = viewportW / viewportH;
  camera.updateProjectionMatrix();
  renderer.setSize(viewportW, viewportH);
}

function gameLoop() {
  requestAnimationFrame(gameLoop);

  const dt = Math.min(clock.getDelta(), 1 / 20);

  // ── Input ──────────────────────────────────────────────────
  controls.update(dt);
  if (controls.respawnJustPressed) {
    physics.respawn();
    cameraRig.snapTo(physics.position);
  }

  // ── Perch query & Physics ──────────────────────────────────
  camera.getWorldDirection(_camDir);
  const bestPerchTarget = (physics.state !== 'PERCHING' && physics.state !== 'ZIP_TO_PERCH')
    ? city.getBestPerchTarget(physics.position, _camDir, 95)
    : null;

  const prevState = physics.state;
  physics.update(dt, controls, cameraRig.yaw, bestPerchTarget, cameraRig.pitch);

  // ── Audio, Flip & Ground-Slam triggers ─────────────────────
  const enteredZip = (prevState !== 'ZIPPING' && physics.state === 'ZIPPING') ||
    (prevState !== 'ZIP_TO_PERCH' && physics.state === 'ZIP_TO_PERCH');
  if (physics.consumeSwingStart() || enteredZip) {
    sfx.thwip();
  }
  if (physics.consumeFlipTrigger()) {
    sfx.boostWhoosh();
    spidey.triggerFlip();
  }
  const slam = physics.consumeGroundSlam();
  if (slam) {
    shockwaveFX.trigger(slam.position, slam.intensity);
    cameraRig.triggerShake(0.45 + slam.intensity * 0.65, 0.35);
    sfx.playGroundSlam(slam.intensity);
  }
  shockwaveFX.update(dt);
  sfx.updateWind(physics.getSpeed());

  // ── Player model & orientation ─────────────────────────────
  spidey.group.position.copy(physics.position);

  if ((physics.state === 'WALL-RUN' || physics.state === 'WALL_STICK') && physics.wallNormal) {
    // Face flat into wall surface
    const targetAngle = Math.atan2(-physics.wallNormal.x, -physics.wallNormal.z);
    spidey.group.rotation.y = targetAngle;
  } else if (physics.state === 'PERCHING') {
    const targetAngle = Math.atan2(-Math.sin(cameraRig.yaw), -Math.cos(cameraRig.yaw));
    let diff = targetAngle - spidey.group.rotation.y;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    spidey.group.rotation.y += diff * Math.min(dt * 16, 1);
  } else {
    const vx = physics.velocity.x;
    const vz = physics.velocity.z;
    if (vx * vx + vz * vz > 1.0) {
      const targetAngle = Math.atan2(vx, vz);
      let diff = targetAngle - spidey.group.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      spidey.group.rotation.y += diff * Math.min(dt * 12, 1);
    }
  }

  spidey.animate(dt, physics.state, physics.velocity, physics.swingAnchor);
  spidey.group.updateMatrixWorld(true);
  spidey.getLeftHandWorldPos(_handL);
  spidey.getRightHandWorldPos(_handR);
  physics.updateWebVisuals(_handL, _handR);

  // ── Traffic ────────────────────────────────────────────────
  city.updateTraffic(dt);

  // ── Shadow frustum & Camera ────────────────────────────────
  if (dirLight && dirLight.target) {
    dirLight.target.position.copy(physics.position);
    dirLight.position.set(
      physics.position.x + 50,
      physics.position.y + 80,
      physics.position.z + 30
    );
  }

  cameraRig.update(dt, physics.position, physics.velocity, controls, physics.state);

  // ── HUD & Render ───────────────────────────────────────────
  const reticleTarget = physics.state === 'PERCHING'
    ? null
    : (physics.state === 'ZIP_TO_PERCH' ? physics.zipTarget : bestPerchTarget);
  updateReticle(reticleTarget);
  updateHUD(dt);
  renderer.render(scene, camera);
}

function updateReticle(target) {
  if (!hudReticle) return;
  if (!target || physics.state === 'PERCHING') {
    if (_reticleVisible) {
      hudReticle.style.display = 'none';
      _reticleVisible = false;
    }
    return;
  }

  camera.updateMatrixWorld();
  _projVec.copy(target).project(camera);

  if (_projVec.z < -1 || _projVec.z > 1) {
    if (_reticleVisible) {
      hudReticle.style.display = 'none';
      _reticleVisible = false;
    }
    return;
  }

  const sx = (_projVec.x * 0.5 + 0.5) * viewportW;
  const sy = (-_projVec.y * 0.5 + 0.5) * viewportH;

  if (sx < -40 || sx > viewportW + 40 || sy < -40 || sy > viewportH + 40) {
    if (_reticleVisible) {
      hudReticle.style.display = 'none';
      _reticleVisible = false;
    }
    return;
  }

  if (!_reticleVisible) {
    hudReticle.style.display = 'block';
    _reticleVisible = true;
  }
  hudReticle.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0)`;
}

function updateHUD(dt) {
  fpsFrames++;
  fpsTime += dt;
  if (fpsTime >= 0.5) {
    fpsDisplay = Math.round(fpsFrames / fpsTime);
    fpsTime = 0;
    fpsFrames = 0;
    hudFps.textContent = fpsDisplay + ' FPS';
  }

  const kmh = physics.getSpeedKmh();
  if (kmh !== _prevKmh) {
    hudSpeedValue.textContent = kmh;
    _prevKmh = kmh;
  }

  const inLaunchWindow = physics.state === 'PERCHING' && physics.perchLaunchWindow > 0;
  if (inLaunchWindow !== _prevLaunchWindow) {
    hudState.classList.toggle('launch-window', inLaunchWindow);
    _prevLaunchWindow = inLaunchWindow;
  }

  if (physics.state !== _prevState) {
    hudState.textContent = physics.state;
    switch (physics.state) {
      case 'SWINGING': hudState.style.background = 'rgba(220, 30, 30, 0.85)'; break;
      case 'DIVING': hudState.style.background = 'rgba(80, 30, 180, 0.85)'; break;
      case 'WALL-RUN': hudState.style.background = 'rgba(30, 150, 220, 0.85)'; break;
      case 'WALL_STICK': hudState.style.background = 'rgba(20, 115, 190, 0.9)'; break;
      case 'ZIPPING':
      case 'ZIP_TO_PERCH': hudState.style.background = 'rgba(220, 150, 30, 0.85)'; break;
      case 'PERCHING': hudState.style.background = 'rgba(14, 165, 233, 0.9)'; break;
      case 'SLAM_RECOVERY': hudState.style.background = 'rgba(180, 40, 120, 0.9)'; break;
      default: hudState.style.background = 'rgba(40, 48, 66, 0.85)';
    }
    _prevState = physics.state;
  }
}

boot().catch(console.error);
