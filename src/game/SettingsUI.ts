import {
  ACTIONS, PROFILE_LABELS, RESERVED, codeLabel,
  type Action, type Controls, type ProfileId, type ProfileSettings,
} from './Controls';

export const ICONS: Record<ProfileId, string> = {
  mouse: '<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="13" y="5" width="22" height="38" rx="11" fill="none" stroke="currentColor" stroke-width="2.5"/><path d="M24 5v13" stroke="currentColor" stroke-width="2.5"/><rect x="22.5" y="10" width="3" height="5" rx="1.5" fill="currentColor"/></svg>',
  trackpad: '<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="5" y="9" width="38" height="28" rx="4" fill="none" stroke="currentColor" stroke-width="2.5"/><path d="M5 31h38" stroke="currentColor" stroke-width="2" opacity=".5"/><circle cx="21" cy="21" r="2.6" fill="currentColor"/><path d="M21 21l9-5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-dasharray="2 3"/><path d="M15 42h18" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>',
  touch: '<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="14" y="4" width="20" height="40" rx="4" fill="none" stroke="currentColor" stroke-width="2.5"/><circle cx="24" cy="38.5" r="1.8" fill="currentColor"/><circle cx="20" cy="18" r="5" fill="none" stroke="currentColor" stroke-width="2" opacity=".7"/><circle cx="20" cy="18" r="1.8" fill="currentColor"/></svg>',
};

