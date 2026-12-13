// Input profiles, key bindings and their settings, kept in localStorage.
// Profiles are picked by the player: browsers cannot reliably tell a trackpad from a mouse.

export type ProfileId = 'mouse' | 'trackpad' | 'touch';

export type Action =
  | 'forward' | 'back' | 'left' | 'right' | 'jump' | 'sprint'
  | 'fire' | 'aim' | 'reload' | 'nextWeapon' | 'weapon1' | 'weapon2' | 'weapon3'
  | 'flashlight' | 'view';

/** Up to two inputs per action: KeyboardEvent.code values, or 'Mouse0' (left / trackpad click) and 'Mouse2' (right / two-finger click). */
export type Bindings = Record<Action, [string | null, string | null]>;

export interface ProfileSettings {
  /** Look speed, horizontal and vertical (1 = the original mouse speed). */
  sensX: number;
  sensY: number;
  /** Look speed multiplier while aiming down sights. */
  adsSens: number;
  /** 0 = raw; 1 = about 40 ms of smoothing. Smoothing never drops movement, it only spreads it over a few frames. */
  smoothing: number;
  invertY: boolean;
  aimMode: 'hold' | 'toggle';
  sprintMode: 'hold' | 'toggle';
  /** Semi-automatic guns keep firing while the fire input is held. */
  autoFire: boolean;
  aimAssist: 'off' | 'balanced';
  /** Two-finger scroll / mouse wheel switches weapons. */
  scrollSwitch: boolean;
  /** Keep the operating system's pointer acceleration under pointer lock (good for trackpads, off = raw mouse counts). */
  osAcceleration: boolean;
  bindings: Bindings;
}

export const ACTIONS: { id: Action; label: string }[] = [
  { id: 'forward', label: 'Move forward' },
  { id: 'back', label: 'Move back' },
  { id: 'left', label: 'Strafe left' },
  { id: 'right', label: 'Strafe right' },
  { id: 'jump', label: 'Jump' },
  { id: 'sprint', label: 'Sprint' },
  { id: 'fire', label: 'Shoot' },
  { id: 'aim', label: 'Aim down sights' },
  { id: 'reload', label: 'Reload' },
  { id: 'nextWeapon', label: 'Next weapon' },
  { id: 'weapon1', label: 'Sidearm' },
  { id: 'weapon2', label: 'Shotgun' },
  { id: 'weapon3', label: 'Rifle' },
  { id: 'flashlight', label: 'Flashlight' },
  { id: 'view', label: 'First / third person' },
];

const MOVE: Pick<Bindings, 'forward' | 'back' | 'left' | 'right' | 'jump' | 'weapon1' | 'weapon2' | 'weapon3' | 'view'> = {
  forward: ['KeyW', 'ArrowUp'], back: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'],
  jump: ['Space', null], weapon1: ['Digit1', null], weapon2: ['Digit2', null], weapon3: ['Digit3', null], view: ['KeyV', null],
};

/** The original controls, unchanged. */
const MOUSE_DEFAULTS: ProfileSettings = {
  sensX: 1, sensY: 1, adsSens: 0.6, smoothing: 0, invertY: false,
  aimMode: 'hold', sprintMode: 'hold', autoFire: false, aimAssist: 'off', scrollSwitch: true, osAcceleration: false,
  bindings: {
    ...MOVE, sprint: ['ShiftLeft', 'ShiftRight'], fire: ['Mouse0', null], aim: ['Mouse2', null], reload: ['KeyR', null],
    nextWeapon: [null, null], flashlight: ['KeyF', null],
  },
};

/**
 * Trackpad: aim is a toggle on Q (holding a two-finger click while swiping is hard), shoot on a click or F,
 * sprint toggles, weapons switch on E (two-finger scrolling would switch by accident), flashlight moves to T.
 */
const TRACKPAD_DEFAULTS: ProfileSettings = {
  sensX: 1.2, sensY: 1.0, adsSens: 0.55, smoothing: 0.25, invertY: false,
  aimMode: 'toggle', sprintMode: 'toggle', autoFire: false, aimAssist: 'off', scrollSwitch: false, osAcceleration: true,
  bindings: {
    ...MOVE, sprint: ['ShiftLeft', 'ShiftRight'], fire: ['Mouse0', 'KeyF'], aim: ['KeyQ', 'Mouse2'], reload: ['KeyR', null],
    nextWeapon: ['KeyE', null], flashlight: ['KeyT', null],
  },
};

/** Touch keeps its on-screen buttons; only the look settings apply. */
const TOUCH_DEFAULTS: ProfileSettings = {
  ...MOUSE_DEFAULTS, aimMode: 'toggle', sprintMode: 'toggle', bindings: MOUSE_DEFAULTS.bindings,
};

