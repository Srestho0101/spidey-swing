// ─── src/input/controls.js ───────────────────────────────────────────────────
// Desktop keyboard/mouse + auto-detected mobile floating virtual joystick & buttons

const hasTouch = ('ontouchstart' in window || navigator.maxTouchPoints > 0);
const isCoarsePointer = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
export const isMobile = isCoarsePointer || (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent));

export class Controls {
  constructor(canvas) {
    this.canvas = canvas;

    // Movement & look
    this.move = { x: 0, z: 0 };
    this.look = { dx: 0, dy: 0 };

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
    this._prevSwing = false;
    this._prevZip = false;
    this._prevRespawn = false;

    // Mobile joystick
    this._joyActive = false;
    this._joyTouchId = null;
    this._joyOrigin = { x: 0, y: 0 };
    this._joyRadius = 50;

    // Mobile look & buttons
    this._lookTouchId = null;
    this._lookLast = { x: 0, y: 0 };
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

  _initDesktop() {
    const legend = document.getElementById('controls-legend');
    if (legend) {
      legend.innerHTML =
        'WASD – Move &nbsp;|&nbsp; Mouse – Look &nbsp;|&nbsp; Space/Click – Jump & Swing &nbsp;|&nbsp; Shift – Web-Zip &nbsp;|&nbsp; C/RightClick – Dive &nbsp;|&nbsp; R – Respawn &nbsp;|&nbsp; H – Legend';
    }

    window.addEventListener('keydown', (e) => {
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
    });

    this.canvas.addEventListener('click', () => {
      if (!isMobile && !this._pointerLocked && this.canvas.requestPointerLock) {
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
      if (this._pointerLocked || this._mouseDragging) {
        this._lookAccum.dx += e.movementX;
        this._lookAccum.dy += e.movementY;
      }
    });

    this.canvas.addEventListener('mousedown', (e) => {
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
  }

  _initMobile(showImmediately) {
    if (showImmediately) {
      this._showMobileUI();
    }

    const joyZone = document.getElementById('joystick-zone');
    const joyBase = document.getElementById('joystick-base');
    const joyKnob = document.getElementById('joystick-knob');

    joyZone.addEventListener('touchstart', (e) => {
      this._showMobileUI();
      if (this._joyActive) return;
      const t = e.changedTouches[0];
      this._joyActive = true;
      this._joyTouchId = t.identifier;
      this._joyOrigin.x = t.clientX;
      this._joyOrigin.y = t.clientY;
      joyBase.style.display = 'block';
      joyKnob.style.display = 'block';
      joyBase.style.left = (t.clientX - 55) + 'px';
      joyBase.style.top = (t.clientY - 55) + 'px';
      joyKnob.style.left = (t.clientX - 22) + 'px';
      joyKnob.style.top = (t.clientY - 22) + 'px';
    }, { passive: true });

    joyZone.addEventListener('touchmove', (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === this._joyTouchId) {
          let dx = t.clientX - this._joyOrigin.x;
          let dy = t.clientY - this._joyOrigin.y;
          const dist = Math.hypot(dx, dy);
          if (dist > this._joyRadius) {
            dx = (dx / dist) * this._joyRadius;
            dy = (dy / dist) * this._joyRadius;
          }
          this.move.x = dx / this._joyRadius;
          this.move.z = -dy / this._joyRadius;
          joyKnob.style.left = (this._joyOrigin.x + dx - 22) + 'px';
          joyKnob.style.top = (this._joyOrigin.y + dy - 22) + 'px';
        }
      }
    }, { passive: true });

    const endJoy = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === this._joyTouchId) {
          this._joyActive = false;
          this._joyTouchId = null;
          this.move.x = 0;
          this.move.z = 0;
          joyBase.style.display = 'none';
          joyKnob.style.display = 'none';
        }
      }
    };
    joyZone.addEventListener('touchend', endJoy, { passive: true });
    joyZone.addEventListener('touchcancel', endJoy, { passive: true });

    this.canvas.addEventListener('touchstart', (e) => {
      this._showMobileUI();
      for (const t of e.changedTouches) {
        if (t.clientX > window.innerWidth * 0.4 && this._lookTouchId === null) {
          const el = document.elementFromPoint(t.clientX, t.clientY);
          if (el && (el.classList.contains('mobile-btn') || el.id === 'joystick-zone')) continue;
          this._lookTouchId = t.identifier;
          this._lookLast.x = t.clientX;
          this._lookLast.y = t.clientY;
        }
      }
    }, { passive: true });

    this.canvas.addEventListener('touchmove', (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === this._lookTouchId) {
          this._lookAccum.dx += (t.clientX - this._lookLast.x) * 2.2;
          this._lookAccum.dy += (t.clientY - this._lookLast.y) * 2.2;
          this._lookLast.x = t.clientX;
          this._lookLast.y = t.clientY;
        }
      }
    }, { passive: true });

    const endLook = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === this._lookTouchId) {
          this._lookTouchId = null;
        }
      }
    };
    this.canvas.addEventListener('touchend', endLook, { passive: true });
    this.canvas.addEventListener('touchcancel', endLook, { passive: true });

    this._mobileBtn('btn-swing', '_touchSwing');
    this._mobileBtn('btn-zip', '_touchZip');
    this._mobileBtn('btn-dive', '_touchDive');
  }

  _mobileBtn(id, prop) {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('touchstart', (e) => {
      e.preventDefault();
      this[prop] = true;
      el.classList.add('active');
    });
    el.addEventListener('touchend', (e) => {
      e.preventDefault();
      this[prop] = false;
      el.classList.remove('active');
    });
    el.addEventListener('touchcancel', () => {
      this[prop] = false;
      el.classList.remove('active');
    });
  }

  // ── Per-frame update ──────────────────────────────────────────────────────

  update() {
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

    this.look.dx = this._lookAccum.dx;
    this.look.dy = this._lookAccum.dy;
    this._lookAccum.dx = 0;
    this._lookAccum.dy = 0;
  }
}
