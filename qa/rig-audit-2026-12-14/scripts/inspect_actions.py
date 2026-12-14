# Read-only: which bones do UAL2.blend actions key? Never saves.
import bpy, json, collections, re
def fcurves(a):
    out = []
    if hasattr(a, 'layers') and len(a.layers):
        for L in a.layers:
            for s in L.strips:
                for cb in s.channelbags:
                    out.extend(cb.fcurves)
    else:
        out.extend(getattr(a, 'fcurves', []))
    return out
res = {}
kinds = collections.Counter()
for a in bpy.data.actions:
    bones = set()
    for fc in fcurves(a):
        m = re.match(r'pose\.bones\["([^"]+)"\]', fc.data_path)
        if m: bones.add(m.group(1))
    deform = {b for b in bones if not re.match(r'^(ORG|MCH|DEF|VIS)-|_fk|_ik|tweak|torso|hips|chest|_master|properties|root$', b)}
    ctrl = bones - deform
    res[a.name] = {'n': len(bones), 'ctrl': len(ctrl), 'ctrl_sample': sorted(ctrl)[:25], 'other_sample': sorted(deform)[:15]}
    kinds['ctrl' if ctrl else 'deform_only'] += 1
arm = bpy.data.objects['Armature']
# IK/FK switch property values on the rig (Rigify keeps them as custom props on control bones)
props = {}
for pb in arm.pose.bones:
    for k in pb.keys():
        if 'ik' in k.lower() or 'fk' in k.lower() or 'follow' in k.lower():
            try: props[f'{pb.name}.{k}'] = float(pb[k])
            except Exception: pass
mods = {}
me = bpy.data.objects['Mannequin']
for m in me.modifiers:
    mods[m.name] = (m.type, getattr(m, 'node_group', None) and m.node_group.name, getattr(m, 'use_deform_preserve_volume', None))
print('ACT_JSON ' + json.dumps({'kinds': kinds, 'sample': {k: res[k] for k in ['A_TPose', 'Walk_Fwd_Loop', 'Idle_FoldArms_Loop', 'Bandage_Loop', 'Melee_Hook', 'Zombie_Walk_Fwd_Loop'] if k in res},
                                 'ikfk_props': props, 'mannequin_modifiers': mods,
                                 'ctrl_keyed_actions': [k for k, v in res.items() if v['ctrl']][:200]}))