export const DEFAULTS: Record<ProfileId, ProfileSettings> = { mouse: MOUSE_DEFAULTS, trackpad: TRACKPAD_DEFAULTS, touch: TOUCH_DEFAULTS };

export const PROFILE_LABELS: Record<ProfileId, { title: string; sub: string }> = {
  mouse: { title: 'Mouse & keyboard', sub: 'Raw mouse input, hold right-click to aim' },
  trackpad: { title: 'Trackpad & keyboard', sub: 'MacBook-friendly: Q aims, click or F shoots' },
  touch: { title: 'Touch', sub: 'On-screen stick and buttons' },
};

const KEY = 'lld.controls.v1';
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export interface ControlsState {
  /** null until the player has chosen. */
  profile: ProfileId | null;
  profiles: Record<ProfileId, ProfileSettings>;
  tutorialDone: boolean;
}

/** Settings store: one per game. Every change is saved at once. */
export class Controls {
  state: ControlsState;
  /** Called after any change (Input re-reads its settings). */
  onChange: () => void = () => {};

  constructor() {
    this.state = Controls.load();
  }

  static load(): ControlsState {
    const base: ControlsState = { profile: null, profiles: clone(DEFAULTS), tutorialDone: false };
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const s = JSON.parse(raw) as Partial<ControlsState>;
        if (s.profile && s.profile in DEFAULTS) base.profile = s.profile;
        base.tutorialDone = !!s.tutorialDone;
        for (const id of Object.keys(DEFAULTS) as ProfileId[]) {
          const saved = s.profiles?.[id];
          if (!saved) continue;
          // merge, so settings added in later versions get their defaults
          base.profiles[id] = { ...base.profiles[id], ...saved, bindings: { ...base.profiles[id].bindings, ...(saved.bindings ?? {}) } };
        }
      } else {
        // carry over the old pause-menu sensitivity
        const old = localStorage.getItem('lld.sens');
        if (old) base.profiles.mouse.sensX = base.profiles.mouse.sensY = +old || 1;
      }
    } catch { /* corrupt or blocked storage: defaults */ }
    return base;
  }

  save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.state)); } catch { /* private mode */ }
    this.onChange();
  }

  get chosen() { return this.state.profile !== null; }
  /** The active profile; before the player chooses, touch devices get touch and everything else gets the mouse controls. */
  profileOr(fallback: ProfileId): ProfileId { return this.state.profile ?? fallback; }
  settings(id: ProfileId) { return this.state.profiles[id]; }

  setProfile(id: ProfileId) { this.state.profile = id; this.save(); }

  set<K extends keyof ProfileSettings>(id: ProfileId, key: K, value: ProfileSettings[K]) {
    this.state.profiles[id][key] = value;
    this.save();
  }

  /** Bind `code` to `action` in slot 0 or 1; the same code is removed from any other action of the profile. */
  bind(id: ProfileId, action: Action, slot: 0 | 1, code: string | null) {
    const b = this.state.profiles[id].bindings;
    if (code) for (const a of Object.keys(b) as Action[]) b[a] = b[a].map((c) => (c === code ? null : c)) as [string | null, string | null];
    b[action][slot] = code;
    this.save();
  }

  resetProfile(id: ProfileId) {
    this.state.profiles[id] = clone(DEFAULTS[id]);
    this.save();
  }

  get suggestTrackpad() { return isMac(); }
}

/** Human label for a binding code. */
export function codeLabel(code: string | null): string {
  if (!code) return '—';
  const mac = isMac();
  const special: Record<string, string> = {
    Mouse0: mac ? 'Click' : 'Left click', Mouse1: 'Middle click', Mouse2: mac ? 'Two-finger click' : 'Right click',
    Space: 'Space', ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift', ControlLeft: 'Left Ctrl', ControlRight: 'Right Ctrl',
    AltLeft: mac ? 'Left Option' : 'Left Alt', AltRight: mac ? 'Right Option' : 'Right Alt', Tab: 'Tab', CapsLock: 'Caps Lock',
    Enter: 'Enter', Backspace: 'Backspace', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',',
    Period: '.', Slash: '/', Backslash: '\\',
  };
  if (special[code]) return special[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  return code;
}

/** Codes that can never be bound: Escape releases pointer lock in every browser, and Meta keys swallow key-up events on macOS. */
export const RESERVED = new Set(['Escape', 'MetaLeft', 'MetaRight', 'OSLeft', 'OSRight', 'F11', 'F12']);
