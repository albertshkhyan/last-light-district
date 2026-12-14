# Read-only: x-ray close-up of the left hand with every finger joint, plus a fist curl, and the spike source at arms-up.
import bpy, sys, os, math
from mathutils import Vector, Matrix, Quaternion
argv = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT, TAG = argv[:3]
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
bpy.ops.import_scene.gltf(filepath=SRC)
arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
meshes = [o for o in bpy.data.objects if o.type == 'MESH' and any(m.type == 'ARMATURE' for m in o.modifiers)]
if arm.animation_data: arm.animation_data_clear()
for pb in arm.pose.bones: pb.matrix_basis = Matrix()
bpy.context.view_layer.update()
W = lambda n: arm.matrix_world @ arm.pose.bones[n].head
sc.render.engine = 'BLENDER_WORKBENCH'; sc.display.shading.light = 'STUDIO'
sc.render.resolution_x = sc.render.resolution_y = 560
sc.world = bpy.data.worlds.new('w'); sc.world.color = (0.12, 0.13, 0.15)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
cam.data.type = 'ORTHO'
mats = {}
def mat(c):
    if c not in mats:
        m = bpy.data.materials.new(str(c)); m.diffuse_color = (*c, 1); mats[c] = m
    return mats[c]
dots = []
def build():
    for o in dots: bpy.data.objects.remove(o)
    dots.clear()
    cols = {'hand': (1, 1, 0.1), '01': (1, 0.2, 0.1), '02': (0.2, 1, 0.3), '03': (0.2, 0.5, 1), 'leaf': (1, 1, 1), 'lowerarm': (1, 0.6, 0)}
    for pb in arm.pose.bones:
        n = pb.name
        if not n.endswith('_l'): continue
        k = 'hand' if n == 'hand_l' else 'lowerarm' if n == 'lowerarm_l' else 'leaf' if 'leaf' in n else n.split('_')[1] if n.split('_')[0] in ('index', 'middle', 'ring', 'pinky', 'thumb') else None
        if not k: continue
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.006, location=arm.matrix_world @ pb.head, segments=10, ring_count=6)
        s = bpy.context.object; s.color = (*cols[k], 1); dots.append(s)
def shoot(name, center, off, scale, xray):
    cam.location = center + off; cam.rotation_euler = (-off).to_track_quat('-Z', 'Y').to_euler(); cam.data.ortho_scale = scale
    sc.display.shading.show_xray = xray; sc.display.shading.xray_alpha = 0.3
    sc.display.shading.color_type = 'OBJECT' if xray else 'TEXTURE'
    for o in meshes: o.color = (0.8, 0.8, 0.85, 1)
    for o in dots: o.hide_render = not xray
    sc.render.filepath = os.path.join(OUT, f'{TAG}_{name}.png'); bpy.ops.render.render(write_still=True)
build()
c = (W('hand_l') + W('middle_03_l')) / 2
# view onto the back of the hand: palm normal from knuckle line
x = (W('middle_01_l') - W('hand_l')).normalized(); t = (W('index_01_l') - W('pinky_01_l')).normalized()
n = x.cross(t).normalized()
if n.dot(Vector((1, 0, 0))) < 0: n = -n  # look from the outside (+X for the left hand)
shoot('hand_xray', c, n * 1.0, 0.36, True)
shoot('hand_tex', c, n * 1.0, 0.36, False)
# fist: curl every finger joint 70 deg toward the palm (axis = bone dir x palm normal toward palm)
palm_in = -n
for f in ('index', 'middle', 'ring', 'pinky'):
    for j in (1, 2, 3):
        pb = arm.pose.bones[f'{f}_0{j}_l']
        h = arm.matrix_world @ pb.head; tl = arm.matrix_world @ pb.tail
        d = (tl - h).normalized(); ax = d.cross(palm_in).normalized()
        q = Quaternion(ax, math.radians(75))
        hh = pb.head.copy(); aw = arm.matrix_world.to_3x3()
        pb.matrix = Matrix.Translation(hh) @ (aw.inverted() @ q.to_matrix() @ aw).to_4x4() @ Matrix.Translation(-hh) @ pb.matrix
        bpy.context.view_layer.update()
build()
shoot('fist_tex', c, n * 1.0 + palm_in * 0 + Vector((0, -0.6, 0)), 0.36, False)
shoot('fist_xray', c, n * 1.0 + Vector((0, -0.6, 0)), 0.36, True)
print('HAND_DONE')
