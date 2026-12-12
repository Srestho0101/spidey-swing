// ─── src/world/fx.js ─────────────────────────────────────────────────────────
// Lightweight pooled visual effects (Ground-Slam shockwave ring)

import * as THREE from 'three';

export class ShockwaveFX {
  constructor(scene) {
    const geo = new THREE.RingGeometry(0.68, 1.0, 32);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xb8f2ff,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);

    this.active = false;
    this.timer = 0;
    this.duration = 0.45;
    this.maxRadius = 16;
  }

  trigger(position, intensity = 0.75) {
    const clamped = Math.max(0.5, Math.min(1.0, intensity));
    this.active = true;
    this.timer = 0;
    this.duration = 0.45;
    // Scale radius from 12m (at 0.5 intensity) to 20m (at 1.0 intensity)
    this.maxRadius = 12 + (clamped - 0.5) * 16;

    this.mesh.position.set(position.x, position.y + 0.15, position.z);
    this.mesh.scale.setScalar(1);
    this.mesh.material.opacity = 0.9;
    this.mesh.visible = true;
  }

  update(dt) {
    if (!this.active) return;
    this.timer += dt;
    const t = Math.min(this.timer / this.duration, 1);
    const ease = 1 - Math.pow(1 - t, 3);
    const radius = 1 + (this.maxRadius - 1) * ease;

    this.mesh.scale.setScalar(radius);
    this.mesh.material.opacity = 0.9 * (1 - t);

    if (t >= 1) {
      this.active = false;
      this.mesh.visible = false;
    }
  }
}
