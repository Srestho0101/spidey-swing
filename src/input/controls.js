// ─── src/input/controls.js ───────────────────────────────────────────────────
// Desktop keyboard/mouse + responsive multi-touch virtual joystick, buttons & camera look

const hasTouch = ('ontouchstart' in window || navigator.maxTouchPoints > 0);
const isCoarsePointer = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
export const isMobile = isCoarsePointer || (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent));

const JOY_DEADZONE = 0.12;
const JOY_FULL_THROW = 0.80;
const BUTTON_DRAG_SLOP = 8;
const MAX_TOUCH_STEP = 160;

export class Controls {
  constructor(canvas) {
    this.canvas = canvas;

    // Movement & look (desktop raw mouse in look; touch look in touchLook)
    this.move = { x: 0, z: 0 };
    this.look = { dx: 0, dy: 0 };
    this.touchLook = { dx: 0, dy: 0 };

    // Touch session state for mobile camera smoothing & auto-follow
    this.usingTouch = isMobile;
    this.isTouchLooking = false;
    this.touchLookCooldown = 0;

    // Actions (held + edge triggers)
    this.swing = false;
    this.swingJustPressed = false;
    this.zip = false;
    this.zipJustPressed = false;
    this.dive = false;
    this.respawnJustPressed = false;
    this.legendVisible = true;

    // Internal state
    this._keys = {};
    this._pointerLocked = false;
    this._mouseDragging = false;
    this._lookAccum = { dx: 0, dy: 0 };
    this._touchLookAccum = { dx: 0, dy: 0 };
    this._lastTouchTime = -Infinity;
    this._prevSwing = false;
    this._prevZip = false;
    this._prevRespawn = false;

    // Mobile joystick
    this._joyActive = false;
    this._joyTouchId = null;
    this._joyOrigin = { x: 0, y: 0 };
    this._joyRadius = 46;
    this._joyBaseEl = null;
    this._joyKnobEl = null;

    // Mobile look & buttons
    this._lookTouchId = null;
    this._lookLast = { x: 0, y: 0 };
    this._btnTouches = new Map();
    this._touchSwing = false;
    this._touchZip = false;
    this._touchDive = false;
    this._mobileShown = false;

    this._initDesktop();
    if (hasTouch) {
      this._initMobile(isMobile);
    }
  }

  // ── Desktop ────────────────────────────────────────────────────────────────

  _isSyntheticMouseEvent(e) {
    if (isMobile) return true;
    if (performance.now() - this._lastTouchTime < 800) return true;
    if (e && e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents) return true;
    return false;
  }

  _initDesktop() {
    const legend = document.getElementById('controls-legend');
    if (legend) {
      legend.innerHTML =
        'WASD – Move &nbsp;|&nbsp; Mouse – Look &nbsp;|&nbsp; Space/Click – Jump & Swing &nbsp;|&nbsp; Shift – Web-Zip &nbsp;|&nbsp; C/RightClick – Dive &nbsp;|&nbsp; R – Respawn &nbsp;|&nbsp; H – Legend';
    }

    window.addEventListener('keydown', (e) => {
      this.usingTouch = false;
      this._keys[e.code] = true;
      if (e.code === 'KeyH') {
        this.legendVisible = !this.legendVisible;
        const el = document.getElementById('controls-legend');
        if (el) el.classList.toggle('hidden', !this.legendVisible);
      }
    });
    window.addEventListener('keyup', (e) => {
      this._keys[e.code] = false;
    });
    window.addEventListener('blur', () => {
      this._keys = {};
      this._mouseDragging = false;
      this._resetAllTouches();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this._keys = {};
        this._mouseDragging = false;
        this._resetAllTouches();
      }
    });

    this.canvas.addEventListener('click', (e) => {
      if (this._isSyntheticMouseEvent(e)) return;
      if (!this._pointerLocked && this.canvas.requestPointerLock) {
        this.canvas.requestPointerLock();
      }
    });
    document.addEventListener('pointerlockchange', () => {
      this._pointerLocked = document.pointerLockElement === this.canvas;
      if (!this._pointerLocked) {
        this._mouseDragging = false;
      }
    });
    document.addEventListener('mousemove', (e) => {
      if (this._isSyntheticMouseEvent(e)) return;
      if (this._pointerLocked || this._mouseDragging) {
        this.usingTouch = false;
        this._lookAccum.dx += e.movementX;
        this._lookAccum.dy += e.movementY;
      }
    });

