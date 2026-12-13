"""Prepare one Meshy survivor for Last Light District: decimate, rig on the Quaternius UAL skeleton, check, export.

usage: blender -b --factory-startup -P rig_survivor.py -- <source.glb> <UAL2_Standard.glb> <out_dir> <name>

Writes <out_dir>/<name>.glb (full: ~TRIS_FULL triangles), <out_dir>/<name>_lite.glb (~TRIS_LITE), and check renders
plus a portrait in <out_dir>/_checks/<name>/. Animations are not baked: the game retargets the UAL clips at runtime,
because the skeleton is the UAL one with its joints moved to fit the body (bone names and rolls are kept).

The landmark, armature-fit and proxy-weight code is the zombie pipeline's (characters/zombies/.../_tools/rig_zombie.py).
The source file is never written to.
"""
import bpy, sys, os, math, json
import numpy as np
from mathutils import Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import hand_fit

argv = sys.argv[sys.argv.index('--') + 1:]
ZPATH, UAL2, OUTDIR, NAME = argv[:4]
CHECK = os.path.join(OUTDIR, '_checks', NAME)
os.makedirs(CHECK, exist_ok=True)
VOXEL = float(os.environ.get('VOXEL', '0.012'))
TRIS_FULL = int(os.environ.get('TRIS_FULL', '50000'))
TRIS_LITE = int(os.environ.get('TRIS_LITE', '20000'))

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene

def imp(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]

def tris(o):
    o.data.calc_loop_triangles(); return len(o.data.loop_triangles)

# --- source rig -----------------------------------------------------------
src_objs = imp(UAL2)
src = [o for o in src_objs if o.type == 'ARMATURE'][0]
mannequin = [o for o in src_objs if o.type == 'MESH' and o.name.startswith('Mannequin')][0]
for o in src_objs:
    if o.type == 'MESH' and o is not mannequin: bpy.data.objects.remove(o)
src.animation_data_clear()

# --- survivor mesh: ground it, weld, decimate -------------------------------
zobjs = imp(ZPATH)
zmesh = [o for o in zobjs if o.type == 'MESH'][0]
for o in zobjs: o.select_set(o is zmesh)
bpy.context.view_layer.objects.active = zmesh
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
co0 = np.empty(len(zmesh.data.vertices) * 3, np.float32); zmesh.data.vertices.foreach_get('co', co0); co0 = co0.reshape(-1, 3)
# feet on z = 0, centred on the body's footprint in x/y
off = Vector((-(co0[:, 0].max() + co0[:, 0].min()) / 2, -(co0[:, 1].max() + co0[:, 1].min()) / 2, -co0[:, 2].min()))
zmesh.data.transform(__import__('mathutils').Matrix.Translation(off))
DENSE = co0 + np.array(off, np.float32)  # the full-resolution surface, for tracing fingers
src_tris = tris(zmesh)
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.mesh.remove_doubles(threshold=1e-5)
bpy.ops.object.mode_set(mode='OBJECT')
# The face carries the likeness: the head and neck (top HEAD_SHARE of the height) keep HEAD_TRIS triangles, the rest
# of the body gets what is left of the budget. Decimating the two selections separately keeps the mesh in one piece.
import bmesh
HEAD_TRIS = int(os.environ.get('HEAD_TRIS', '16000'))
HEAD_FROM = 1.0 - float(os.environ.get('HEAD_SHARE', '0.14'))
def decimate_region(head, target):
    bpy.ops.object.mode_set(mode='EDIT')
    bm = bmesh.from_edit_mesh(zmesh.data)
    top = max(v.co.z for v in bm.verts)
    n = 0
    for f in bm.faces:
        f.select = (min(v.co.z for v in f.verts) > HEAD_FROM * top) == head
        n += f.select
    bm.select_flush_mode(); bmesh.update_edit_mesh(zmesh.data)
    if n: bpy.ops.mesh.decimate(ratio=min(1.0, target / n))
    bpy.ops.object.mode_set(mode='OBJECT')
    return n
