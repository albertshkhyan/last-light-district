"""
Hand and roll fixes for the survivor rig (used by rig_survivor.py).

Root causes they address (found by audit_survivor.py):
  * The body fit moves every UAL joint with an affine map of the arm and keeps each bone's roll *value*. Blender
    measures roll from a reference that depends on the bone's direction, so re-pointing a bone with the same roll
    twisted its local axes by about the arm's change of angle (~48 deg). `fix_rolls` carries the axes along with the
    direction change instead.
  * The arm map put the UAL fingers where the mannequin's fingers would be, not where the Meshy hand's fingers are
    (several finger joints ended up outside the skin), and heat weights on the voxel proxy (which fuses fingers) gave
    one finger bone the whole hand and the others nothing. Any finger curl in a clip then tore the glove apart.
    `fit_hands` refits the finger joints onto the mesh hand and `skin_hands` re-skins the hand by finger chain.
"""
import math
import numpy as np
from mathutils import Vector, Matrix, Quaternion

FINGERS = ('thumb', 'index', 'middle', 'ring', 'pinky')
import os
DEBUG = bool(os.environ.get('HAND_DEBUG'))


def fix_rolls(eb, orig_dir, orig_z):
    """After bones were re-pointed: turn each bone's old Z axis by the same rotation as its direction changed."""
    for b in eb:
        if b.name not in orig_dir: continue
        nd = (b.tail - b.head)
        if nd.length < 1e-9: continue
        q = orig_dir[b.name].rotation_difference(nd.normalized())
        b.align_roll(q @ orig_z[b.name])


def _perp(v, axis):
    return (v - axis * v.dot(axis)).normalized()


def _hand_region(mesh, side, min_w=0.45):
    names = {f'hand_{side}'} | {f'{f}_0{j}_{side}' for f in FINGERS for j in (1, 2, 3)}
    idx = {g.index for g in mesh.vertex_groups if g.name in names}
    out = []
    for v in mesh.data.vertices:
        w = sum(g.weight for g in v.groups if g.group in idx)
        if w >= min_w: out.append(v.index)
    return out


def fit_hands(arm_obj, mesh, orig, orig_z, dense=None, log=print):
    """Edit mode on arm_obj must be active. orig: bone name -> (head, tail, roll) of the UAL rest (armature space)."""
    eb = arm_obj.data.edit_bones
    P = np.array([mesh.matrix_world @ v.co for v in mesh.data.vertices], np.float64)
    report = {}
    for s in 'lr':
        reg = _hand_region(mesh, s)
        H = P[reg]
        w_t = Vector(eb[f'hand_{s}'].head)
        el = Vector(eb[f'lowerarm_{s}'].head)
        fore = (w_t - el).normalized()
        # keep what lies beyond the wrist
        rel = H - np.array(w_t)
        H = H[rel @ np.array(fore) > -0.01]
        rel = H - np.array(w_t)
        d = np.linalg.norm(rel, axis=1)
        far = rel[d >= np.percentile(d, 95)]
        X = Vector(far.mean(axis=0)).normalized()
        proj = rel @ np.array(X)
        L_t = float(np.percentile(proj, 98))
        # the thumb sticks out of the palm: the most distant points from the long axis over the proximal hand
        band = (proj > 0.12 * L_t) & (proj < 0.65 * L_t)
        off = rel[band] - np.outer(proj[band], np.array(X))
        od = np.linalg.norm(off, axis=1)
        top = off[od >= np.percentile(od, 94)]
        T = _perp(Vector(top.mean(axis=0)), X)
        fwd = _perp(Vector((0, -1, 0)), X)  # the model faces -Y: in an A-pose the thumbs point forward
        if T.dot(fwd) < 0.2:
            log('HAND_FIT', s, 'thumb direction unclear', round(T.dot(fwd), 2), '-> forward')
            T = fwd
        # the UAL hand's frame, measured the same way from its rest joints
        w_s = Vector(orig[f'hand_{s}'][0])
        tips = [Vector(orig[f'{f}_04_leaf_{s}'][1]) for f in ('index', 'middle', 'ring', 'pinky')]
        Xs = (sum(tips, Vector()) / 4 - w_s).normalized()
        L_s = (Vector(orig[f'middle_04_leaf_{s}'][1]) - w_s).dot(Xs)
        Ts = _perp(Vector(orig[f'thumb_04_leaf_{s}'][1]) - w_s, Xs)
        Ms = Matrix((Xs, Ts, Xs.cross(Ts))).transposed()
        Mt = Matrix((X, T, X.cross(T))).transposed()
        R = Mt @ Ms.transposed()
        k = L_t / L_s
        def place(p):
            return w_t + (R @ (Vector(p) - w_s)) * k
        names = [n for n in orig if n.endswith('_' + s) and n.split('_')[0] in FINGERS]
        for n in sorted(names, key=lambda n: (n.split('_')[0], n)):
            b = eb[n]
            b.head = place(orig[n][0]); b.tail = place(orig[n][1])
            b.align_roll(R @ orig_z[n])
        eb[f'hand_{s}'].tail = place(orig[f'hand_{s}'][1])
        eb[f'hand_{s}'].align_roll(R @ orig_z[f'hand_{s}'])
        # each finger's centre line, traced on the mesh; joints placed along it by phalanx proportions
        N = X.cross(T)
        Hd = H
        if dense is not None:
            from mathutils.kdtree import KDTree
            kd = KDTree(len(H))
            for i, p in enumerate(H): kd.insert(Vector(p), i)
            kd.balance()
            lo = np.array(w_t) - 0.3; hi = np.array(w_t) + 0.3
            cand = dense[np.all((dense > lo) & (dense < hi), axis=1)]
            keep = [i for i, p in enumerate(cand) if kd.find(Vector(p))[2] < 0.006]
            Hd = cand[keep].astype(np.float64)
            Hd = Hd[(Hd - np.array(w_t)) @ np.array(fore) > -0.01]
            log('HAND_DENSE', s, len(Hd), 'points')
        import os
        if os.environ.get('HAND_DUMP'):
            np.savez(os.path.join(os.environ['HAND_DUMP'], f'hand_{s}.npz'), H=Hd, w=np.array(w_t), X=np.array(X), T=np.array(T), N=np.array(N), L=L_t)
        tracks = _finger_tracks(_hand_submesh(mesh, reg), w_t, X, T, N, L_t)
        placed = _place_from_tracks(eb, s, tracks, w_t, X, T, L_t, R, orig_z, log)
        report[s] = {'len_m': round(L_t, 3), 'scale': round(k, 3), 'thumb_fwd': round(T.dot(fwd), 2), 'traced': placed}
    log('HAND_FIT', report)
    return report


