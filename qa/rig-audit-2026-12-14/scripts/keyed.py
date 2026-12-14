import bpy, re, json
def fcs(a):
    o=[]
    for L in a.layers:
        for s in L.strips:
            for cb in s.channelbags: o.extend(cb.fcurves)
    return o
out={}
for n in ['Walk_Fwd_Loop','Pistol_Aim_Neutral','Bandage_Loop']:
    a=bpy.data.actions.get(n)
    if not a: continue
    b=sorted({re.match(r'pose\.bones\["([^"]+)"\]',f.data_path).group(1) for f in fcs(a) if f.data_path.startswith('pose.bones')})
    props=sorted({f.data_path for f in fcs(a) if '"]["' in f.data_path})
    out[n]={'bones':b,'customprops':props}
print('K '+json.dumps(out))