nh = decimate_region(True, HEAD_TRIS)
nb = decimate_region(False, TRIS_FULL - HEAD_TRIS)
print('DECIMATE', src_tris, '->', tris(zmesh), 'head faces', nh, 'body faces', nb)
def verts_world(o, dense=True):
    me = o.data if o.type == 'MESH' else None
    dg = bpy.context.evaluated_depsgraph_get()
    oe = o.evaluated_get(dg); m = oe.to_mesh()
    co = np.empty(len(m.vertices) * 3, np.float32); m.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    if dense:
        m.calc_loop_triangles()
        tri = np.empty(len(m.loop_triangles) * 3, np.int64); m.loop_triangles.foreach_get('vertices', tri)
        tri = tri.reshape(-1, 3); A, B, C = co[tri[:, 0]], co[tri[:, 1]], co[tri[:, 2]]
        area = 0.5 * np.linalg.norm(np.cross(B - A, C - A), axis=1)
        rng = np.random.default_rng(0)
        idx = rng.choice(len(tri), size=300000, p=area / area.sum())
        u, v = rng.random(300000), rng.random(300000); f = u + v > 1; u[f], v[f] = 1 - u[f], 1 - v[f]
        co = np.vstack([co, A[idx] + (B[idx] - A[idx]) * u[:, None] + (C[idx] - A[idx]) * v[:, None]])
    oe.to_mesh_clear()
    mw = np.array(o.matrix_world)
    return co @ mw[:3, :3].T + mw[:3, 3]