    this.canvas.addEventListener('mousedown', (e) => {
      if (this._isSyntheticMouseEvent(e)) return;
      this.usingTouch = false;
      if (e.button === 0) {
        this._keys['_mouse0'] = true;
        if (!this._pointerLocked) this._mouseDragging = true;
      }
      if (e.button === 2) this._keys['_mouse2'] = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) {
        this._keys['_mouse0'] = false;
        this._mouseDragging = false;
      }
      if (e.button === 2) this._keys['_mouse2'] = false;
    });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // ── Mobile ─────────────────────────────────────────────────────────────────

  _showMobileUI() {
    if (this._mobileShown) return;
    this._mobileShown = true;
    document.querySelectorAll('.desktop-hide').forEach(el => el.classList.remove('desktop-hide'));
    const legend = document.getElementById('controls-legend');
    if (legend) legend.classList.add('hidden');
  }

  _resetAllTouches() {
    this._joyActive = false;
    this._joyTouchId = null;
    this.move.x = 0;
    this.move.z = 0;
    if (this._joyBaseEl) this._joyBaseEl.style.display = 'none';
    if (this._joyKnobEl) this._joyKnobEl.style.display = 'none';

    this._lookTouchId = null;
    this.isTouchLooking = false;
    this._btnTouches.clear();
    this._touchSwing = false;
    this._touchZip = false;
    this._touchDive = false;
    document.querySelectorAll('.mobile-btn.active').forEach(el => el.classList.remove('active'));
  }

  _clampJoyOrigin(x, y) {
    const pad = this._joyRadius + 14;
    const maxX = Math.max(pad, window.innerWidth * 0.46 - this._joyRadius);
    const minY = Math.max(pad, window.innerHeight * 0.35);
    const maxY = Math.max(minY, window.innerHeight - pad);
    return {
      x: Math.max(pad, Math.min(maxX, x)),
      y: Math.max(minY, Math.min(maxY, y))
    };
  }

  _positionJoyVisuals(knobDx, knobDy) {
    if (this._joyBaseEl) {
      const bx = this._joyOrigin.x - 55;
      const by = this._joyOrigin.y - 55;
      this._joyBaseEl.style.transform = `translate3d(${bx.toFixed(1)}px, ${by.toFixed(1)}px, 0)`;
    }
    if (this._joyKnobEl) {
      const kx = this._joyOrigin.x + knobDx - 22;
      const ky = this._joyOrigin.y + knobDy - 22;
      this._joyKnobEl.style.transform = `translate3d(${kx.toFixed(1)}px, ${ky.toFixed(1)}px, 0)`;
    }
  }

  _updateJoystickFromPoint(clientX, clientY) {
    let dx = clientX - this._joyOrigin.x;
    let dy = clientY - this._joyOrigin.y;
    let dist = Math.hypot(dx, dy);

    // Floating follow: gently slide origin toward thumb if dragged beyond outer rim
    // so reversing direction never requires dragging across the full diameter
    const followLimit = this._joyRadius * 1.15;
    if (dist > followLimit) {
      const excess = dist - followLimit;
      const nx = dx / dist;
      const ny = dy / dist;
      const clamped = this._clampJoyOrigin(
        this._joyOrigin.x + nx * excess,
        this._joyOrigin.y + ny * excess
      );
      this._joyOrigin.x = clamped.x;
      this._joyOrigin.y = clamped.y;
      dx = clientX - this._joyOrigin.x;
      dy = clientY - this._joyOrigin.y;
      dist = Math.hypot(dx, dy);
    }

    const knobDist = Math.min(dist, this._joyRadius);
    const knobDx = dist > 0.001 ? (dx / dist) * knobDist : 0;
    const knobDy = dist > 0.001 ? (dy / dist) * knobDist : 0;

    // Deadzone + snappy full-throw curve matching WASD responsiveness
    const rawNorm = Math.min(dist / this._joyRadius, 1);
    if (rawNorm <= JOY_DEADZONE) {
      this.move.x = 0;
      this.move.z = 0;
    } else {
      const scaled = Math.min((rawNorm - JOY_DEADZONE) / (JOY_FULL_THROW - JOY_DEADZONE), 1);
      // Slight ease-out curve for crisp mid-range steering while hitting 1.0 cleanly
      const curved = 1 - Math.pow(1 - scaled, 1.35);
      const dirX = dx / dist;
      const dirY = dy / dist;
      this.move.x = dirX * curved;
      this.move.z = -dirY * curved;
    }

    this._positionJoyVisuals(knobDx, knobDy);
  }

  _accumulateTouchLook(rawDx, rawDy) {
    const stepDist = Math.hypot(rawDx, rawDy);
    if (stepDist <= 0.001) return;

    // Guard against multi-touch coordinate jump spikes
    const clampedDist = Math.min(stepDist, MAX_TOUCH_STEP);
    const scale = clampedDist / stepDist;
    const dx = rawDx * scale;
    const dy = rawDy * scale;

    // Responsive base sensitivity + gentle acceleration for quick 180° turns
    const accel = 3.2 * (1 + Math.min(clampedDist / 28, 0.75));
    this._touchLookAccum.dx += dx * accel;
    this._touchLookAccum.dy += dy * accel;
    this.touchLookCooldown = 0.45;
  }

  _initMobile(showImmediately) {
    if (showImmediately) {
      this._showMobileUI();
    }

    const joyZone = document.getElementById('joystick-zone');
    this._joyBaseEl = document.getElementById('joystick-base');
    this._joyKnobEl = document.getElementById('joystick-knob');

    joyZone.addEventListener('touchstart', (e) => {
      e.preventDefault();
      this._lastTouchTime = performance.now();
      this.usingTouch = true;
      this._showMobileUI();
      if (this._joyActive) return;

      const t = e.changedTouches[0];
      const clamped = this._clampJoyOrigin(t.clientX, t.clientY);
      this._joyActive = true;
      this._joyTouchId = t.identifier;
      this._joyOrigin.x = clamped.x;
      this._joyOrigin.y = clamped.y;

      if (this._joyBaseEl) this._joyBaseEl.style.display = 'block';
      if (this._joyKnobEl) this._joyKnobEl.style.display = 'block';
      this._updateJoystickFromPoint(t.clientX, t.clientY);
    }, { passive: false });

    this.canvas.addEventListener('touchstart', (e) => {
      e.preventDefault();
      this._lastTouchTime = performance.now();
      this.usingTouch = true;
      this._showMobileUI();

      for (const t of e.changedTouches) {
        if (this._lookTouchId === null && t.identifier !== this._joyTouchId) {
          this._lookTouchId = t.identifier;
          this._lookLast.x = t.clientX;
          this._lookLast.y = t.clientY;
        }
      }
    }, { passive: false });

    this._mobileBtn('btn-swing', '_touchSwing');
    this._mobileBtn('btn-zip', '_touchZip');
    this._mobileBtn('btn-dive', '_touchDive');

    // Track all touch moves & releases on window so touches never get stuck
    window.addEventListener('touchmove', (e) => {
      this._lastTouchTime = performance.now();
      for (const t of e.changedTouches) {
        if (t.identifier === this._joyTouchId) {
          this._updateJoystickFromPoint(t.clientX, t.clientY);
        } else if (t.identifier === this._lookTouchId) {
          this._accumulateTouchLook(t.clientX - this._lookLast.x, t.clientY - this._lookLast.y);
          this._lookLast.x = t.clientX;
          this._lookLast.y = t.clientY;
        } else if (this._btnTouches.has(t.identifier)) {
          const info = this._btnTouches.get(t.identifier);
          if (!info.draggingLook) {
            if (Math.hypot(t.clientX - info.startX, t.clientY - info.startY) > BUTTON_DRAG_SLOP) {
              info.draggingLook = true;
              info.lastX = t.clientX;
              info.lastY = t.clientY;
            }
          } else {
            if (this._lookTouchId === null) {
              this._accumulateTouchLook(t.clientX - info.lastX, t.clientY - info.lastY);
            }
            info.lastX = t.clientX;
            info.lastY = t.clientY;
          }
        }
      }
    }, { passive: true });

    const endTouch = (e) => {
      this._lastTouchTime = performance.now();
      for (const t of e.changedTouches) {
        if (t.identifier === this._joyTouchId) {
          this._joyActive = false;
          this._joyTouchId = null;
          this.move.x = 0;
          this.move.z = 0;
          if (this._joyBaseEl) this._joyBaseEl.style.display = 'none';
          if (this._joyKnobEl) this._joyKnobEl.style.display = 'none';
        }
        if (t.identifier === this._lookTouchId) {
          this._lookTouchId = null;
        }
        if (this._btnTouches.has(t.identifier)) {
          const info = this._btnTouches.get(t.identifier);
          this._btnTouches.delete(t.identifier);
          // Only release prop if no other touch is still holding the same button
          let stillHeld = false;
          for (const other of this._btnTouches.values()) {
            if (other.prop === info.prop) {
              stillHeld = true;
              break;
            }
          }
          if (!stillHeld) {
            this[info.prop] = false;
            info.el.classList.remove('active');
          }
        }
      }
    };
    window.addEventListener('touchend', endTouch, { passive: true });
    window.addEventListener('touchcancel', endTouch, { passive: true });
  }

  _mobileBtn(id, prop) {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('touchstart', (e) => {
      e.preventDefault();
      this._lastTouchTime = performance.now();
      this.usingTouch = true;
      this._showMobileUI();

      for (const t of e.changedTouches) {
        this._btnTouches.set(t.identifier, {
          prop,
          el,
          startX: t.clientX,
          startY: t.clientY,
          lastX: t.clientX,
          lastY: t.clientY,
          draggingLook: false
        });
      }
      this[prop] = true;
      el.classList.add('active');
    }, { passive: false });
  }

  // ── Per-frame update ──────────────────────────────────────────────────────

  update(dt = 1 / 60) {
    if (!this._joyActive) {
      this.move.x = (this._keys['KeyD'] || this._keys['ArrowRight'] ? 1 : 0) -
                    (this._keys['KeyA'] || this._keys['ArrowLeft'] ? 1 : 0);
      this.move.z = (this._keys['KeyW'] || this._keys['ArrowUp'] ? 1 : 0) -
                    (this._keys['KeyS'] || this._keys['ArrowDown'] ? 1 : 0);
    }

    const nextSwing = Boolean(this._keys['Space'] || this._keys['_mouse0'] || this._touchSwing);
    const nextZip = Boolean(this._keys['ShiftLeft'] || this._keys['ShiftRight'] || this._touchZip);
    const nextRespawn = Boolean(this._keys['KeyR']);

    this.swingJustPressed = nextSwing && !this._prevSwing;
    this.zipJustPressed = nextZip && !this._prevZip;
    this.respawnJustPressed = nextRespawn && !this._prevRespawn;

    this.swing = nextSwing;
    this.zip = nextZip;
    this.dive = Boolean(this._keys['KeyC'] || this._keys['ControlLeft'] || this._keys['_mouse2'] || this._touchDive);

    this._prevSwing = nextSwing;
    this._prevZip = nextZip;
    this._prevRespawn = nextRespawn;

    // Desktop raw mouse look
    this.look.dx = this._lookAccum.dx;
    this.look.dy = this._lookAccum.dy;
    this._lookAccum.dx = 0;
    this._lookAccum.dy = 0;

    // Mobile touch look
    this.touchLook.dx = this._touchLookAccum.dx;
    this.touchLook.dy = this._touchLookAccum.dy;
    this._touchLookAccum.dx = 0;
    this._touchLookAccum.dy = 0;

    let anyBtnDragging = false;
    for (const info of this._btnTouches.values()) {
      if (info.draggingLook) {
        anyBtnDragging = true;
        break;
      }
    }
    this.isTouchLooking = this._lookTouchId !== null || anyBtnDragging;
    if (!this.isTouchLooking && this.touchLookCooldown > 0) {
      this.touchLookCooldown = Math.max(0, this.touchLookCooldown - dt);
    }
  }
}
