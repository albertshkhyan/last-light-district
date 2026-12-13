import { DEFAULTS, RESERVED, type Action, type ProfileId, type ProfileSettings } from './Controls';

/** Radians of turn per pixel of pointer movement at sensitivity 1 (the original mouse speed). */
const LOOK_RAD_PER_PX = 0.0022;
/** Smoothing 1 = this time constant. */
const MAX_SMOOTH_S = 0.04;

/**
 * Keyboard, mouse/trackpad (pointer lock) and touch state, read through the active profile's bindings.
 * Touch and the dev QA hooks may also set `fire`, `aim`, `stickX/Y`, `mouseDX/DY` and `keys` directly.
 */
export class Input {
  /** Held inputs: KeyboardEvent.code values plus 'Mouse0'/'Mouse1'/'Mouse2'. */
  readonly keys = new Set<string>();
  private pressed = new Set<string>();
  private tapped = new Set<Action>();
  /** Raw look movement since the last frame, in pixels (pointer lock or touch drag). */
  mouseDX = 0;
  mouseDY = 0;
  /** Look movement waiting to be applied (camera smoothing spreads it over a few frames, never drops it). */
  private pendX = 0;
  private pendY = 0;
  wheel = 0;
  private wheelAcc = 0;
  private wheelT = -1e9;
  private wheelLast = -1e9;
  /** Direct fire/aim flags (touch buttons, QA). Keyboard and mouse go through the bindings. */
  fire = false;
  firePressed = false;
  aim = false;
  locked = false;
  /** Analog movement from the touch joystick, -1..1 (forward is +y). */
  stickX = 0;
  stickY = 0;
  /** Touch sprint toggle (auto-off when the stick is released). */
  sprintToggle = false;
  /** True while a touch game is running (stands in for pointer lock). */
  touchActive = false;

  profile: ProfileId = 'mouse';
  settings: ProfileSettings = DEFAULTS.mouse;
  private aimLatch = false;
  private sprintLatch = false;
  /** Result of this frame's update(): aiming and sprinting wishes. */
  wantAim = false;
  wantSprint = false;

  onLockChange: (locked: boolean) => void = () => {};
  /** The browser refused pointer lock (too soon after Esc, no user gesture, unsupported). */
  onLockError: () => void = () => {};