def landmarks(co, xs_guess, arm_override=None):
    H = float(co[:, 2].max())
    out = dict(H=H)
    for side, sgn in (('l', 1), ('r', -1)):
        s = co[co[:, 0] * sgn > 0]
        ax = np.abs(s[:, 0]); reach = float(ax.max())
        L = reach - xs_guess
        def slice_center(xc, hw=0.02):
            m = np.abs(np.abs(s[:, 0]) - xc) < hw
            zz = s[m, 2]
            if len(zz) < 20: return None
            hist, edges = np.histogram(zz, bins=np.arange(0, H + 0.011, 0.01))
            occ = hist > 0
            occ = occ | np.r_[occ[1:], False] | np.r_[False, occ[:-1]]
            runs = []; st = None
            for i, o in enumerate(occ):
                if o and st is None: st = i
                if not o and st is not None: runs.append((st, i)); st = None
            if st is not None: runs.append((st, len(occ)))
            runs = [r for r in runs if hist[r[0]:r[1]].sum() >= 15]
            if not runs: return None
            lo, hi = runs[-1]  # topmost solid run = the arm in a T/A pose
            return (edges[lo] + edges[hi]) / 2
        x1, x2 = xs_guess + 0.45 * L, xs_guess + 0.75 * L
        z1, z2 = slice_center(x1), slice_center(x2)
        band = s[(ax > x1 - 0.03) & (ax < x2 + 0.03)]
        def median_fit():
            # earlier method: upper arm + elbow, median of the top cluster per 2 cm slice
            bd = s[(ax > xs_guess + 0.10 * L) & (ax < xs_guess + 0.55 * L)]
            bins = np.arange(xs_guess + 0.10 * L, xs_guess + 0.55 * L + 1e-6, 0.02)
            bx_, bz_ = [], []
            bax = np.abs(bd[:, 0])
            for b0, b1 in zip(bins[:-1], bins[1:]):
                m = (bax >= b0) & (bax < b1)
                if m.sum() >= 5:
                    zz = bd[m, 2]; top = zz.max(); zz = zz[zz > top - 0.14]
                    bx_.append((b0 + b1) / 2); bz_.append(float(np.median(zz)))
            if len(bx_) >= 3:
                bb, aa = np.polyfit(np.array(bx_), np.array(bz_), 1); return float(aa), float(bb)
            return None
        method = 'slice'
        if z1 is not None and z2 is not None:
            b = (z2 - z1) / (x2 - x1); a = z1 - b * x1
        else:
            b, a = 1.0, 0.0
        if b > 0.05 or (a + b * xs_guess) > 0.86 * H:   # arms pointing up / above the shoulders: something sits on top of the arm
            mf = median_fit(); method = 'median'
            if mf: a, b = mf
            else:
                outer = s[ax > xs_guess]; b = 0.0; a = float(np.median(outer[:, 2])) if len(outer) else float(H * 0.78)
        print('ARMFIT', side, method, round(float(a), 3), round(float(b), 3))
        b = float(min(0.2, max(float(os.environ.get('ARM_SLOPE_MIN', '-1.6')), b)))  # zombie pipeline: -1.0; Meshy A-poses reach ~-1.2
        out['arm_' + side] = dict(a=float(a), b=b, reach=reach, y=float(band[:, 1].mean()) if len(band) else 0.0)
    if arm_override:
        for side in 'lr': out['arm_' + side].update(arm_override)
    else:
        L_, R_ = out['arm_l'], out['arm_r']
        if abs(L_['b'] - R_['b']) > 0.35:  # Meshy T-poses are near-symmetric: trust the shallower side
            good, bad = (L_, R_) if abs(L_['b']) < abs(R_['b']) else (R_, L_)
            zx = good['a'] + good['b'] * xs_guess
            bad['b'] = good['b']; bad['a'] = zx - good['b'] * xs_guess
            print('ARM_SYMMETRY_FIX', round(L_['b'], 3), round(R_['b'], 3))
    sh = np.mean([out['arm_l']['a'] + out['arm_l']['b'] * xs_guess, out['arm_r']['a'] + out['arm_r']['b'] * xs_guess])
    out['sh'] = float(sh)
    chest = co[(co[:, 2] > 0.65 * sh) & (co[:, 2] < 0.72 * sh)]
    # torso half-width: robust central extent (exclude dangling arms by taking the 2nd..98th pct of the densest middle)
    cx = chest[:, 0]
    hist, edges = np.histogram(cx, bins=np.arange(-1.2, 1.2001, 0.01))
    occ = hist > 0
    occ = occ | np.r_[occ[1:], False] | np.r_[False, occ[:-1]]
    idx = np.where(occ)[0]; c = int(idx[np.argmin(np.abs(idx - len(hist) // 2))])
    lo = c
    while lo > 0 and occ[lo - 1]: lo -= 1
    hi = c
    while hi < len(hist) - 1 and occ[hi + 1]: hi += 1
    out['tw'] = float(max(-edges[lo], edges[hi + 1]))
    out['cy'] = float(chest[:, 1].mean())
    ank = co[co[:, 2] < 0.06 * H]
    out['leg'] = float(np.mean([np.median(ank[ank[:, 0] > 0][:, 0]), -np.median(ank[ank[:, 0] < 0][:, 0])]))
    out['fy'] = float(ank[:, 1].mean())
    return out

XS_U = 0.192
U = landmarks(verts_world(mannequin), XS_U, arm_override=dict(a=1.441, b=0.0, y=0.065))
Zco = verts_world(zmesh)
F = landmarks(Zco, XS_U * 1.0)
# refine shoulder x for the figure using torso ratio, then re-measure the arm line
reach_f = min(F['arm_l']['reach'], F['arm_r']['reach'])
XS_F = min(XS_U * F['tw'] / U['tw'], 0.30 * reach_f)
XS_F = max(XS_F, 0.12)
print('XS_F', round(XS_F, 3), 'reach', round(reach_f, 3))
F = landmarks(Zco, XS_F)
AO = os.environ.get('ARM_OVERRIDE')
if AO:
    ao = json.loads(AO); XS_F = ao['xs']
    for side in 'lr':
        F['arm_' + side].update(a=ao['sh'] - ao['b'] * ao['xs'], b=ao['b'], L=ao['L'])
    F['sh'] = ao['sh']
    print('ARM_OVERRIDE', ao)
print('LANDMARKS_U', json.dumps(U)); print('LANDMARKS_F', json.dumps(F))

# --- build target armature -------------------------------------------------
bpy.ops.object.select_all(action='DESELECT')
tgt = src.copy(); tgt.data = src.data.copy(); tgt.name = 'Rig'; tgt.data.name = 'Rig'
sc.collection.objects.link(tgt)
tgt.animation_data_clear()
mannequin.hide_render = True; mannequin.hide_viewport = True

ARM = ('upperarm', 'lowerarm', 'hand', 'index', 'middle', 'pinky', 'ring', 'thumb')
LEG = ('thigh', 'calf', 'foot', 'ball')
sv_u = U['sh']; sv_f = F['sh']
def fz(z):
    if z <= sv_u: return z * sv_f / sv_u
    return sv_f + (z - sv_u) * (F['H'] - sv_f) / (U['H'] - sv_u)

def map_pt(p, kind, side):
    x, y, z = p
    if kind == 'arm':
        sgn = 1 if side == 'l' else -1
        A = F['arm_' + side]; Au = U['arm_' + side]
        th = math.atan(A['b'])
        Lu = Au['reach'] - XS_U
        Lf = A['L'] if 'L' in A else (A['reach'] - XS_F) / max(math.cos(th), 0.3)
        d = (abs(x) - XS_U) * Lf / Lu
        dz = (z - (Au['a'] + Au['b'] * abs(x))) * (F['H'] / U['H'])
        shz = A['a'] + A['b'] * XS_F
        nx = XS_F + d * math.cos(th) - dz * math.sin(th)
        nz = shz + d * math.sin(th) + dz * math.cos(th)
        return Vector((sgn * nx, y - Au['y'] + A['y'], nz))
    if kind == 'leg':
        # hips follow torso width, ankles follow the measured stance; blend by height in between
        hip_z = 0.93; ank_z = 0.10
        t = min(1.0, max(0.0, (hip_z - z) / (hip_z - ank_z)))
        sx = (1 - t) * (F['tw'] / U['tw']) + t * (F['leg'] / U['leg'])
        return Vector((x * sx, y - U['fy'] + F['fy'], fz(z)))
    return Vector((x * F['tw'] / U['tw'], y - U['cy'] + F['cy'], fz(z)))

def kind_of(name):
    base = name.split('_')[0]
    if base in ARM: return 'arm'
    if base in LEG: return 'leg'
    return 'torso'

bpy.context.view_layer.objects.active = tgt; tgt.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
eb = tgt.data.edit_bones
orig = {b.name: (b.head.copy(), b.tail.copy(), b.roll) for b in eb}
orig_dir = {b.name: (b.tail - b.head).normalized() for b in eb}
orig_z = {b.name: b.z_axis.copy() for b in eb}
for b in eb:
    k = kind_of(b.name); side = b.name[-1] if b.name[-2:] in ('_l', '_r') else 'c'
    h, t, r = orig[b.name]
    if k == 'arm' and side in 'lr':
        b.head = map_pt(h, k, side); b.tail = map_pt(t, k, side)
    else:
        b.head = map_pt(h, k, side); b.tail = map_pt(t, k, side)
    b.roll = r
# roll: carry each bone's local axes along with its change of direction (keeping the roll value twists them)
if not os.environ.get('KEEP_ROLLS'):
    hand_fit.fix_rolls(eb, orig_dir, orig_z)
# keep connected chains consistent: children heads were mapped identically to parent tails
bpy.ops.object.mode_set(mode='OBJECT')

if os.environ.get('SKEL_ONLY'):
    bpy.ops.object.select_all(action='DESELECT'); tgt.select_set(True); zmesh.select_set(True)
    bpy.ops.export_scene.gltf(filepath=OUT, use_selection=True, export_format='GLB', export_animations=False, export_image_format='JPEG')
    print('SKEL_EXPORTED'); sys.exit(0)
# --- weights via watertight proxy -----------------------------------------
proxy = zmesh.copy(); proxy.data = zmesh.data.copy(); proxy.name = 'proxy'
sc.collection.objects.link(proxy)
for m in list(proxy.modifiers): proxy.modifiers.remove(m)
rm = proxy.modifiers.new('rm', 'REMESH'); rm.mode = 'VOXEL'; rm.voxel_size = VOXEL
bpy.ops.object.select_all(action='DESELECT'); proxy.select_set(True); bpy.context.view_layer.objects.active = proxy
bpy.ops.object.modifier_apply(modifier='rm')
dec = proxy.modifiers.new('d', 'DECIMATE'); dec.ratio = min(1.0, 40000 / max(1, len(proxy.data.polygons)))
bpy.ops.object.modifier_apply(modifier='d')

def drop_specks(o, frac=0.01):
    import bmesh
    bm = bmesh.new(); bm.from_mesh(o.data); bm.verts.ensure_lookup_table()
    seen = set(); comps = []
    for v in bm.verts:
        if v.index in seen: continue
        st = [v]; seen.add(v.index); c = []
        while st:
            a = st.pop(); c.append(a)
            for e in a.link_edges:
                b = e.other_vert(a)
                if b.index not in seen: seen.add(b.index); st.append(b)
        comps.append(c)
    n = len(bm.verts); kill = [v for c in comps if len(c) < frac * n for v in c]
    bmesh.ops.delete(bm, geom=kill, context='VERTS'); bm.to_mesh(o.data); bm.free()
    print('PROXY_COMPONENTS', len(comps), 'dropped verts', len(kill))

def heat(o):
    o.vertex_groups.clear()
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True); tgt.select_set(True); bpy.context.view_layer.objects.active = tgt
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    w = 0
    for v in o.data.vertices:
        if any(g.weight > 1e-4 for g in v.groups): w += 1
    return w / max(1, len(o.data.vertices))

drop_specks(proxy)
cov = heat(proxy); print('HEAT_COVERAGE', round(cov, 3))
if cov < 0.98:
    for vs in (0.02, 0.03):
        bpy.data.objects.remove(proxy)
        proxy = zmesh.copy(); proxy.data = zmesh.data.copy(); proxy.name = 'proxy'; sc.collection.objects.link(proxy)
        for m in list(proxy.modifiers): proxy.modifiers.remove(m)
        rm = proxy.modifiers.new('rm', 'REMESH'); rm.mode = 'VOXEL'; rm.voxel_size = vs
        bpy.ops.object.select_all(action='DESELECT'); proxy.select_set(True); bpy.context.view_layer.objects.active = proxy
        bpy.ops.object.modifier_apply(modifier='rm')
        drop_specks(proxy)
        cov = heat(proxy); print('HEAT_RETRY voxel', vs, 'coverage', round(cov, 3))
        if cov >= 0.98: break
empty_groups = [g.name for g in proxy.vertex_groups]
print('PROXY', len(proxy.data.vertices), 'verts', len(proxy.vertex_groups), 'groups')

# transfer to the real mesh
bpy.ops.object.select_all(action='DESELECT')
zmesh.select_set(True); bpy.context.view_layer.objects.active = zmesh
zmesh.vertex_groups.clear()
dt = zmesh.modifiers.new('dt', 'DATA_TRANSFER')
dt.object = proxy; dt.use_vert_data = True; dt.data_types_verts = {'VGROUP_WEIGHTS'}
dt.vert_mapping = 'POLYINTERP_NEAREST'; dt.layers_vgroup_select_src = 'ALL'; dt.layers_vgroup_select_dst = 'NAME'
bpy.ops.object.datalayout_transfer(modifier='dt')
bpy.ops.object.modifier_apply(modifier='dt')
bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)
# count unweighted verts
dv = zmesh.data.vertices
from mathutils.kdtree import KDTree
wv = [v.index for v in dv if any(g.weight > 1e-4 for g in v.groups)]
uw = [v.index for v in dv if v.index not in set(wv)] if len(wv) < len(dv) else []
if uw and wv:
    kd = KDTree(len(wv))
    for j, vi in enumerate(wv): kd.insert(dv[vi].co, j)
    kd.balance()
    for vi in uw:
        _, j, _ = kd.find(dv[vi].co)
        for g in dv[wv[j]].groups:
            zmesh.vertex_groups[g.group].add([vi], g.weight, 'REPLACE')
    print('FILLED', len(uw))
# plausibility pass: heat can silently drop bones (calf/foot/forearm). If a vertex's dominant bone is much
# farther than its nearest bone, replace its weights with smooth inverse-distance weights of the nearest bones.
bones = [b for b in tgt.data.bones if b.name != 'root' and 'leaf' not in b.name]
Hd = np.array([b.head_local for b in bones]); Tl = np.array([b.tail_local for b in bones])
P = np.empty(len(dv) * 3, np.float32); dv.foreach_get('co', P); P = P.reshape(-1, 3)
D = np.empty((len(P), len(bones)), np.float32)
for i in range(len(bones)):
    seg = Tl[i] - Hd[i]; L2 = max(float(seg @ seg), 1e-9)
    t = np.clip((P - Hd[i]) @ seg / L2, 0, 1)
    D[:, i] = np.linalg.norm(P - (Hd[i] + t[:, None] * seg), axis=1)
bidx = {b.name: i for i, b in enumerate(bones)}
gname = {g.index: g.name for g in zmesh.vertex_groups}
fixed = 0
for v in dv:
    dmin = float(D[v.index].min())
    if v.groups:
        g = max(v.groups, key=lambda g: g.weight); bn = gname[g.group]
        dd = float(D[v.index, bidx[bn]]) if bn in bidx else 9.0
    else:
        dd = 9.0
    if dd > 1.6 * dmin + 0.03:
        order = np.argsort(D[v.index])[:3]
        d0 = D[v.index, order[0]]
        ws = [(bones[j].name, 1.0 / (max(float(D[v.index, j]), 0.005) ** 4)) for j in order if D[v.index, j] < 1.5 * d0 + 0.02]
        tot = sum(w for _, w in ws)
        for gid in [g.group for g in v.groups]: zmesh.vertex_groups[gid].remove([v.index])  # indices first: removing shifts v.groups
        for name, w in ws:
            vg = zmesh.vertex_groups.get(name) or zmesh.vertex_groups.new(name=name)
            vg.add([v.index], w / tot, 'REPLACE')
        fixed += 1
print('PLAUSIBILITY_FIXED', fixed, 'of', len(dv))
bpy.ops.object.select_all(action='DESELECT'); zmesh.select_set(True); bpy.context.view_layer.objects.active = zmesh
try:
    bpy.ops.object.mode_set(mode='WEIGHT_PAINT')
    bpy.ops.object.vertex_group_smooth(group_select_mode='ALL', factor=0.5, repeat=2)
    print('SMOOTHED')
except Exception as e:
    print('SMOOTH_SKIPPED', e)
finally:
    bpy.ops.object.mode_set(mode='OBJECT')
bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)
# hands: finger joints onto the mesh's own fingers, then skin the hand by finger chain (see hand_fit.py)
if not os.environ.get('NO_HAND_FIT'):
    bpy.ops.object.select_all(action='DESELECT'); tgt.select_set(True); bpy.context.view_layer.objects.active = tgt
    bpy.ops.object.mode_set(mode='EDIT')
    hand_fit.fit_hands(tgt, zmesh, orig, orig_z, dense=DENSE)
    bpy.ops.object.mode_set(mode='OBJECT')
    hand_fit.skin_hands(tgt, zmesh)
    bpy.ops.object.select_all(action='DESELECT'); zmesh.select_set(True); bpy.context.view_layer.objects.active = zmesh
    bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)