def _seg_dist(P, a, b):
    ab = b - a; L2 = max(float(ab @ ab), 1e-12)
    t = np.clip((P - a) @ ab / L2, 0.0, 1.0)
    return np.linalg.norm(P - (a + t[:, None] * ab), axis=1), (P - a) @ ab / L2


def skin_hands(arm_obj, mesh, log=print):
    """Re-skin each hand: palm on hand_x, each finger by its own chain, smooth blends at knuckles, joints and wrist."""
    mw = arm_obj.matrix_world
    bones = {b.name: b for b in arm_obj.data.bones}
    P = np.array([mesh.matrix_world @ v.co for v in mesh.data.vertices], np.float64)
    vg = {g.name: g for g in mesh.vertex_groups}
    def group(n):
        return vg.get(n) or vg.setdefault(n, mesh.vertex_groups.new(name=n))
    gname = {g.index: g.name for g in mesh.vertex_groups}
    stats = {}
    for s in 'lr':
        reg = np.array(_hand_region(mesh, s, 0.25), int)
        hb = bones[f'hand_{s}']
        w0 = np.array(mw @ hb.head_local); w1 = np.array(mw @ hb.tail_local)
        fore = np.array((mw @ hb.head_local) - (mw @ bones[f'lowerarm_{s}'].head_local)); fore /= np.linalg.norm(fore)
        Q = P[reg]
        palm_d, _ = _seg_dist(Q, w0, w1)
        # nothing within a few cm of the wrist belongs to a finger (the cuff and the heel of the hand)
        wrist_zone = ((Q - w0) @ fore) < 0.03
        chains = {}
        for f in FINGERS:
            segs = []
            for j in (1, 2, 3):
                b = bones[f'{f}_0{j}_{s}']
                segs.append((b.name, np.array(mw @ b.head_local), np.array(mw @ b.tail_local)))
            chains[f] = segs
        new = [dict() for _ in range(len(Q))]
        best_f = np.full(len(Q), -1)
        best_d = np.full(len(Q), 9.0)
        for fi, f in enumerate(FINGERS):
            dmin = np.full(len(Q), 9.0)
            for _, a, b in chains[f]:
                d, _ = _seg_dist(Q, a, b); dmin = np.minimum(dmin, d)
            # the four fingers start at the knuckles: nothing behind the knuckle belongs to them
            name, a, b = chains[f][0]
            _, t0 = _seg_dist(Q, a, b)
            if f == 'thumb':
                # the thumb's metacarpal lies inside the palm: only the thumb's own mound and beyond go to it
                ok = (t0 > 0.3) & ~wrist_zone
                better = ok & (dmin < best_d) & (dmin < palm_d * 0.8) & (dmin < 0.028)
            else:
                ok = (t0 > -0.25) & ~wrist_zone
                better = ok & (dmin < best_d) & (dmin < palm_d * 1.15) & (dmin < 0.028)
            best_f[better] = fi; best_d[better] = dmin[better]
        for i in range(len(Q)):
            if best_f[i] < 0:
                new[i] = {hb.name: 1.0}; continue
            segs = chains[FINGERS[best_f[i]]]
            # position along the chain (0 = knuckle .. 3 = tip) from the nearest segment
            ds = []
            for k, (n, a, b) in enumerate(segs):
                d, t = _seg_dist(Q[i:i + 1], a, b); ds.append((float(d[0]), k, float(t[0])))
            d, k, t = min(ds)
            u = k + min(max(t, -0.5), 1.0)
            names = [hb.name] + [n for n, _, _ in segs]   # index 0 = palm, 1..3 = phalanges
            x = min(u + 1.0, 3.999)                        # 1.0 = the knuckle
            BL = 0.22                                      # half-width of each joint's blend, in segments
            w = {}
            lo = int(math.floor(x)); fr = x - lo
            if fr < BL and lo >= 1:
                a_ = 0.5 + 0.5 * fr / BL
                w[names[lo]] = a_; w[names[lo - 1]] = 1 - a_
            elif fr > 1 - BL and lo + 1 <= 3:
                a_ = 0.5 + 0.5 * (1 - fr) / BL
                w[names[min(lo, 3)]] = a_; w[names[lo + 1]] = 1 - a_
            else:
                w[names[min(max(lo, 0), 3)]] = 1.0
            new[i] = w
        # wrist: blend from the old (forearm) weights to the new hand weights over a few cm
        tproj = (Q - w0) @ fore
        alpha = np.clip((tproj + 0.025) / 0.045, 0.0, 1.0)
        changed = 0
        for i, vi in enumerate(reg):
            v = mesh.data.vertices[int(vi)]
            old = {}
            for g in v.groups:
                if g.weight <= 1e-5: continue
                n = gname[g.group]
                # old finger weights near the wrist are heat-weighting strays: they belong to the hand
                if n.split('_')[0] in FINGERS and n.endswith('_' + s): n = hb.name
                old[n] = old.get(n, 0.0) + g.weight
            a_ = float(alpha[i])
            mix = {n: wt * (1 - a_) for n, wt in old.items()}
            for n, wt in new[i].items(): mix[n] = mix.get(n, 0.0) + wt * a_
            top = sorted(mix.items(), key=lambda kv: -kv[1])[:4]
            tot = sum(wt for _, wt in top) or 1.0
            for gid in [g.group for g in v.groups]: mesh.vertex_groups[gid].remove([v.index])  # indices first: removing shifts v.groups
            for n, wt in top:
                if wt / tot > 1e-4: group(n).add([v.index], wt / tot, 'REPLACE')
            changed += 1
        if DEBUG:
            regset = set(int(x) for x in reg)
            gi = {g.name: g.index for g in mesh.vertex_groups}
            ib = bones[f'index_01_{s}']; h = np.array(mw @ ib.head_local); tl = np.array(mw @ ib.tail_local)
            for v in mesh.data.vertices:
                for g in v.groups:
                    if g.group == gi.get(f'index_01_{s}') and g.weight > 0.3:
                        d, _ = _seg_dist(P[v.index:v.index + 1], h, tl)
                        if d[0] > 0.035:
                            print('FARDBG', s, v.index, v.index in regset, round(float(d[0]), 3), {gname.get(gg.group, '?'): round(gg.weight, 2) for gg in v.groups})
        counts = {f: int((best_f == fi).sum()) for fi, f in enumerate(FINGERS)}
        counts['palm'] = int((best_f < 0).sum())
        stats[s] = {'verts': changed, 'by_part': counts}
    log('SKIN_HANDS', stats)
    return stats


