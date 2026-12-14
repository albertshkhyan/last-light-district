"""Exact plane/mesh cross-sections for landmark fitting (refit_survivor.py). Vertices are welded by position, since UV seams split them."""
import numpy as np
from mathutils import Vector

class Slicer:
    def __init__(self, V, faces):
        key = {}; canon = np.empty(len(V), int)
        for i, p in enumerate(np.round(V / 2e-4).astype(np.int64)):
            canon[i] = key.setdefault((int(p[0]), int(p[1]), int(p[2])), i)
        self.V = V
        E = set(); FE = []
        for f in faces:
            f = [int(canon[i]) for i in f]
            es = []
            for i in range(len(f)):
                a, b = f[i], f[(i + 1) % len(f)]
                if a == b: continue
                e = (a, b) if a < b else (b, a); E.add(e); es.append(e)
            FE.append(es)
        self.E = np.array(sorted(E)); eid = {e: i for i, e in enumerate(map(tuple, self.E))}
        # face -> edge ids (padded)
        m = max(len(x) for x in FE)
        self.FE = np.full((len(FE), m), -1)
        for i, es in enumerate(FE):
            for k, e in enumerate(es): self.FE[i, k] = eid[e]
    def loops(self, c, n):
        n = n / np.linalg.norm(n); sd = (self.V - c) @ n
        a, b = self.E[:, 0], self.E[:, 1]
        cross = (sd[a] > 0) != (sd[b] > 0)
        idx = np.nonzero(cross)[0]
        if not len(idx): return []
        t = sd[a[idx]] / (sd[a[idx]] - sd[b[idx]])
        pts = self.V[a[idx]] + (self.V[b[idx]] - self.V[a[idx]]) * t[:, None]
        loc = -np.ones(len(self.E), int); loc[idx] = np.arange(len(idx))
        parent = np.arange(len(idx))
        def find(i):
            while parent[i] != i: parent[i] = parent[parent[i]]; i = parent[i]
            return i
        F = loc[self.FE]; F[self.FE < 0] = -1
        for row in F[(F >= 0).sum(1) >= 2]:
            r = row[row >= 0]
            for k in range(1, len(r)):
                x, y = find(r[0]), find(r[k])
                if x != y: parent[x] = y
        groups = {}
        for i in range(len(idx)): groups.setdefault(find(i), []).append(i)
        return [pts[g] for g in groups.values() if len(g) >= 6]

def frame(n):
    n = n / np.linalg.norm(n)
    u = np.cross(n, [0, 0, 1.0]) if abs(n[2]) < 0.9 else np.cross(n, [1.0, 0, 0])
    u /= np.linalg.norm(u); v = np.cross(n, u); return u, v

def loop_stats(L, c, n):
    """centroid (3D), equivalent radius (from the 2D convex-ish spread), extents along frame axes."""
    u, v = frame(n); q = L - c
    x, y = q @ u, q @ v
    # order around centroid to get a polygon, then area centroid
    cx, cy = x.mean(), y.mean(); ang = np.arctan2(y - cy, x - cx); o = np.argsort(ang); x, y = x[o], y[o]
    x1, y1 = np.roll(x, -1), np.roll(y, -1); cr = x * y1 - x1 * y; A = cr.sum() / 2
    if abs(A) > 1e-8: cx, cy = ((x + x1) * cr).sum() / (6 * A), ((y + y1) * cr).sum() / (6 * A)
    cen = c + u * cx + v * cy
    return cen, float(np.sqrt(abs(A) / np.pi)), abs(A)

def section(sl, c, n, near=None, maxd=0.07):
    """The loop around point `near` (default c): containing it in 2D, else the one with the closest centroid."""
    near = c if near is None else near
    best = None
    for L in sl.loops(c, n):
        cen, r, A = loop_stats(L, c, n)
        d = np.linalg.norm(cen - near)
        # point-in-polygon test in the plane
        u, v = frame(n); q = L - c; x, y = q @ u, q @ v; p = near - c; px, py = p @ u, p @ v
        ang = np.arctan2(y - y.mean(), x - x.mean()); o = np.argsort(ang); x, y = x[o], y[o]
        inside = False; j = len(x) - 1
        for i in range(len(x)):
            if ((y[i] > py) != (y[j] > py)) and (px < (x[j] - x[i]) * (py - y[i]) / (y[j] - y[i] + 1e-12) + x[i]): inside = not inside
            j = i
        score = (0 if inside else 1, d)
        if (inside or d < maxd) and (best is None or score < best[0]): best = (score, cen, r, L)
    return None if best is None else (best[1], best[2], best[3])
