// Development-only helpers for visual QA from the browser console (window.__qa). Not included in production builds.
import * as THREE from 'three';
import type { WeaponId } from '../game/config';
import { grips } from '../game/grip/profiles';
import { SURVIVORS } from '../game/survivors';
import { autoWrap, fitThumb, penetration, weaponMeshes, type FitTarget } from './gripFit';

type AnyGame = Record<string, any>;
export type QaView = 'game' | 'front' | 'side' | 'left' | 'top' | 'back' | 'hands';

export function installQa(game: AnyGame) {
  const g = game;
  const cam = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.01, 100);
  let view: QaView = 'game';
  let dist = 1;
  const orig = g.renderer.render.bind(g.renderer);

  /** Where to look: the gun in first person, the gun on the body in third person. */
  /** Optional focus point in the weapon's own space (e.g. its grip), instead of the default framing. */
  let focusLocal: THREE.Vector3 | null = null;
  const focus = () => {
    if (focusLocal) return (g.thirdPerson ? g.body.gun : g.weapons.slot.group).localToWorld(focusLocal.clone());
    if (g.thirdPerson) return g.body.muzzleWorld(new THREE.Vector3()).lerp(g.body.root.getWorldPosition(new THREE.Vector3()).setY(1.35), 0.5);
    return g.weapons.slot.group.getWorldPosition(new THREE.Vector3());
  };
  const frame = () => {
    const tps = g.thirdPerson;
    const c = focus();
    // offsets in the player's facing frame: -Z forward, +X right
    const yaw = tps ? g.player.yaw : 0;
    const d = dist * (tps ? 1.1 : 0.75);
    const offs: Record<Exclude<QaView, 'game'>, [number, number, number]> = {
      front: [-0.15, 0.05, -1], side: [1, 0.05, 0], left: [-1, 0.05, 0], top: [0.05, 1, 0.08], back: [0.35, 0.25, 1], hands: [0.55, -0.35, -0.75],
    };
    const o = new THREE.Vector3(...offs[view as Exclude<QaView, 'game'>]).normalize().multiplyScalar(d).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    cam.position.copy(c).add(o);
    cam.up.set(0, 1, 0);
    if (view === 'top') cam.up.set(0, 0, -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    cam.lookAt(c);
    cam.aspect = innerWidth / innerHeight;
    cam.updateProjectionMatrix();
  };
  g.renderer.render = (scene: THREE.Scene, c: THREE.Camera) => {
    if (view === 'game') return orig(scene, c);
    const viewmodel = scene === g.weapons.scene;
    if (g.thirdPerson ? viewmodel : !viewmodel) return; // draw only the scene that holds the hands
    if (!viewmodel) g.renderer.clear();
    frame();
    const bg = scene.background;
    if (viewmodel) { g.renderer.setClearColor(0x30343c, 1); g.renderer.clear(); }
    orig(scene, cam);
    scene.background = bg;
  };

  const fill = new THREE.HemisphereLight(0xffffff, 0x606060, 0);
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const qa = {
    /** Become a survivor (by id) for the next run, as the select screen would. */
    async survivor(id: string) {
      const def = SURVIVORS.find((s) => s.id === id);
      if (!def) throw new Error(`no survivor ${id}; have ${SURVIVORS.map((s) => s.id).join(', ')}`);
      g.survivor = def;
      await g.body.setSurvivor(g.survivors, def);
      g.applySurvivor();
      return def.name;
    },
    /** Start a run with no zombies and god mode. */
    async start(tps = false, survivor?: string) {
      while (g.state !== 'menu') await wait(200);
      await qa.survivor(survivor ?? g.survivor.id);
      g.startGame();
      g.hud.bannerT = 0.01;
      g.zombies.spawn = () => null;
      g.player.health = 1e9;
      g.weapons.unlockForWave(99);
      g.setView(tps);
      await wait(300);
    },
    async weapon(id: WeaponId) { g.weapons.select(id); await wait(700); },
    /** `cut`: clip away everything nearer than (camera distance - cut), to look through the torso at a hand. */
    async view(v: QaView, distance = 1, at?: number[], cut?: number) {
      view = v; dist = distance; focusLocal = at ? new THREE.Vector3(...at) : null;
      cam.near = cut ? Math.max(0.01, distance * (g.thirdPerson ? 1.1 : 0.75) - cut) : 0.01;
      await wait(150);
    },
    tps(on: boolean) { g.setView(on); },
    /** Hold keys (e.g. ['KeyW']) or mouse buttons for a moment of movement. */
    async hold(keys: string[], ms: number) {
      g.input.locked = true;
      for (const k of keys) g.input.keys.add(k);
      await wait(ms);
      for (const k of keys) g.input.keys.delete(k);
    },
    aim(on: boolean) { g.input.aim = on; },
    async fire(n = 1, gap = 120) {
      for (let i = 0; i < n; i++) { g.input.fire = true; g.input.firePressed = true; await wait(40); g.input.fire = false; await wait(gap); }
    },
    reload() { g.input.tap('KeyR'); },
    debug(on: boolean) { g.gripDebug?.setVisible(on); },
    grips,
    /** Start, debug overlay on, HUD hidden: a clean stage for screenshots. */
    async setup(tps = false) {
      await qa.start(tps);
      qa.debug(true);
      document.querySelectorAll<HTMLElement>('#hud, .hud, #banner').forEach((e) => { e.style.visibility = 'hidden'; });
    },
    /** A socket rotation from the palm's finger direction X and palm normal Z (weapon space). */
    sock(X: number[], Z: number[]) {
      const x = new THREE.Vector3(...X).normalize();
      const z = new THREE.Vector3(...Z);
      z.addScaledVector(x, -z.dot(x)).normalize();
      const y = new THREE.Vector3().crossVectors(z, x);
      return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)).toArray().map((v) => +v.toFixed(5)) as [number, number, number, number];
    },
    /** Weapon-space positions of a hand's joints (for checking contact against the weapon's measurements). */
    joints(hand: 'right' | 'left') {
      const tps = g.thirdPerson, rig = tps ? g.body.rig : g.weapons.handRig, w = tps ? g.body.gun : g.weapons.slot.group;
      const p = (o: THREE.Object3D) => w.worldToLocal(o.getWorldPosition(new THREE.Vector3())).toArray().map((v: number) => +v.toFixed(3)).join(',');
      const a = rig.arms[hand];
      return { wrist: p(a.wrist), ...Object.fromEntries(Object.entries(a.fingers).map(([f, js]) => [f, (js as { bone: THREE.Object3D }[]).map((j) => p(j.bone)).join(' | ')])) };
    },
    /** The fitting target for the current view (first or third person), with the profile being edited. */
    /**
     * The finger poses being fitted: the weapon's base profile in first person, the survivor's own override in third
     * person (created from the base on first use), so each character keeps hands that fit its proportions.
     */
    fingers(id: string): Record<'right' | 'left', Record<string, [number, number][]>> {
      if (!g.thirdPerson) return grips.data.weapons[id].fingers as never;
      const ch = (grips.data.characters[g.body.gripId] ??= {});
      const w = ((ch.weapons ??= {})[id] ??= {});
      if (!w.fingers?.right || !w.fingers?.left) w.fingers = JSON.parse(JSON.stringify(grips.data.weapons[id].fingers));
      return w.fingers as Record<'right' | 'left', Record<string, [number, number][]>>;
    },
    fitTarget(): FitTarget {
      const tps = g.thirdPerson;
      const weapon = tps ? g.body.gun : g.weapons.slot.group;
      const rig = tps ? g.body.rig : g.weapons.handRig;
      const id = g.weapons.current;
      // fit straight on the stored poses so the result is what gets saved
      const grip = { ...grips.resolve(tps ? g.body.gripId : 'fpArms', id), fingers: qa.fingers(id) as never };
      const body = tps ? g.body.root.quaternion : g.weapons.steady.getWorldQuaternion(new THREE.Quaternion());
      return { rig, input: { weapon, grip, body, reload: 0 }, meshes: weaponMeshes(weapon) };
    },
    autoWrap(hand: 'right' | 'left', fingers: string[], opts?: { max?: number[]; from?: number[] }) {
      const t = qa.fitTarget(), id = g.weapons.current;
      for (const f of fingers) autoWrap(t, hand, f as never, qa.fingers(id)[hand][f], opts);
      grips.changed();
      return Object.fromEntries(fingers.map((f) => [f, JSON.stringify(qa.fingers(id)[hand][f])]));
    },
    fitThumb(hand: 'right' | 'left', target: number[]) {
      const t = qa.fitTarget(), id = g.weapons.current;
      const r = fitThumb(t, hand, qa.fingers(id)[hand].thumb, new THREE.Vector3(...target));
      grips.changed();
      return JSON.stringify(r);
    },
    penetration() { return penetration(qa.fitTarget()); },
    /** Extra fill light for readable close-ups of the dark level. */
    light(on: boolean) {
      fill.intensity = on ? 2.2 : 0;
      if (!fill.parent) g.scene.add(fill);
    },
    /** Write the live profiles to src/game/grip/grips.json (dev server). */
    async save() { return (await fetch('/__grips', { method: 'POST', body: grips.serialize() })).text(); },
    /** Edit the live grip profile: fn gets the weapon's base profile. */
    edit(weapon: string, fn: (w: any) => void) { fn(grips.data.weapons[weapon]); grips.changed(); },
    /**
     * Set a weapon's first-person holds from where the shoulders should be, in camera space with the weapon at hip.
     */
    fpShoulders(weapon: WeaponId, sh: { right: number[]; left: number[] }, scale?: number) {
      const w = grips.data.weapons[weapon];
      if (scale) w.fp.scale = scale;
      grips.changed();
      const W = g.weapons, rig = W.handRig, steady = W.steady as THREE.Object3D;
      const hip = new THREE.Vector3(...W.def.hip);
      for (const h of ['right', 'left'] as const) {
        const L = rig.armLength(h) * (scale ? scale / (W.armsRoot.scale.x / 0.0105) : 1);
        const palm = new THREE.Vector3(...(w.sockets[h].pos as [number, number, number])).add(hip);
        const d = palm.sub(new THREE.Vector3(...sh[h]));
        const len = d.length();
        w.fp[h] = { dir: d.normalize().toArray().map((v: number) => +v.toFixed(4)) as [number, number, number], reach: +(len / L).toFixed(4) };
      }
      void steady;
      grips.changed();
      return w.fp;
    },
    diag() {
      const r = g.thirdPerson ? g.body.rig : g.weapons.handRig;
      return Object.fromEntries(['right', 'left'].map((h) => {
        const d = r.diag[h];
        return [h, `err ${(d.error * 1000).toFixed(1)}mm over ${(d.overreach * 100).toFixed(1)}cm elbow ${d.elbowFlex.toFixed(0)} wrist ${d.wristBend.toFixed(0)}`];
      }));
    },
    game: g,
  };
  (window as unknown as { __qa: typeof qa }).__qa = qa;
  return qa;
}