def _clusters2d(pts, r):
    """Single-linkage clusters of 2D points (small sets)."""
    n = len(pts)
    parent = list(range(n))
    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]; i = parent[i]
        return i
    if n:
        d2 = ((pts[:, None, :] - pts[None, :, :]) ** 2).sum(-1)
        ii, jj = np.nonzero(np.triu(d2 < r * r, 1))
        for i, j in zip(ii, jj):
            a, b = find(i), find(j)
            if a != b: parent[a] = b
    groups = {}
    for i in range(n): groups.setdefault(find(i), []).append(i)
    return list(groups.values())


def _hand_submesh(mesh, region):
    """The hand's faces with vertices merged by position (UV seams split them), so cross-sections form closed loops."""
    rs = set(int(i) for i in region)
    V0 = np.array([mesh.matrix_world @ v.co for v in mesh.data.vertices], np.float64)
    key = {}
    canon = np.empty(len(V0), int)
    for i, p in enumerate(np.round(V0 / 2e-4).astype(np.int64)):
        k = (int(p[0]), int(p[1]), int(p[2]))
        canon[i] = key.setdefault(k, i)
    faces = [tuple(int(canon[i]) for i in p.vertices) for p in mesh.data.polygons if any(i in rs for i in p.vertices)]
    return V0, faces


