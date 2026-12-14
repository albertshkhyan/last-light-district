// In-page probe for the gameplay audit (injected by record_audit.mjs; dev build only, nothing in src/ changes).
// Wraps the live PlayerModel's mixer.update and HandRig.pose at runtime to snapshot the upper body at three stages:
//   clip  = after the animation mixer (clip sampling + blend weights; the retargeted clips as they play)
//   torso = after PlayerModel's torso overrides (leg-yaw counter-twist on spine, aim pitch, bladed stance), before arm IK
//   final = after HandRig.pose (two-bone arm IK to the gun's palm sockets, wrist orientation, fingers)
// and drives a scripted input sequence (stick for walk pace, per-frame mouseDX for the turn) with an on-screen clock.
(() => {
  const g = window.__game, body = g.body, rig = body.rig, B = body.bones;
  const Q = body.root.quaternion.constructor, V = body.root.position.constructor;
  const arms = rig.arms;
  const bones = {
    hips: B.hips, spine: B.spine, chest: B.spine2, neck: B.neck, head: B.head,
    clavR: arms.right.upper.parent, clavL: arms.left.upper.parent,
    uarmR: arms.right.upper, uarmL: arms.left.upper, farmR: arms.right.lower, farmL: arms.left.lower,
    handR: arms.right.wrist, handL: arms.left.wrist,
  };
  const rootInvQ = new Q(), tq = new Q(), tv = new V();
  const snap = () => {
    body.root.updateMatrixWorld(true);
    rootInvQ.copy(body.root.getWorldQuaternion(new Q())).invert();
    const o = {};
    for (const [k, b] of Object.entries(bones)) {
      b.getWorldQuaternion(tq).premultiply(rootInvQ);
      body.root.worldToLocal(b.getWorldPosition(tv));
      o[k] = [+tq.x.toFixed(5), +tq.y.toFixed(5), +tq.z.toFixed(5), +tq.w.toFixed(5), +tv.x.toFixed(4), +tv.y.toFixed(4), +tv.z.toFixed(4)];
    }
    return o;
  };
  const P = (window.__audit = { frames: [], cur: null, rec: false, t0: 0, seq: [], seg: '', label: null, keyboard: false });
  // Write-skip detection: three.js PropertyMixer only writes a bone when its mixed value changed since its last write.
  // Every animated bone gets a sentinel just before the mixer runs; a bone still holding it was not written this frame.
  // live mode puts back exactly what was there (identical to the game); fix mode (P.fix, an emulation of the proposed
  // change, for verification only) puts back the value the mixer last wrote instead.
  const animated = new Map();
  for (const a of body.actions.values()) for (const t of a.getClip().tracks) {
    const [name, prop] = t.name.split('.'); const o = body.model.getObjectByName(name);
    if (o && (prop === 'quaternion' || prop === 'position')) animated.set(`${name}.${prop}`, { o, prop, last: null });
  }
  const SENT = 12345.678;
  const rootBone = body.model.getObjectByName('root');
  const sk = g.survivor.skeleton, footBones = [...sk.feet, ...sk.toes].map((n) => body.model.getObjectByName(n));
  const mixUpd = body.mixer.update.bind(body.mixer);
  body.mixer.update = (dt) => {
    const saved = [];
    for (const e of animated.values()) { const v = e.o[e.prop]; saved.push(v.toArray()); v.x = SENT; }
    const r = mixUpd(dt);
    const stale = [];
    let i = 0;
    for (const [k, e] of animated) {
      const v = e.o[e.prop], was = saved[i++];
      if (v.x === SENT) { stale.push(k); v.fromArray(P.fix && e.last ? e.last : was); }
      else e.last = v.toArray();
    }
    P.staleTotal = (P.staleTotal ?? 0) + stale.length;
    if (P.rec && P.cur && rootBone) { const rq = rootBone.quaternion, r0 = body.rest.get(rootBone); P.cur.rootTilt = +(2 * Math.acos(Math.min(1, Math.abs(rq.x * r0.x + rq.y * r0.y + rq.z * r0.z + rq.w * r0.w))) * 57.2958).toFixed(3); }
    if (P.rec && P.cur) { P.cur.clip = snap(); P.cur.stale = stale.length; P.cur.staleHips = stale.filter((k) => k.startsWith(body.bones.hips.name + '.')).map((k) => k.split('.')[1]); P.cur.staleBones = stale.slice(0, 80); }
    return r;
  };
  P.animatedCount = animated.size;
  const pose = rig.pose.bind(rig);
  rig.pose = (input) => {
    if (P.rec && P.cur) P.cur.torso = snap();
    const r = pose(input);
    if (P.rec && P.cur) {
      P.cur.final = snap();
      const d = (h) => { const D = rig.diag[h]; return [+(D.error * 100).toFixed(2), +(D.overreach * 100).toFixed(2), +D.elbowFlex.toFixed(1), +D.wristBend.toFixed(1)]; };
      P.cur.diag = { R: d('right'), L: d('left') };
      const gun = input.weapon;
      gun.getWorldQuaternion(tq).premultiply(rootInvQ);
      body.root.worldToLocal(gun.getWorldPosition(tv));
      P.cur.gun = [+tq.x.toFixed(5), +tq.y.toFixed(5), +tq.z.toFixed(5), +tq.w.toFixed(5), +tv.x.toFixed(4), +tv.y.toFixed(4), +tv.z.toFixed(4)];
    }
    return r;
  };
  const bodyUpd = body.update.bind(body);
  body.update = (dt, s) => {
    if (P.rec) P.cur = { t: +((performance.now() - P.t0) / 1000).toFixed(4), dt: +dt.toFixed(4), seg: P.seg };
    const r = bodyUpd(dt, s);
    if (P.rec && P.cur) {
      const L = body.locoState;
      const acts = {};
      for (const [k, a] of body.actions) { const w = a.getEffectiveWeight(); if (w > 1e-3) acts[k] = [+w.toFixed(4), +a.time.toFixed(4), a.getClip().name]; }
      Object.assign(P.cur, {
        yaw: +s.yaw.toFixed(4), pitch: +s.pitch.toFixed(4), vx: +s.velocity.x.toFixed(3), vz: +s.velocity.z.toFixed(3),
        mode: L.mode, legYaw: +L.legYaw.toFixed(4), dirK: +L.dirK.toFixed(3), turning: L.turning, strideP: +L.strideP.toFixed(4),
        acts, blade: +body.torso.toFixed(4), sprintK: +body.sprintK.toFixed(3), kick: +body.kick.toFixed(4),
        px: +s.position.x.toFixed(3), pz: +s.position.z.toFixed(3),
      });
      // world-space feet (ankles, then balls) after FootLock, for planted-foot slide
      P.cur.feetW = footBones.map((b) => { b.getWorldPosition(tv); return [+tv.x.toFixed(4), +tv.y.toFixed(4), +tv.z.toFixed(4)]; });
      P.cur.alive = s.alive; P.cur.gesture = L.gesture; P.cur.onGround = s.onGround;
      P.frames.push(P.cur);
      P.cur = null;
    }
    return r;
  };

  // on-screen clock
  const hud = document.createElement('div');
  hud.style.cssText = 'position:fixed;left:16px;top:14px;z-index:99999;font:600 20px/1.35 ui-monospace,Menlo,monospace;color:#fff;' +
    'background:rgba(0,0,0,.62);padding:8px 12px;border-radius:6px;white-space:pre;pointer-events:none';
  document.body.appendChild(hud);
  const tick = () => {
    if (P.rec) {
      const t = (performance.now() - P.t0) / 1000, L = body.locoState;
      const v = Math.hypot(g.player.velocity.x, g.player.velocity.z);
      const top = Object.entries(L.weights).filter(([, w]) => w > 0.05).sort((a, b) => b[1] - a[1]).map(([k, w]) => `${k} ${w.toFixed(2)}`).join('  ');
      hud.textContent = `t = ${t.toFixed(2)} s   ${P.label ?? ''}\n${P.seg}\nv ${v.toFixed(2)} m/s  legYaw ${(L.legYaw * 57.3).toFixed(0)}°  dirK ${L.dirK.toFixed(2)}\n${top}`;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  // scripted input: [start s, label, {stickX, stickY, turnDeg (over the segment), keys}]
  P.run = (seq, label) => new Promise((done) => {
    P.frames = []; P.label = label; P.rec = true; P.t0 = performance.now();
    const inp = g.input, sens = inp.settings.sensX, perRad = 1 / (0.0022 * sens);
    let i = -1, fed = 0, want = 0, segStart = 0, segLen = 1;
    const step = () => {
      const t = (performance.now() - P.t0) / 1000;
      inp.locked = true;
      while (i + 1 < seq.length && t >= seq[i + 1][0]) {
        i++;
        const [s0, name, o = {}] = seq[i];
        P.seg = `${s0.toFixed(1)}s  ${name}`;
        if (name === 'end') { P.rec = false; inp.stickX = inp.stickY = 0; for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) inp.keys.delete(k); return done(P.frames.length); }
        inp.stickX = o.stickX ?? 0; inp.stickY = o.stickY ?? 0;
        for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) inp.keys.delete(k);
        for (const k of o.keys ?? []) inp.keys.add(k);
        fed = 0; want = (o.turnDeg ?? 0) * Math.PI / 180 * perRad; segStart = s0; segLen = (seq[i + 1]?.[0] ?? s0 + 1) - s0;
        if (o.turnOver) segLen = o.turnOver;
      }
      if (want) {
        // feed the turn evenly over the segment (positive px = turn right)
        const target = want * Math.min(1, (t - segStart) / segLen);
        inp.mouseDX += target - fed; fed = target;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
})();
