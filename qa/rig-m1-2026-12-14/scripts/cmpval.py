import json,sys
a=json.load(open('val/v1.json')); b=json.load(open('val/v2.json'))
for k in a['segment_centring']: print(' ',k.ljust(11), a['segment_centring'][k]['offset_mm'], a['segment_centring'][k]['xyz_mm'], '->', b['segment_centring'][k]['offset_mm'], b['segment_centring'][k]['xyz_mm'])
print('contamination', a['contamination'], '->', b['contamination'])
for p in b['deformation']:
    da, db = a['deformation'][p], b['deformation'][p]
    keys=[k for k in db if k not in('edge_stretch_p999','edge_squash_p001')]
    print(' ', p.ljust(20), 'stretch', da['edge_stretch_p999'], '->', db['edge_stretch_p999'], ' squash', da['edge_squash_p001'], '->', db['edge_squash_p001'], ' ', {k:(da.get(k,{}).get('p05'), db[k]['p05']) for k in keys if (da.get(k,{}).get('p05'),db[k]['p05'])!=(1.0,1.0)})