unw = sum(1 for v in dv if not any(g.weight > 1e-4 for g in v.groups))
print('UNWEIGHTED', unw, 'of', len(dv))
bpy.data.objects.remove(proxy)
zmesh.parent = tgt
am = zmesh.modifiers.new('Armature', 'ARMATURE'); am.object = tgt

# --- checks ---------------------------------------------------------------
cam = bpy.data.cameras.new('c'); camo = bpy.data.objects.new('cam', cam); sc.collection.objects.link(camo); sc.camera = camo
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True
bg = w.node_tree.nodes['Background']
sc.render.engine = 'BLENDER_EEVEE'
sc.view_settings.view_transform = 'Standard'
lights = []
def light(kind, energy, color, loc, rot, size=1.0):
    l = bpy.data.lights.new('l', kind); l.energy = energy; l.color = color
    if kind == 'AREA': l.size = size
    o = bpy.data.objects.new('l', l); sc.collection.objects.link(o); o.location = loc; o.rotation_euler = rot
    lights.append(o); return o
def clear_lights():
    for o in lights: bpy.data.objects.remove(o)
    lights.clear()
H = max((zmesh.matrix_world @ Vector(c)).z for c in zmesh.bound_box)
def shoot(path, az, dist, z, res, ortho=None, lens=50, tz=None):
    sc.render.resolution_x, sc.render.resolution_y = res
    a = math.radians(az)
    camo.location = (math.sin(a) * dist, -math.cos(a) * dist, z)
    d = Vector((0, 0, tz if tz is not None else z)) - camo.location
    camo.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    if ortho: cam.type = 'ORTHO'; cam.ortho_scale = ortho
    else: cam.type = 'PERSP'; cam.lens = lens
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)

