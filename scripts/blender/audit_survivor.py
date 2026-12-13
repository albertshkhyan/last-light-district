"""
Audit a rigged survivor against the UAL1 source skeleton, without any runtime IK.

blender -b --factory-startup -P audit_survivor.py -- <rigged.glb> <UAL1_Standard.glb> <out_dir> [tag]

Writes <out_dir>/audit.json (hierarchy, bone lengths, rest directions, roll differences, skin weight checks) and
joint-bend renders: elbow, knee, wrist, fist, shoulder raise, each from the front and side, plus hand close-ups.
"""
import bpy, sys, os, json, math
from mathutils import Vector, Quaternion, Matrix

argv = sys.argv[sys.argv.index('--') + 1:]
SRC, UAL, OUT = argv[:3]
TAG = argv[3] if len(argv) > 3 else 'audit'
os.makedirs(OUT, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene

def imp(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]

ual_objs = imp(UAL)
ual_arm = next(o for o in ual_objs if o.type == 'ARMATURE')
for o in ual_objs:
    if o.type == 'MESH': o.hide_render = True
ual_arm.animation_data_clear() if ual_arm.animation_data else None
tgt_objs = imp(SRC)
arm = next(o for o in tgt_objs if o.type == 'ARMATURE')
body = max((o for o in tgt_objs if o.type == 'MESH'), key=lambda o: len(o.vertex_groups))
# the UAL armature in its rest pose
for pb in ual_arm.pose.bones: pb.matrix_basis = Matrix()
for pb in arm.pose.bones: pb.matrix_basis = Matrix()
bpy.context.view_layer.update()

report = {'tag': TAG, 'bones': {}, 'hierarchy_mismatch': [], 'missing': [], 'extra': []}
sb = {b.name: b for b in ual_arm.data.bones}
tb = {b.name: b for b in arm.data.bones}
report['missing'] = sorted(set(sb) - set(tb))
report['extra'] = sorted(set(tb) - set(sb))
H_s = max((ual_arm.matrix_world @ b.head_local).z for b in sb.values())
H_t = max((arm.matrix_world @ b.head_local).z for b in tb.values())

def frame(obj, b):
    m = obj.matrix_world.to_3x3() @ b.matrix_local.to_3x3()
    return m.normalized()

for name, t in tb.items():
    s = sb.get(name)
    if not s: continue
    if (s.parent.name if s.parent else None) != (t.parent.name if t.parent else None):
        report['hierarchy_mismatch'].append(name)
    ms, mt = frame(ual_arm, s), frame(arm, t)
    ys, yt = ms.col[1], mt.col[1]
    # twist: align the target's bone axis onto the source's, then compare the X axes about that axis
    q = yt.rotation_difference(ys)
    xt = q @ mt.col[0]
    xs = ms.col[0]
    twist = math.degrees(math.atan2(ys.dot(xt.cross(xs)), xt.dot(xs)))
    report['bones'][name] = {
        'len_ratio': round((t.length / max(s.length, 1e-6)) / (H_t / H_s), 3),
        'dir_deg': round(math.degrees(ys.angle(yt)), 1),
        'twist_deg': round(twist, 1),
    }

# --- skin weights --------------------------------------------------------------------------------------------
dg = bpy.context.evaluated_depsgraph_get()
me = body.data
gname = {g.index: g.name for g in body.vertex_groups}
mw = body.matrix_world
seg = {}
for b in tb.values():
    seg[b.name] = (arm.matrix_world @ b.head_local, arm.matrix_world @ b.tail_local)
def dist_seg(p, a, c):
    ab = c - a; t = max(0.0, min(1.0, (p - a).dot(ab) / max(ab.length_squared, 1e-12)))
    return (a + ab * t - p).length
weights = {}
far = {}
nonorm = 0
maxinf = 0
for v in me.vertices:
    p = mw @ v.co
    tot = 0; n = 0
    for g in v.groups:
        if g.weight < 1e-4: continue
        n += 1; tot += g.weight
        bn = gname[g.group]
        if g.weight > 0.3 and bn in seg:
            d = dist_seg(p, *seg[bn])
            w = weights.setdefault(bn, [0, 0.0])
            w[0] += 1; w[1] = max(w[1], d)
            # a vertex driven mostly by a bone it is far from moves wildly when that bone turns
            lim = 0.035 if bn.split('_')[0] in ('thumb', 'index', 'middle', 'ring', 'pinky') else 0.25
            if d > lim: far.setdefault(bn, []).append(round(d, 3))
    maxinf = max(maxinf, n)
    if n and abs(tot - 1) > 0.02: nonorm += 1
report['weights'] = {bn: {'verts': w[0], 'max_dist': round(w[1], 3)} for bn, w in sorted(weights.items())}
report['far_verts'] = {bn: {'count': len(d), 'max': max(d)} for bn, d in far.items()}
report['unnormalised'] = nonorm
report['max_influences'] = maxinf
fingers = [n for n in tb if n.split('_')[0] in ('thumb', 'index', 'middle', 'ring', 'pinky')]
report['finger_bones_without_verts'] = [n for n in fingers if n not in weights]

# finger joints inside the mesh: cast rays around each finger joint; a joint outside the hand's skin is misplaced
from mathutils.bvhtree import BVHTree
ev = body.evaluated_get(dg)
bvh = BVHTree.FromObject(ev, dg)
inside = {}
for n in fingers + ['hand_l', 'hand_r', 'lowerarm_l', 'lowerarm_r', 'calf_l', 'calf_r', 'foot_l', 'foot_r']:
    if n not in tb: continue
    p = arm.matrix_world @ tb[n].head_local
    lp = mw.inverted() @ p
    hits = 0; near = 9.0
    for d in (Vector((1, 0, 0)), Vector((-1, 0, 0)), Vector((0, 1, 0)), Vector((0, -1, 0)), Vector((0, 0, 1)), Vector((0, 0, -1))):
        r = bvh.ray_cast(lp, d, 0.3)
        if r[0] is not None:
            hits += 1; near = min(near, r[3])
    inside[n] = {'enclosed_dirs': hits, 'nearest_skin': round(near, 3)}
report['joint_inside_mesh'] = inside

with open(os.path.join(OUT, 'audit.json'), 'w') as f:
    json.dump(report, f, indent=1)

# --- joint-bend renders (rest frame + single-joint rotations, no IK) ------------------------------------------
sc.render.engine = 'BLENDER_EEVEE_NEXT' if 'BLENDER_EEVEE_NEXT' in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items] else 'BLENDER_EEVEE'
sc.render.resolution_x = 640; sc.render.resolution_y = 800
sc.view_settings.view_transform = 'AgX' if 'AgX' in [i.identifier for i in sc.view_settings.bl_rna.properties['view_transform'].enum_items] else 'Filmic'
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = (0.32, 0.34, 0.38, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 1.2
for loc, e in (((2, -3, 3), 600), ((-3, -2, 2), 300), ((0, 3, 3), 300)):
    L = bpy.data.objects.new('L', bpy.data.lights.new('L', 'AREA')); L.data.energy = e; L.data.size = 3
    L.location = loc; L.rotation_euler = (Vector((0, 0, 1)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler(); sc.collection.objects.link(L)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam

def look(target, offset, lens=50):
    cam.data.lens = lens
    cam.location = target + offset
    cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()

def pose(rots):
    for pb in arm.pose.bones: pb.matrix_basis = Matrix()
    for bn, axis, deg in rots:
        pb = arm.pose.bones.get(bn)
        if not pb: continue
        pb.rotation_mode = 'XYZ'
        r = list(pb.rotation_euler); r['XYZ'.index(axis)] += math.radians(deg); pb.rotation_euler = r
    bpy.context.view_layer.update()

def bone_world(n):
    pb = arm.pose.bones[n]; return arm.matrix_world @ pb.head

def shot(name, target, offset, lens=50):
    look(target, offset, lens)
    sc.render.filepath = os.path.join(OUT, f'{name}.png')
    bpy.ops.render.render(write_still=True)

# fist: every finger joint curled about its local X (UAL finger bones curl about X)
FIST = [(f'{f}_0{j}_{s}', 'X', 70 if f != 'thumb' else 30) for f in ('index', 'middle', 'ring', 'pinky', 'thumb') for j in (1, 2, 3) for s in 'lr']
TESTS = {
    'rest': [],
    'elbow90': [('lowerarm_l', 'X', 0), ('lowerarm_r', 'X', 0)],
    'fist': FIST,
}
# the elbow and knee bend axes: find the local axis that swings the child forward (toward -Y, the model faces -Y)
def bend_axis(bn, child, want):
    best = None
    for ax in 'XZ':
        for sgn in (1, -1):
            pose([(bn, ax, 60 * sgn)])
            p = bone_world(child) - bone_world(bn)
            score = p.dot(want)
            if best is None or score > best[0]: best = (score, ax, sgn)
    pose([])
    return best[1], best[2]
ax_e, sg_e = bend_axis('lowerarm_l', 'hand_l', Vector((0, -1, 0.3)))
# finger flexion: the local axis and sign that swing each fingertip toward the palm side
def palm_normal(sd):
    w = bone_world(f'hand_{sd}'); m = bone_world(f'middle_01_{sd}')
    th = bone_world(f'index_01_{sd}') - bone_world(f'pinky_01_{sd}')
    x = (m - w).normalized(); n = x.cross(th).normalized() if sd == 'l' else th.cross(x).normalized()
    return n
FIST = []
for sd in 'lr':
    pn = palm_normal(sd)
    for f in ('index', 'middle', 'ring', 'pinky', 'thumb'):
        for j in (1, 2, 3):
            bn = f'{f}_0{j}_{sd}'; child = f'{f}_0{j + 1}_{sd}' if j < 3 else f'{f}_04_leaf_{sd}'
            want = pn if f != 'thumb' else (pn + (bone_world(f'pinky_01_{sd}') - bone_world(f'thumb_01_{sd}')).normalized()).normalized()
            ax, sg = bend_axis(bn, child, want)
            FIST.append((bn, ax, sg * (75 if f != 'thumb' else (25 if j == 1 else 40))))
TESTS['fist'] = FIST
ax_k, sg_k = bend_axis('calf_l', 'foot_l', Vector((0, 1, 0)))
report['bend_axes'] = {'elbow': [ax_e, sg_e], 'knee': [ax_k, sg_k]}
TESTS['elbow90'] = [(f'lowerarm_{s}', ax_e, 90 * sg_e) for s in 'lr']
TESTS['knee90'] = [('thigh_l', ax_k, -sg_k * 70), ('calf_l', ax_k, sg_k * 100), ('thigh_r', ax_k, -sg_k * 20)]
TESTS['wrist'] = [(f'lowerarm_{s}', ax_e, 70 * sg_e) for s in 'lr'] + [('hand_l', 'Z', 45), ('hand_r', 'Z', -45), ('hand_l', 'X', 30), ('hand_r', 'X', 30)]
TESTS['shoulder'] = [('upperarm_l', ax_e, 70 * sg_e), ('upperarm_r', ax_e, -40 * sg_e)]
with open(os.path.join(OUT, 'audit.json'), 'w') as f:
    json.dump(report, f, indent=1)

top = H_t
for t, rots in TESTS.items():
    pose(rots)
    if t in ('rest', 'elbow90', 'knee90', 'shoulder'):
        c = Vector((0, 0, top * 0.52))
        shot(f'{t}_front', c, Vector((0, -4.6, 0.2)), 50)
        shot(f'{t}_side', c, Vector((4.6, 0, 0.2)), 50)
    if t in ('rest', 'fist', 'wrist', 'elbow90'):
        for s in 'lr':
            hp = arm.matrix_world @ arm.pose.bones[f'middle_01_{s}'].head
            hp = (hp + bone_world(f'hand_{s}')) / 2
            sx = 1 if s == 'l' else -1
            shot(f'{t}_hand_{s}_out', hp, Vector((sx * 0.45, -0.15, 0.05)), 60)
            shot(f'{t}_hand_{s}_front', hp, Vector((0, -0.48, 0.05)), 60)
print('AUDIT_DONE')