def _contours(V, faces, c, n):
    """Cross-section loops of the faces with the plane (c, n): list of (points array)."""
    sd = (V - c) @ n
    parent = {}
    def find(e):
        while parent[e] != e:
            parent[e] = parent[parent[e]]; e = parent[e]
        return e
    pts = {}
    for f in faces:
        cr = []
        for i in range(len(f)):
            a, b = f[i], f[(i + 1) % len(f)]
            if (sd[a] > 0) != (sd[b] > 0):
                e = (a, b) if a < b else (b, a)
                if e not in pts:
                    t = sd[a] / (sd[a] - sd[b])
                    pts[e] = V[a] + (V[b] - V[a]) * t
                    parent[e] = e
                cr.append(e)
        for k in range(1, len(cr)):
            ra, rb = find(cr[0]), find(cr[k])
            if ra != rb: parent[ra] = rb
    groups = {}
    for e in pts: groups.setdefault(find(e), []).append(pts[e])
    return [np.array(g) for g in groups.values() if len(g) >= 4]


def _finger_tracks(mesh_data, w, X, T, N, L):
    """Slice the hand across its long axis from the fingertips toward the wrist; follow the separate finger loops."""
    V, faces = mesh_data
    Xa, Ta, Na, wa = np.array(X), np.array(T), np.array(N), np.array(w)
    px = (V - wa) @ Xa
    used = np.unique(np.array([i for f in faces for i in f]))
    tracks = []
    step = 0.005
    t = float(px[used].max()) - 0.003
    while t > 0.15 * L:
        loops = _contours(V, faces, wa + Xa * t, Xa)
        if DEBUG: print('SLICE', round(t, 3), len(loops), [len(l) for l in loops][:8])
        cents, sizes = [], []
        for lp in loops:
            q = lp - wa
            a2 = np.stack([q @ Ta, q @ Na], 1)
            cents.append(a2.mean(0)); sizes.append(float(np.ptp(a2[:, 0]) + np.ptp(a2[:, 1])))
        claimed = {}
        for ci, c in enumerate(cents):
            best = None
            for ti, tr in enumerate(tracks):
                if not tr['open']: continue
                d = np.hypot(*(c - np.array(tr['pts'][-1][1:])))
                if d < 0.012 and (best is None or d < best[0]): best = (d, ti)
            if best: claimed.setdefault(best[1], []).append(ci)
            elif sizes[ci] < 0.08:
                tracks.append({'pts': [(t, c[0], c[1])], 'open': True, 'born': t})
        owners = {}
        for ti, cis in claimed.items():
            for ci in cis: owners.setdefault(ci, []).append(ti)
        for ti, cis in claimed.items():
            tr = tracks[ti]
            ci = min(cis, key=lambda k: np.hypot(*(cents[k] - np.array(tr['pts'][-1][1:]))))
            # a loop that grew into the palm, or that two fingers now share, ends the finger: that is its web
            if len(owners[ci]) > 1 or sizes[ci] > 0.095: tr['open'] = False; continue
            tr['pts'].append((t, cents[ci][0], cents[ci][1]))
        for ti, tr in enumerate(tracks):
            if tr['open'] and ti not in claimed and tr.get('born') != t: tr['open'] = False
        t -= step
    out = []
    for tr in tracks:
        pts = tr['pts']
        if len(pts) < 3: continue
        P = [Vector(w) + X * a + T * b + N * c for a, b, c in pts]
        P.reverse()                                   # web (proximal) -> tip
        out.append({'line': P, 'len': (P[-1] - P[0]).length, 'pt': float(np.mean([p[1] for p in pts])), 'tip_px': pts[0][0]})
    return out