# 1. weight check: a deliberately strong pose (arms forward and bent, one knee up, chest twisted, head turned)
bg.inputs[0].default_value = (0.35, 0.36, 0.4, 1); bg.inputs[1].default_value = 0.6
light('SUN', 3.0, (1, 1, 1), (0, 0, 0), (0.8, 0, 0.5)); light('SUN', 1.5, (1, 1, 1), (0, 0, 0), (1.2, 0, -2.6))
P = tgt.pose.bones
def rot(name, axis, deg):
    pb = P[name]; pb.rotation_mode = 'XYZ'
    r = list(pb.rotation_euler); r['XYZ'.index(axis)] += math.radians(deg); pb.rotation_euler = r
POSE = [('upperarm_l', 'Z', 55), ('upperarm_r', 'Z', -55), ('lowerarm_l', 'Z', 70), ('lowerarm_r', 'Z', -70),
        ('thigh_l', 'X', -60), ('calf_l', 'X', 80), ('spine_02', 'Y', 15), ('Head', 'Y', 25), ('hand_r', 'X', 40)]
for args in POSE: rot(*args)
bpy.context.view_layer.update()
for tag, az in (('front', 0), ('side', 90), ('back', 180)):
    shoot(os.path.join(CHECK, f'pose_{tag}.png'), az, 6, H * 0.5, (420, 640), ortho=H * 1.1)
