// ─── src/main.js ─────────────────────────────────────────────────────────────
// Init, Three.js renderer, game loop, HUD, resize

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { CityWorld } from './world/city.js';
import { SpideyModel } from './player/model.js';
import { PlayerPhysics } from './player/physics.js';
import { CameraRig } from './camera/rig.js';
import { Controls, isMobile } from './input/controls.js';
import { SFX } from './audio/sfx.js';

let renderer, scene, camera, dirLight;
let city, spidey, physics, cameraRig, controls, sfx;
let clock;

let hudSpeed, hudState, hudFps;
let fpsFrames = 0, fpsTime = 0, fpsDisplay = 60;
let _prevState = '';

const _handL = new THREE.Vector3();
const _handR = new THREE.Vector3();

async function boot() {
  await RAPIER.init();

  // ── Renderer ─────────────────────────────────────────────────
  renderer = new THREE.WebGLRenderer({ antialias: !isMobile, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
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

  hudSpeed = document.getElementById('speed-display');
  hudState = document.getElementById('state-badge');
  hudFps = document.getElementById('fps-counter');

  clock = new THREE.Clock();
  window.addEventListener('resize', onResize);

  // Render initial frame so scene is visible behind start overlay
  renderer.render(scene, camera);

  // ── Start overlay ────────────────────────────────────────────
  const overlay = document.getElementById('start-overlay');
  const startGame = (e) => {
    overlay.style.display = 'none';
    sfx.init();
    if (!isMobile && renderer.domElement.requestPointerLock && e.type === 'click') {
      renderer.domElement.requestPointerLock();
    }
    clock.getDelta();
    gameLoop();
  };
  overlay.addEventListener('click', startGame, { once: true });
  overlay.addEventListener('touchend', startGame, { once: true });
}

function onResize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
}

function gameLoop() {
  requestAnimationFrame(gameLoop);

  const dt = Math.min(clock.getDelta(), 1 / 20);

  // ── Input ──────────────────────────────────────────────────
  controls.update();
  if (controls.respawnJustPressed) {
    physics.respawn();
    cameraRig.snapTo(physics.position);
  }

  // ── Physics ────────────────────────────────────────────────
  const prevZip = physics.state;
  physics.update(dt, controls, cameraRig.yaw);

  // ── Audio & Flip triggers ──────────────────────────────────
  if (physics.consumeSwingStart() || (prevZip !== 'ZIPPING' && physics.state === 'ZIPPING')) {
    sfx.thwip();
  }
  if (physics.consumeFlipTrigger()) {
    sfx.boostWhoosh();
    spidey.triggerFlip();
  }
  sfx.updateWind(physics.getSpeed());

  // ── Player model & orientation ─────────────────────────────
  spidey.group.position.copy(physics.position);

  if (physics.state === 'WALL-RUN' && physics.wallNormal) {
    // Face away from wall or along velocity
    const targetAngle = Math.atan2(-physics.wallNormal.x, -physics.wallNormal.z);
    spidey.group.rotation.y = targetAngle;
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

  cameraRig.update(dt, physics.position, physics.velocity, controls);

  // ── HUD & Render ───────────────────────────────────────────
  updateHUD(dt);
  renderer.render(scene, camera);
}

function updateHUD(dt) {
  fpsFrames++;
  fpsTime += dt;
  if (fpsTime >= 0.5) {
    fpsDisplay = Math.round(fpsFrames / fpsTime);
    fpsTime = 0;
    fpsFrames = 0;
  }
  hudFps.textContent = fpsDisplay + ' FPS';

  const kmh = physics.getSpeedKmh();
  hudSpeed.innerHTML = kmh + ' <span>km/h</span>';

  if (physics.state !== _prevState) {
    hudState.textContent = physics.state;
    switch (physics.state) {
      case 'SWINGING': hudState.style.background = 'rgba(220, 30, 30, 0.85)'; break;
      case 'DIVING': hudState.style.background = 'rgba(80, 30, 180, 0.85)'; break;
      case 'WALL-RUN': hudState.style.background = 'rgba(30, 150, 220, 0.85)'; break;
      case 'ZIPPING': hudState.style.background = 'rgba(220, 150, 30, 0.85)'; break;
      default: hudState.style.background = 'rgba(40, 48, 66, 0.85)';
    }
    _prevState = physics.state;
  }
}

boot().catch(console.error);