type Slider = { key: 'sensX' | 'sensY' | 'adsSens' | 'smoothing'; label: string; min: number; max: number; step: number; fmt: (v: number) => string; hint: string };
const SLIDERS: Slider[] = [
  { key: 'sensX', label: 'Horizontal sensitivity', min: 0.1, max: 4, step: 0.05, fmt: (v) => v.toFixed(2), hint: 'How far the camera turns left and right' },
  { key: 'sensY', label: 'Vertical sensitivity', min: 0.1, max: 4, step: 0.05, fmt: (v) => v.toFixed(2), hint: 'How far it tilts up and down' },
  { key: 'adsSens', label: 'Aiming sensitivity', min: 0.2, max: 1.5, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%`, hint: 'Look speed while aiming down sights' },
  { key: 'smoothing', label: 'Camera smoothing', min: 0, max: 1, step: 0.05, fmt: (v) => (v < 0.01 ? 'Off' : `${Math.round(v * 40)} ms`), hint: 'Evens out small trackpad jitters. Lower = more direct' },
];

type Toggle = { key: keyof ProfileSettings; label: string; hint: string; on: unknown; off: unknown };
const SWITCHES: Toggle[] = [
  { key: 'invertY', label: 'Invert vertical look', hint: 'Push up to look down', on: true, off: false },
  { key: 'autoFire', label: 'Auto-fire', hint: 'Hold to keep firing with the sidearm and shotgun', on: true, off: false },
  { key: 'aimAssist', label: 'Aim assist (balanced)', hint: 'Slows your aim over a target and nudges it a little toward the chest while you turn or move', on: 'balanced', off: 'off' },
  { key: 'scrollSwitch', label: 'Scroll to switch weapons', hint: 'Mouse wheel or two-finger scroll', on: true, off: false },
  { key: 'osAcceleration', label: 'System pointer acceleration', hint: 'Fast swipes turn further. On for trackpads, off gives raw mouse input', on: true, off: false },
];

/** Which settings each profile shows. */
const SHOWN: Record<ProfileId, Set<string>> = {
  mouse: new Set(['sensX', 'sensY', 'adsSens', 'smoothing', 'invertY', 'aimMode', 'sprintMode', 'autoFire', 'aimAssist', 'scrollSwitch', 'osAcceleration', 'bindings', 'pad']),
  trackpad: new Set(['sensX', 'sensY', 'adsSens', 'smoothing', 'invertY', 'aimMode', 'sprintMode', 'autoFire', 'aimAssist', 'scrollSwitch', 'osAcceleration', 'bindings', 'pad']),
  touch: new Set(['sensX', 'sensY', 'adsSens', 'smoothing', 'invertY', 'autoFire', 'aimAssist']),
};

const LOOK_RAD_PER_PX = 0.0022;

/**
 * Controls & settings screen: profile cards, camera and combat settings, key bindings with
 * capture, and a test pad that uses the live settings under pointer lock.
 */
export class SettingsUI {
  private root: HTMLElement;
  /** The profile being edited (the active one when the screen opens). */
  private editing: ProfileId;
  private listening: { action: Action; slot: 0 | 1; el: HTMLElement } | null = null;
  private padUnlockT = 0;
  private padCentre: () => void = () => {};
  onClose: () => void = () => {};
  onTutorial: () => void = () => {};
  /** The active profile changed (mouse <-> trackpad take effect at once; touch needs a reload). */
  onProfile: (id: ProfileId) => void = () => {};

  constructor(private controls: Controls, private active: () => ProfileId, private touchCapable: boolean, private touchNow: boolean) {
    this.root = document.getElementById('controls')!;
    this.editing = active();
    this.build();
    window.addEventListener('keydown', (e) => this.onKey(e), true);
    window.addEventListener('mousedown', (e) => this.onMouse(e), true);
  }

  get open() { return !this.root.classList.contains('hidden'); }

  show() {
    this.editing = this.active();
    this.render();
    requestAnimationFrame(() => this.padCentre());
    this.root.querySelector<HTMLElement>('.set-card.on')?.focus({ preventScroll: true });
  }

  private build() {
    this.root.className = 'screen hidden settings-screen';
    this.root.innerHTML = `
      <div class="set-panel" role="dialog" aria-modal="true" aria-labelledby="set-title">
        <header class="set-head">
          <div>
            <h2 id="set-title">Controls</h2>
            <p class="set-sub">Pick how you play. Changes save as you make them.</p>
          </div>
          <button class="set-x secondary" data-act="close" aria-label="Close controls">Done</button>
        </header>
        <div class="set-profiles" role="radiogroup" aria-label="Input profile">
          ${(['mouse', 'trackpad', 'touch'] as ProfileId[]).map((id) => `
            <button class="set-card" role="radio" data-profile="${id}">
              <span class="set-ico">${ICONS[id]}</span>
              <span class="set-card-t">${PROFILE_LABELS[id].title}</span>
              <span class="set-card-s">${PROFILE_LABELS[id].sub}</span>
              <span class="set-badge">Active</span>
            </button>`).join('')}
        </div>
        <div class="set-note" role="status" aria-live="polite"></div>
        <div class="set-body">
          <section class="set-col" aria-labelledby="h-camera">
            <h3 id="h-camera">Camera</h3>
            ${SLIDERS.map((s) => `
              <div class="set-row set-slider" data-key="${s.key}">
                <label for="s-${s.key}"><span>${s.label}</span><output id="o-${s.key}"></output></label>
                <input id="s-${s.key}" type="range" min="${s.min}" max="${s.max}" step="${s.step}" aria-describedby="h-${s.key}" />
                <small id="h-${s.key}">${s.hint}</small>
              </div>`).join('')}
            <h3 id="h-combat">Combat</h3>
            ${this.segment('aimMode', 'Aim down sights', [['hold', 'Hold'], ['toggle', 'Toggle']])}
            ${this.segment('sprintMode', 'Sprint', [['hold', 'Hold'], ['toggle', 'Toggle']])}
            ${SWITCHES.map((t) => `
              <div class="set-row set-switch" data-key="${t.key}">
                <div><span class="set-lbl" id="l-${t.key}">${t.label}</span><small>${t.hint}</small></div>
                <button class="switch" role="switch" aria-labelledby="l-${t.key}" data-key="${t.key}"><i></i></button>
              </div>`).join('')}
          </section>
          <section class="set-col" aria-labelledby="h-binds">
            <div class="set-pad-wrap" data-key="pad">
              <h3>Test pad</h3>
              <div class="pad" tabindex="0" role="button" aria-label="Test pad: click to try your look settings, Escape to release">
                <div class="pad-grid"></div>
                <i class="pad-t" style="left:22%;top:34%"></i><i class="pad-t" style="left:70%;top:28%"></i><i class="pad-t" style="left:52%;top:70%"></i>
                <div class="pad-reticle"><i></i><i></i><i></i><i></i></div>
                <span class="pad-ads">ADS</span>
                <span class="pad-hint">Click to test · aim and shoot keys work · Esc to release</span>
              </div>
            </div>
            <div class="set-binds" data-key="bindings">
              <h3 id="h-binds">Key bindings</h3>
              <p class="set-small">Click a binding, then press a key or click. <kbd>Backspace</kbd> clears, <kbd>Esc</kbd> cancels.</p>
              <table class="bind-table"><tbody>
                ${ACTIONS.map((a) => `<tr><th scope="row">${a.label}</th>
                  <td><button class="bind" data-action="${a.id}" data-slot="0"></button></td>
                  <td><button class="bind" data-action="${a.id}" data-slot="1"></button></td></tr>`).join('')}
              </tbody></table>
            </div>
            <div class="set-touch-info">
              <h3>On-screen controls</h3>
              <p class="set-small">Left thumb moves (floating stick) · drag the right side to look · FIRE (drag on it to keep aiming) ·
                AIM toggles sights · R reloads · ⇄ switches weapon · ⤒ jumps · RUN sprints · ☀ flashlight · 👁 first/third person · II pause.</p>
            </div>
          </section>
        </div>
        <footer class="set-foot">
          <button class="secondary" data-act="reset">Reset profile</button>
          <span class="set-spacer"></span>
          <button class="secondary" data-act="tutorial">Training</button>
          <button data-act="close">Done</button>
        </footer>
      </div>`;

    const q = <T extends HTMLElement = HTMLElement>(s: string) => this.root.querySelector<T>(s)!;
    this.root.querySelectorAll<HTMLElement>('.set-card').forEach((c) => c.addEventListener('click', () => this.pickProfile(c.dataset.profile as ProfileId)));
    for (const s of SLIDERS) {
      const input = q<HTMLInputElement>(`#s-${s.key}`);
      input.addEventListener('input', () => { this.controls.set(this.editing, s.key, +input.value); this.paintSlider(s); });
    }
    this.root.querySelectorAll<HTMLElement>('.seg button').forEach((b) => b.addEventListener('click', () => {
      const key = b.parentElement!.dataset.key as 'aimMode' | 'sprintMode';
      this.controls.set(this.editing, key, b.dataset.val as 'hold' | 'toggle');
      this.render();
    }));
    this.root.querySelectorAll<HTMLElement>('.switch').forEach((b) => b.addEventListener('click', () => {
      const t = SWITCHES.find((x) => x.key === b.dataset.key)!;
      const cur = this.settings[t.key] === t.on;
      this.controls.set(this.editing, t.key, (cur ? t.off : t.on) as never);
      this.render();
    }));
    this.root.querySelectorAll<HTMLElement>('.bind').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      this.startListening(b.dataset.action as Action, +b.dataset.slot! as 0 | 1, b);
    }));
    this.root.querySelectorAll<HTMLElement>('[data-act="close"]').forEach((b) => b.addEventListener('click', () => this.close()));
    q('[data-act="reset"]').addEventListener('click', () => {
      this.controls.resetProfile(this.editing);
      this.note(`${PROFILE_LABELS[this.editing].title}: defaults restored.`);
      this.render();
    });
    q('[data-act="tutorial"]').addEventListener('click', () => this.onTutorial());
    this.setupPad(q('.pad'));
  }

  private segment(key: string, label: string, opts: [string, string][]) {
    return `<div class="set-row set-seg" data-key="${key}">
      <span class="set-lbl" id="l-${key}">${label}</span>
      <div class="seg" role="group" aria-labelledby="l-${key}" data-key="${key}">
        ${opts.map(([v, t]) => `<button data-val="${v}">${t}</button>`).join('')}
      </div></div>`;
  }

  private get settings() { return this.controls.settings(this.editing); }

  private pickProfile(id: ProfileId) {
    if (id === 'touch' && !this.touchCapable) {
      this.note('Touch controls need a touch screen.');
      return;
    }
    this.editing = id;
    this.controls.setProfile(id);
    this.onProfile(id);
    if ((id === 'touch') !== this.touchNow) {
      this.note(`${PROFILE_LABELS[id].title} needs a quick reload. <button class="set-reload" type="button">Reload now</button>`, true);
      this.root.querySelector('.set-reload')?.addEventListener('click', () => location.reload());
    } else {
      this.note(id === 'trackpad'
        ? 'Trackpad tips: glide one finger to look, <kbd>Q</kbd> aims, click or <kbd>F</kbd> shoots. Turn on Aim assist below if you want help.'
        : `${PROFILE_LABELS[id].title} active.`, true);
    }
    this.render();
  }

  private note(html: string, raw = false) {
    const n = this.root.querySelector('.set-note')!;
    if (raw) n.innerHTML = html; else n.textContent = html;
  }

  private paintSlider(s: Slider) {
    const input = this.root.querySelector<HTMLInputElement>(`#s-${s.key}`)!;
    const v = this.settings[s.key];
    input.value = String(v);
    input.style.setProperty('--k', `${((v - s.min) / (s.max - s.min)) * 100}%`);
    this.root.querySelector(`#o-${s.key}`)!.textContent = s.fmt(v);
  }

  private render() {
    const st = this.settings, active = this.active();
    this.root.querySelectorAll<HTMLElement>('.set-card').forEach((c) => {
      const id = c.dataset.profile as ProfileId;
      c.classList.toggle('on', id === this.editing);
      c.classList.toggle('active', id === active);
      c.setAttribute('aria-checked', String(id === this.editing));
      c.classList.toggle('disabled', id === 'touch' && !this.touchCapable);
    });
    const shown = SHOWN[this.editing];
    this.root.querySelectorAll<HTMLElement>('[data-key]').forEach((el) => {
      if (el.matches('.set-row, .set-pad-wrap, .set-binds')) el.classList.toggle('hidden', !shown.has(el.dataset.key!));
    });
    this.root.querySelector('.set-touch-info')!.classList.toggle('hidden', this.editing !== 'touch');
    for (const s of SLIDERS) this.paintSlider(s);
    this.root.querySelectorAll<HTMLElement>('.seg').forEach((g) => {
      const v = st[g.dataset.key as 'aimMode' | 'sprintMode'];
      g.querySelectorAll<HTMLElement>('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.val === v)));
    });
    this.root.querySelectorAll<HTMLElement>('.switch').forEach((b) => {
      const t = SWITCHES.find((x) => x.key === b.dataset.key)!;
      b.setAttribute('aria-checked', String(st[t.key] === t.on));
    });
    this.root.querySelectorAll<HTMLElement>('.bind').forEach((b) => {
      const code = st.bindings[b.dataset.action as Action][+b.dataset.slot! as 0 | 1];
      b.textContent = codeLabel(code);
      b.classList.toggle('empty', !code);
      b.setAttribute('aria-label', `${ACTIONS.find((a) => a.id === b.dataset.action)!.label}, ${b.dataset.slot === '0' ? 'primary' : 'secondary'}: ${code ? codeLabel(code) : 'unbound'}. Press to change.`);
    });
  }

  private close() {
    this.stopListening();
    if (document.pointerLockElement && this.root.contains(document.pointerLockElement)) document.exitPointerLock();
    this.onClose();
  }

  // ------------------------------------------------------------ rebinding
  private startListening(action: Action, slot: 0 | 1, el: HTMLElement) {
    this.stopListening();
    this.listening = { action, slot, el };
    el.classList.add('listening');
    el.textContent = 'Press a key…';
  }

  private stopListening() {
    if (!this.listening) return;
    this.listening.el.classList.remove('listening');
    this.listening = null;
    this.render();
  }

  private commit(code: string | null) {
    const l = this.listening!;
    const b = this.settings.bindings;
    const prev = code ? (Object.keys(b) as Action[]).find((a) => a !== l.action && b[a].includes(code)) : undefined;
    this.controls.bind(this.editing, l.action, l.slot, code);
    const label = ACTIONS.find((a) => a.id === l.action)!.label;
    if (prev) this.note(`${codeLabel(code)} moved from ${ACTIONS.find((a) => a.id === prev)!.label} to ${label}.`);
    else this.note(code ? `${label}: ${codeLabel(code)}.` : `${label}: cleared.`);
    const el = l.el;
    this.stopListening();
    el.focus({ preventScroll: true });
  }

  private onKey(e: KeyboardEvent) {
    if (!this.open) return;
    if (this.listening) {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') { this.stopListening(); return; }
      if (e.code === 'Backspace' || e.code === 'Delete') { this.commit(null); return; }
      if (RESERVED.has(e.code) || e.metaKey) { this.note(`${e.key} is reserved by the browser or system.`); return; }
      this.commit(e.code);
      return;
    }
    // Esc closes the screen, unless it just released the test pad
    if (e.code === 'Escape' && performance.now() - this.padUnlockT > 400 && !document.pointerLockElement) {
      e.preventDefault();
      this.close();
    }
  }

  private onMouse(e: MouseEvent) {
    if (!this.open || !this.listening) return;
    // a click while listening binds that button; swallow it so nothing else reacts
    e.preventDefault();
    e.stopPropagation();
    const swallow = (ev: Event) => { ev.preventDefault(); ev.stopPropagation(); };
    window.addEventListener('click', swallow, { capture: true, once: true });
    window.addEventListener('contextmenu', swallow, { capture: true, once: true });
    this.commit(`Mouse${e.button}`);
  }

  // ------------------------------------------------------------ test pad
  private setupPad(pad: HTMLElement) {
    const ret = pad.querySelector<HTMLElement>('.pad-reticle')!;
    const targets = Array.from(pad.querySelectorAll<HTMLElement>('.pad-t'));
    let x = 0, y = 0, pendX = 0, pendY = 0, ads = false, last = 0, raf = 0;
    const locked = () => document.pointerLockElement === pad;
    const centre = () => { x = pad.clientWidth / 2; y = pad.clientHeight / 2; place(); };
    const place = () => { ret.style.transform = `translate(${x}px, ${y}px)`; };
    const bound = (a: Action, code: string) => this.settings.bindings[a].includes(code);

    pad.addEventListener('click', async () => {
      if (locked()) return;
      const el = pad as HTMLElement & { requestPointerLock: (o?: object) => Promise<void> | void };
      try { await el.requestPointerLock(this.settings.osAcceleration ? undefined : { unadjustedMovement: true }); }
      catch { try { await el.requestPointerLock(); } catch { this.note('The browser did not capture the pointer. Click the pad again.'); } }
    });
    pad.addEventListener('keydown', (e) => { if (e.code === 'Enter' || e.code === 'Space') { e.preventDefault(); pad.click(); } });
    document.addEventListener('pointerlockchange', () => {
      const on = locked();
      pad.classList.toggle('live', on);
      if (on) { centre(); ads = false; pendX = pendY = 0; last = performance.now(); raf = requestAnimationFrame(tick); }
      else if (raf) { cancelAnimationFrame(raf); raf = 0; this.padUnlockT = performance.now(); pad.classList.remove('ads'); }
    });
    document.addEventListener('mousemove', (e) => { if (locked()) { pendX += e.movementX; pendY += e.movementY; } });
    const action = (code: string, down: boolean) => {
      if (!locked()) return;
      const st = this.settings;
      if (bound('aim', code)) {
        if (st.aimMode === 'toggle') { if (down) ads = !ads; } else ads = down;
        pad.classList.toggle('ads', ads);
      }
      if (down && bound('fire', code)) {
        // a hit lights the target under the reticle
        const r = ret.getBoundingClientRect(), cx = r.left, cy = r.top;
        ret.classList.remove('shot'); void ret.offsetWidth; ret.classList.add('shot');
        for (const t of targets) {
          const b = t.getBoundingClientRect();
          if (Math.hypot(cx - (b.left + b.width / 2), cy - (b.top + b.height / 2)) < b.width * 0.7) {
            t.classList.remove('hit'); void t.offsetWidth; t.classList.add('hit');
          }
        }
      }
    };
    document.addEventListener('keydown', (e) => { if (!e.repeat && locked()) { e.preventDefault(); action(e.code, true); } });
    document.addEventListener('keyup', (e) => action(e.code, false));
    document.addEventListener('mousedown', (e) => { if (locked()) action(`Mouse${e.button}`, true); });
    document.addEventListener('mouseup', (e) => action(`Mouse${e.button}`, false));

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const st = this.settings;
      let tx = pendX, ty = pendY;
      if (st.smoothing > 0.001) { const k = 1 - Math.exp(-dt / (st.smoothing * 0.04)); tx *= k; ty *= k; }
      pendX -= tx; pendY -= ty;
      // one pad width = about a 70° field of view, like the game camera
      const pxPerRad = pad.clientWidth / 1.22;
      const m = ads ? st.adsSens : 1;
      x += tx * LOOK_RAD_PER_PX * st.sensX * m * pxPerRad;
      y += ty * LOOK_RAD_PER_PX * st.sensY * m * pxPerRad * (st.invertY ? -1 : 1);
      x = Math.max(0, Math.min(pad.clientWidth, x));
      y = Math.max(0, Math.min(pad.clientHeight, y));
      place();
      raf = requestAnimationFrame(tick);
    };
    this.padCentre = centre;
  }
}