for pb in P: pb.matrix_basis.identity()
bpy.context.view_layer.update()
for tag, az in (('front', 0), ('side', 90), ('back', 180)):
    shoot(os.path.join(CHECK, f'rest_{tag}.png'), az, 6, H * 0.5, (420, 640), ortho=H * 1.1)
shoot(os.path.join(CHECK, 'face.png'), 0, 1.3, H * 0.93, (480, 480), lens=85)
clear_lights()

# 2. portrait: head and shoulders, cold blue fill from the front left, hot orange rim from behind right, transparent
bg.inputs[0].default_value = (0.02, 0.03, 0.05, 1); bg.inputs[1].default_value = 0.4
sc.render.film_transparent = True
sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Medium High Contrast'
hz = H * 0.92
light('AREA', 60, (0.55, 0.68, 1.0), (-1.2, -1.4, hz + 0.3), (math.radians(70), 0, math.radians(-40)), 1.2)
light('AREA', 220, (1.0, 0.55, 0.18), (1.0, 0.9, hz + 0.4), (math.radians(-60), 0, math.radians(140)), 0.6)
light('AREA', 90, (1.0, 0.62, 0.3), (-0.9, 0.8, hz + 0.2), (math.radians(-65), 0, math.radians(-130)), 0.5)
light('AREA', 25, (1.0, 0.85, 0.7), (0.4, -1.6, hz + 0.2), (math.radians(80), 0, math.radians(15)), 0.8)
shoot(os.path.join(CHECK, 'portrait.png'), 18, 1.75, hz - 0.03, (512, 640), lens=70, tz=hz - 0.06)
sc.render.film_transparent = False
clear_lights()
bpy.data.objects.remove(camo)

