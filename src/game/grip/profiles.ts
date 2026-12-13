import defaults from './grips.json';
import { FINGERS, HANDS, type GripFile, type GripOverride, type HandPose, type ResolvedGrip, type WeaponGrip } from './types';

/**
 * The grip profiles in use. The shipped file is src/game/grip/grips.json; the dev-only Grip Editor edits this
 * store live and can write it back to that file.
 */
class GripStore {
  private file: GripFile = clone(defaults as unknown as GripFile);
  private cache = new Map<string, ResolvedGrip>();
  private listeners = new Set<() => void>();

  get data() { return this.file; }

  /** Replace everything (import / reset). */
  set(file: GripFile) {
    validate(file);
    this.file = clone(file);
    this.changed();
  }

  /** Call after editing `data` in place. */
  changed() {
    this.cache.clear();
    for (const l of this.listeners) l();
  }

  onChange(fn: () => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  /** The grip a character uses for a weapon: the weapon's base profile with that character's overrides. */
  resolve(character: string, weapon: string): ResolvedGrip {
    const key = `${character}/${weapon}`;
    let r = this.cache.get(key);
    if (r) return r;
    const base = this.file.weapons[weapon];
    if (!base) throw new Error(`no grip profile for weapon ${weapon}`);
    const ch = this.file.characters[character] ?? {};
    const merged = applyOverride(clone(base), ch.weapons?.[weapon]);
    r = { ...merged, palm: { right: ch.palm?.right ?? [0, 0, 0], left: ch.palm?.left ?? [0, 0, 0] } };
    this.cache.set(key, r);
    return r;
  }

  serialize() { return stringifyCompact(this.file); }
}

export const grips = new GripStore();

export function applyOverride(base: WeaponGrip, o: GripOverride | undefined): WeaponGrip {
  if (!o) return base;
  for (const h of HANDS) {
    if (o.sockets?.[h]) base.sockets[h] = clone(o.sockets[h]!);
    if (o.elbows?.[h]) base.elbows[h] = [...o.elbows[h]!];
    const f = o.fingers?.[h];
    if (f) for (const k of FINGERS) if (f[k]) base.fingers[h][k] = clone(f[k]!);
  }
  if (o.reload) base.reload = clone(o.reload);
  if (o.reloadFingers) for (const k of FINGERS) if (o.reloadFingers[k]) base.reloadFingers[k] = clone(o.reloadFingers[k]!);
  if (o.hold) base.hold = { ...base.hold, ...clone(o.hold) };
  if (o.fp) base.fp = { ...base.fp, ...clone(o.fp) };
  return base;
}

/** A neutral relaxed hand, used to fill gaps. */
export function relaxedHand(): HandPose {
  const j = (a: number): [number, number][] => [[a, 0], [a, 0], [a * 0.6, 0]];
  return { thumb: j(5), index: j(15), middle: j(15), ring: j(15), pinky: j(15) };
}

function validate(f: GripFile) {
  if (!f || f.version !== 1 || typeof f.weapons !== 'object') throw new Error('not a grip profile file (version 1)');
  for (const [id, w] of Object.entries(f.weapons)) {
    for (const h of HANDS) {
      const s = w.sockets?.[h];
      if (!s || s.pos?.length !== 3 || s.rot?.length !== 4) throw new Error(`${id}: bad ${h} socket`);
    }
    if (!w.hold || w.hold.dir?.length !== 3) throw new Error(`${id}: bad hold`);
    if (!w.fp || w.fp.right?.dir?.length !== 3 || w.fp.left?.dir?.length !== 3) throw new Error(`${id}: bad fp hold`);
  }
  f.characters ??= {};
}

function clone<T>(v: T): T { return JSON.parse(JSON.stringify(v)); }

/** JSON with number arrays kept on one line, so diffs of the profile file stay readable. */
export function stringifyCompact(v: unknown): string {
  const round = (x: unknown): unknown => typeof x === 'number' ? Math.round(x * 1e5) / 1e5
    : Array.isArray(x) ? x.map(round) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k, round(y)])) : x;
  const s = JSON.stringify(round(v), null, 2);
  // collapse arrays that hold only numbers (or arrays of numbers) onto one line
  return s.replace(/\[\s*((?:-?[\d.e+-]+|\[[^\][]*\])(?:\s*,\s*(?:-?[\d.e+-]+|\[[^\][]*\]))*)\s*\]/g, (_m, body: string) =>
    `[${body.replace(/\s+/g, ' ').replace(/\[ /g, '[').replace(/ \]/g, ']')}]`) + '\n';
}