def _along(line, d):
    """The point at arc length d along a polyline (extrapolated past either end)."""
    if d <= 0:
        dirv = (line[1] - line[0]).normalized(); return line[0] + dirv * d
    acc = 0.0
    for a, b in zip(line, line[1:]):
        L = (b - a).length
        if acc + L >= d: return a + (b - a) * ((d - acc) / max(L, 1e-9))
        acc += L
    dirv = (line[-1] - line[-2]).normalized()
    return line[-1] + dirv * (d - acc)


def _place_from_tracks(eb, s, tracks, w, X, T, L, R, orig_z, log):
    tracks = sorted(tracks, key=lambda tr: -tr['len'])[:5]
    tracks = [tr for tr in tracks if tr['len'] > 0.018]
    if len(tracks) < 3:
        log('HAND_TRACE', s, 'only', len(tracks), 'finger tracks: keeping the proportional fit')
        return 0
    # the thumb: the thumb-side track that ends well short of the fingertips
    top_tip = max(tr['tip_px'] for tr in tracks)
    short = [tr for tr in tracks if tr['tip_px'] < top_tip - 0.035]
    thumb = max(short, key=lambda tr: tr['pt']) if short else None
    if thumb is not None and thumb['pt'] < max(tr['pt'] for tr in tracks if tr is not thumb):
        thumb = None                                       # not on the thumb side: a short finger, not the thumb
    fingers = sorted([tr for tr in tracks if tr is not thumb], key=lambda tr: -tr['pt'])[:4]
    if len(fingers) == 3:
        # the pinky merged with the ring finger: continue the spacing of the others
        mid, ring = fingers[1]['line'], fingers[2]['line']
        sp = ring[0] - mid[0]
        base = ring[0] + sp
        pl = [base + (p - ring[0]) * 0.8 for p in ring]
        fingers.append({'line': pl, 'len': fingers[2]['len'] * 0.8, 'pt': fingers[2]['pt'] - 0.02, 'tip_px': 0})
        log('HAND_TRACE', s, 'pinky synthesised from the ring finger')
    if len(fingers) < 4:
        log('HAND_TRACE', s, 'only', len(fingers), 'fingers: keeping the proportional fit')
        return 0
    placed = 0
    def put(name, head, tail):
        b = eb[name]; z = R @ orig_z[name]
        b.head = head; b.tail = tail; b.align_roll(z)
    for f, tr in zip(('index', 'middle', 'ring', 'pinky'), fingers):
        line = tr['line']
        Lv = sum((b - a).length for a, b in zip(line, line[1:]))
        back = 0.32 * Lv                                    # the knuckle sits inside the palm, behind the web
        Lf = Lv + back
        js = [_along(line, -back + Lf * k) for k in (0.0, 0.45, 0.72, 0.96)]
        tip_tail = _along(line, -back + Lf * 1.08)
        names = [f'{f}_0{j}_{s}' for j in (1, 2, 3)] + [f'{f}_04_leaf_{s}']
        for i, n in enumerate(names):
            put(n, js[i], js[i + 1] if i < 3 else tip_tail)
        placed += 1
    if thumb is not None:
        line = thumb['line']
        Lv = sum((b - a).length for a, b in zip(line, line[1:]))
        mcp = line[0]
        cmc = w + (mcp - w) * 0.35
        ip = _along(line, Lv * 0.5)
        tip = _along(line, Lv * 0.97)
        tail = _along(line, Lv * 1.1)
        put(f'thumb_01_{s}', cmc, mcp); put(f'thumb_02_{s}', mcp, ip); put(f'thumb_03_{s}', ip, tip); put(f'thumb_04_leaf_{s}', tip, tail)
        placed += 1
    if placed >= 4:
        b = eb[f'hand_{s}']; z = Vector(b.z_axis)
        b.tail = Vector(eb[f'middle_01_{s}'].head); b.align_roll(z)
    log('HAND_TRACE', s, 'fingers', [round(tr['len'], 3) for tr in fingers], 'thumb', round(thumb['len'], 3) if thumb else None)
    return placed