# --- export ---------------------------------------------------------------
def export(path):
    bpy.ops.object.select_all(action='DESELECT')
    tgt.select_set(True); zmesh.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path, use_selection=True, export_format='GLB', export_image_format='JPEG',
                              export_jpeg_quality=92, export_animations=False, export_skins=True,
                              export_all_influences=False, export_apply=False)
    print('EXPORTED', path, os.path.getsize(path), 'tris', tris(zmesh))
bpy.data.objects.remove(mannequin)
bpy.data.objects.remove(src)
zmesh.data.name = NAME; zmesh.name = NAME
export(os.path.join(OUTDIR, f'{NAME}.glb'))
# lite: decimate the skinned mesh further (collapse keeps and interpolates the vertex weights)
zmesh.modifiers.remove(am)
d2 = zmesh.modifiers.new('dec', 'DECIMATE'); d2.decimate_type = 'COLLAPSE'; d2.ratio = TRIS_LITE / max(1, tris(zmesh))
bpy.ops.object.select_all(action='DESELECT'); zmesh.select_set(True); bpy.context.view_layer.objects.active = zmesh
bpy.ops.object.modifier_apply(modifier='dec')
bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)
am = zmesh.modifiers.new('Armature', 'ARMATURE'); am.object = tgt
export(os.path.join(OUTDIR, f'{NAME}_lite.glb'))
print('LANDMARK_SUMMARY', json.dumps(dict(name=NAME, source_tris=src_tris, height=round(H, 3), shoulder=round(F['sh'], 3), xs=round(XS_F, 3))))
