import { Input } from './Input';

/** True on phones/tablets (coarse primary pointer with touch). */
export const isTouchDevice = () =>
  ('ontouchstart' in window || navigator.maxTouchPoints > 0) && window.matchMedia('(pointer: coarse)').matches;

const LOOK_SPEED = 2.2; // touch pixels -> "mouse" pixels
const STICK_RADIUS = 56;

/**
 * On-screen controls: a floating joystick on the left half, drag-to-look on the right half,
 * and buttons. Dragging on the fire button also looks around, so you can shoot and aim with one thumb.
 */
export class TouchControls {
  private root: HTMLDivElement;
  private stickBase: HTMLDivElement;
  private stickKnob: HTMLDivElement;
  private stickId: number | null = null;
  private stickOrigin = { x: 0, y: 0 };
  /** Touch id -> last position, for touches that turn the camera. */
  private lookers = new Map<number, { x: number; y: number }>();
  private aimBtn!: HTMLElement;
  private sprintBtn!: HTMLElement;

  onPause: () => void = () => {};

  constructor(private input: Input) {
    this.root = document.createElement('div');
    this.root.id = 'touch';
    this.root.className = 'hidden';
    this.root.innerHTML = `
      <div class="t-zone t-left"></div>
      <div class="t-zone t-right"></div>
      <div class="t-stick hidden"><div class="t-knob"></div></div>
      <button class="t-btn t-fire" data-act="fire">FIRE</button>
      <button class="t-btn t-aim" data-act="aim">AIM</button>
      <button class="t-btn t-reload" data-act="reload">R</button>
      <button class="t-btn t-swap" data-act="swap">⇄</button>
      <button class="t-btn t-jump" data-act="jump">⤒</button>
      <button class="t-btn t-sprint" data-act="sprint">RUN</button>
      <button class="t-btn t-light" data-act="light">☀</button>
      <button class="t-btn t-view" data-act="view">👁</button>
      <button class="t-btn t-pause" data-act="pause">II</button>`;
    document.body.appendChild(this.root);
    this.stickBase = this.root.querySelector('.t-stick')!;
    this.stickKnob = this.root.querySelector('.t-knob')!;
    this.aimBtn = this.root.querySelector('.t-aim')!;
    this.sprintBtn = this.root.querySelector('.t-sprint')!;

    const left = this.root.querySelector<HTMLElement>('.t-left')!;
    const right = this.root.querySelector<HTMLElement>('.t-right')!;
    left.addEventListener('touchstart', (e) => this.stickStart(e), { passive: false });
    right.addEventListener('touchstart', (e) => this.lookStart(e), { passive: false });
    window.addEventListener('touchmove', (e) => this.move(e), { passive: false });
    window.addEventListener('touchend', (e) => this.end(e));
    window.addEventListener('touchcancel', (e) => this.end(e));

    this.root.querySelectorAll<HTMLElement>('.t-btn').forEach((b) => {
      b.addEventListener('touchstart', (e) => { e.preventDefault(); e.stopPropagation(); this.press(b, e); }, { passive: false });
      b.addEventListener('touchend', (e) => { e.preventDefault(); this.release(b); });
      b.addEventListener('touchcancel', () => this.release(b));
    });
  }

  show(v: boolean) {
    this.root.classList.toggle('hidden', !v);
    document.body.classList.toggle('touch-mode', v);
    if (!v) this.reset();
  }

  reset() {
    const i = this.input;
    i.stickX = i.stickY = 0;
    i.fire = i.aim = i.sprintToggle = false;
    this.stickId = null;
    this.lookers.clear();
    this.stickBase.classList.add('hidden');
    this.aimBtn.classList.remove('on');
    this.sprintBtn.classList.remove('on');
  }

  private press(b: HTMLElement, e: TouchEvent) {
    const i = this.input;
    b.classList.add('down');
    switch (b.dataset.act) {
      case 'fire': {
        i.fire = true; i.firePressed = true;
        const t = e.changedTouches[0];
        this.lookers.set(t.identifier, { x: t.clientX, y: t.clientY });
        break;
      }
      case 'aim': i.aim = !i.aim; this.aimBtn.classList.toggle('on', i.aim); break;
      case 'reload': i.tapAction('reload'); break;
      case 'swap': i.wheel += 1; break;
      case 'jump': i.tapAction('jump'); break;
      case 'light': i.tapAction('flashlight'); break;
      case 'view': i.tapAction('view'); break;
      case 'sprint': i.sprintToggle = !i.sprintToggle; this.sprintBtn.classList.toggle('on', i.sprintToggle); break;
      case 'pause': this.onPause(); break;
    }
  }

  private release(b: HTMLElement) {
    b.classList.remove('down');
    if (b.dataset.act === 'fire') this.input.fire = false;
  }

  private stickStart(e: TouchEvent) {
    e.preventDefault();
    if (this.stickId !== null) return;
    const t = e.changedTouches[0];
    this.stickId = t.identifier;
    this.stickOrigin = { x: t.clientX, y: t.clientY };
    this.stickBase.style.left = `${t.clientX}px`;
    this.stickBase.style.top = `${t.clientY}px`;
    this.stickKnob.style.transform = 'translate(-50%, -50%)';
    this.stickBase.classList.remove('hidden');
  }

  private lookStart(e: TouchEvent) {
    e.preventDefault();
    for (const t of Array.from(e.changedTouches)) this.lookers.set(t.identifier, { x: t.clientX, y: t.clientY });
  }

  private move(e: TouchEvent) {
    if (!this.input.touchActive) return;
    e.preventDefault();
    for (const t of Array.from(e.changedTouches)) {
      if (t.identifier === this.stickId) {
        let dx = t.clientX - this.stickOrigin.x, dy = t.clientY - this.stickOrigin.y;
        const d = Math.hypot(dx, dy);
        if (d > STICK_RADIUS) { dx *= STICK_RADIUS / d; dy *= STICK_RADIUS / d; }
        this.stickKnob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
        // small dead zone so a resting thumb doesn't drift
        const dead = d < 6;
        this.input.stickX = dead ? 0 : dx / STICK_RADIUS;
        this.input.stickY = dead ? 0 : -dy / STICK_RADIUS;
        continue;
      }
      const last = this.lookers.get(t.identifier);
      if (last) {
        this.input.mouseDX += (t.clientX - last.x) * LOOK_SPEED;
        this.input.mouseDY += (t.clientY - last.y) * LOOK_SPEED;
        last.x = t.clientX; last.y = t.clientY;
      }
    }
  }

  private end(e: TouchEvent) {
    for (const t of Array.from(e.changedTouches)) {
      if (t.identifier === this.stickId) {
        this.stickId = null;
        this.input.stickX = this.input.stickY = 0;
        this.input.sprintToggle = false;
        this.sprintBtn.classList.remove('on');
        this.stickBase.classList.add('hidden');
      }
      this.lookers.delete(t.identifier);
    }
  }
}