  constructor(private target: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      // macOS sends no key-up for keys released while Cmd is held: forget everything around a Cmd press
      if (e.key === 'Meta' || e.metaKey) { this.releaseAll(); return; }
      if (e.repeat) { if (this.locked && this.isBound(e.code)) e.preventDefault(); return; }
      this.keys.add(e.code);
      this.pressed.add(e.code);
      if (this.locked && (this.isBound(e.code) || e.code === 'Space' || e.code === 'Tab')) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => {
      if (e.key === 'Meta') { this.releaseAll(); return; }
      this.keys.delete(e.code);
    });
    window.addEventListener('blur', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.releaseAll(); });

    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });
    document.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      const code = `Mouse${e.button}`;
      this.keys.add(code);
      this.pressed.add(code);
      e.preventDefault();
    });
    document.addEventListener('mouseup', (e) => this.keys.delete(`Mouse${e.button}`));
    document.addEventListener('contextmenu', (e) => e.preventDefault());

    // In play: no page scroll, no pinch zoom (ctrl+wheel), no two-finger swipe navigation.
    window.addEventListener('wheel', (e) => {
      if (!this.locked) return;
      e.preventDefault();
      if (e.ctrlKey) return; // trackpad pinch
      this.onWheel(e);
    }, { passive: false });
    for (const g of ['gesturestart', 'gesturechange', 'gestureend']) {
      // Safari's trackpad pinch/rotate gestures
      document.addEventListener(g, (e) => { if (this.locked) e.preventDefault(); }, { passive: false } as AddEventListenerOptions);
    }

    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.target;
      if (!this.locked) this.releaseAll();
      this.onLockChange(this.locked);
    });
    document.addEventListener('pointerlockerror', () => this.onLockError());
  }

  /** Use a profile's settings and bindings. */
  configure(profile: ProfileId, settings: ProfileSettings) {
    this.profile = profile;
    this.settings = settings;
  }

  async lock() {
    const el = this.target as HTMLElement & { requestPointerLock: (o?: object) => Promise<void> | void };
    if (!el.requestPointerLock) { this.onLockError(); return; }
    // raw counts for mice; keep the OS acceleration for trackpads (a fast swipe should turn further)
    const raw = !this.settings.osAcceleration;
    try {
      await el.requestPointerLock(raw ? { unadjustedMovement: true } : undefined);
    } catch {
      if (!raw) { this.onLockError(); return; }
      // unadjustedMovement is not supported everywhere
      try { await el.requestPointerLock(); } catch { this.onLockError(); }
    }
  }

  unlock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  /** Let go of every key and button, and clear latched toggles (focus lost, lock lost, pause). */
  releaseAll() {
    this.keys.clear();
    this.fire = false;
    this.aim = false;
    this.aimLatch = false;
    this.sprintLatch = false;
    this.pendX = this.pendY = 0;
    this.wheelAcc = 0;
  }

  private onWheel(e: WheelEvent) {
    if (!this.settings.scrollSwitch) return;
    if (this.profile !== 'trackpad') { this.wheel += Math.sign(e.deltaY); return; }
    // trackpads send a stream of small deltas plus momentum: one switch per deliberate swipe
    const now = performance.now();
    if (now - this.wheelLast > 250) this.wheelAcc = 0; // a pause starts a new swipe
    this.wheelLast = now;
    this.wheelAcc += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    if (Math.abs(this.wheelAcc) > 60 && now - this.wheelT > 350) {
      this.wheel += Math.sign(this.wheelAcc);
      this.wheelAcc = 0;
      this.wheelT = now;
    }
  }

  private isBound(code: string) {
    const b = this.settings.bindings;
    for (const a in b) if (b[a as Action][0] === code || b[a as Action][1] === code) return true;
    return false;
  }

  down(code: string) { return this.keys.has(code); }
  /** True once per key press. */
  hit(code: string) { return this.pressed.has(code); }

  /** An action is held. */
  held(a: Action) {
    const [p, s] = this.settings.bindings[a];
    return (p !== null && this.keys.has(p)) || (s !== null && this.keys.has(s));
  }

  /** An action was pressed this frame (keyboard, mouse or a touch button). */
  act(a: Action) {
    if (this.tapped.has(a)) return true;
    const [p, s] = this.settings.bindings[a];
    return (p !== null && this.pressed.has(p)) || (s !== null && this.pressed.has(s));
  }

  /** Simulate a key press for one frame. */
  tap(code: string) { this.pressed.add(code); }
  /** Simulate an action press for one frame (touch buttons). */
  tapAction(a: Action) { this.tapped.add(a); }

  get fireHeld() { return this.fire || this.held('fire'); }
  get firePressedNow() { return this.firePressed || this.act('fire'); }
  get autoFire() { return this.settings.autoFire; }

  /** Forward (f) and strafe (s) movement from keys and the touch stick. */
  moveAxis() {
    let f = (this.held('forward') ? 1 : 0) - (this.held('back') ? 1 : 0) + this.stickY;
    let s = (this.held('right') ? 1 : 0) - (this.held('left') ? 1 : 0) + this.stickX;
    f = Math.max(-1, Math.min(1, f));
    s = Math.max(-1, Math.min(1, s));
    return { f, s };
  }

  /** Call once per frame in play, before the player and weapons: resolves hold/toggle aim and sprint. */
  update() {
    const st = this.settings;
    if (st.aimMode === 'toggle') {
      if (this.act('aim')) { this.aimLatch = !this.aimLatch; if (this.aimLatch) this.sprintLatch = false; }
    } else this.aimLatch = false;
    if (st.sprintMode === 'toggle') {
      if (this.act('sprint')) { this.sprintLatch = !this.sprintLatch; if (this.sprintLatch) this.aimLatch = false; }
      // stops when you stop running forward
      if (this.sprintLatch && this.moveAxis().f < 0.3) this.sprintLatch = false;
    } else this.sprintLatch = false;
    this.wantAim = this.aim || this.aimLatch || (st.aimMode === 'hold' && this.held('aim'));
    this.wantSprint = this.sprintToggle || this.sprintLatch || (st.sprintMode === 'hold' && this.held('sprint'));
  }

  /** Cancel a latched aim (e.g. the weapon went away). */
  dropAim() { this.aimLatch = false; }

  /**
   * This frame's camera turn in radians, from pointer/touch movement with smoothing, sensitivity,
   * ADS sensitivity and invert Y applied. Also returns the unsmoothed size of the input, for aim assist.
   */
  look(dt: number, aiming: boolean) {
    const st = this.settings;
    this.pendX += this.mouseDX;
    this.pendY += this.mouseDY;
    let tx = this.pendX, ty = this.pendY;
    if (st.smoothing > 0.001 && dt > 0) {
      // exponential approach: total turn is exactly the input, spread over ~tau
      const k = 1 - Math.exp(-dt / (st.smoothing * MAX_SMOOTH_S));
      tx *= k; ty *= k;
    }
    this.pendX -= tx; this.pendY -= ty;
    if (Math.abs(this.pendX) < 0.01) this.pendX = 0;
    if (Math.abs(this.pendY) < 0.01) this.pendY = 0;
    const ads = aiming ? st.adsSens : 1;
    const yaw = -tx * LOOK_RAD_PER_PX * st.sensX * ads;
    const pitch = -ty * LOOK_RAD_PER_PX * st.sensY * ads * (st.invertY ? -1 : 1);
    const raw = Math.hypot(this.mouseDX * st.sensX, this.mouseDY * st.sensY) * LOOK_RAD_PER_PX * ads;
    return { yaw, pitch, raw };
  }

  /** True when the game should take input: pointer locked on desktop, or a touch session. */
  get active() { return this.locked || this.touchActive; }

  /** Call at the end of each frame. */
  endFrame() {
    this.pressed.clear();
    this.tapped.clear();
    this.mouseDX = this.mouseDY = 0;
    this.wheel = 0;
    this.firePressed = false;
  }
}

/** Make sure no reserved key ends up in a binding (used by the settings screen). */
export const isBindable = (code: string) => !RESERVED.has(code);
