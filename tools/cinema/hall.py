"""Geometry of the SK Vision cinema. Everything in metres: x right, y up, the screen is at z = 0 and you look towards -z.

Two kinds of surfaces:
  patches  big smooth surfaces (floor, walls, ceiling ...): a grid of points, lit by a light map
  meshes   seats, lamps, steps, rails ...: lit per corner point ("vertex")"""
import numpy as np
from skimage import measure
import fast_simplification

rng = np.random.default_rng(7)
# ---- the hall. 17 m wide 16:9 screen, seen at 55 degrees from the best seat, 11 raked rows
HW, ZB, CEIL = 10.45, 22.6, 12.2
SW, SH, SB, RS = 17.0, 17.0 * 9 / 16, .9, 40.0          # screen width, height, bottom edge, curve radius
ROWS, PITCH, RISE, Z0, RC = 11, 1.3, .34, 7.2, 45.0      # RC: rows bend towards the screen
SEATW, AISLE, NC, NS = .76, 1.25, 9, 6                  # seat width, aisle width, seats in the middle / side blocks
AX = NC * SEATW / 2 + AISLE / 2                         # middle of an aisle
VROW = 7
bend = lambda x: -np.asarray(x) ** 2 / (2 * RC)
zf = lambda i: Z0 + PITCH * i - .8                      # front edge of row i
seat_y = lambda i: RISE * i
EYE = np.array([0, seat_y(VROW) + 1.15, Z0 + PITCH * VROW - .02])
screen_z = lambda x: RS - np.sqrt(RS * RS - np.asarray(x) ** 2)
def slope(z): return np.clip((np.asarray(z) - zf(0)) / PITCH, 0, ROWS - .4) * RISE          # the floor as one smooth ramp

M = dict(drape=0, carpet=1, wood=2, ceiling=3, black=4, panel=5, velvet=6, leather=7, shell=8, metal=9, matte=10, sconce=11, step=12, exit=13, down=14, screen=15, disc=16)
ALB = np.array([[.30, .040, .043], [.075, .022, .024], [.16, .07, .035], [.16, .15, .14], [.012, .011, .012], [.085, .03, .032], [.31, .036, .042], [.035, .03, .03], [.045, .043, .046],
                [.45, .43, .4], [.03, .03, .032], [.6, .5, .4], [.5, .5, .5], [.5, .2, .2], [.6, .55, .5], [.62, .62, .62], [.7, .68, .64]], 'f4')

# ------------------------------------------------------------------ patches
class Patch:
    """pos[j, i] grid; tw x th = light map texels; det = metres of detail texture along u and v (or explicit arrays)"""
    def __init__(s, pos, mat, tw, th, flip=False, uv=None, face=None):
        s.pos, s.mat, s.tw, s.th = np.asarray(pos, 'f8'), M[mat], int(tw), int(th)
        du = np.gradient(s.pos, axis=1); dv = np.gradient(s.pos, axis=0); n = np.cross(du, dv); n /= np.maximum(np.linalg.norm(n, axis=2, keepdims=True), 1e-9)
        if face is not None and (n.reshape(-1, 3) @ np.asarray(face, 'f8')).mean() < 0: flip = True
        s.flip = flip; s.nrm = -n if flip else n
        if uv is None:
            lu = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(s.pos.mean(0), axis=0), axis=1))]); lv = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(s.pos.mean(1), axis=0), axis=1))])
            uv = np.stack(np.meshgrid(lu, lv), 2)
        s.uv = uv
    def tris(s):
        h, w = s.pos.shape[:2]; a = (np.arange(h - 1)[:, None] * w + np.arange(w - 1)).ravel(); q = np.stack([a, a + 1, a + w + 1, a, a + w + 1, a + w], 1).reshape(-1, 3)
        return q[:, ::-1] if s.flip else q

def grid(us, vs, f): u, v = np.meshgrid(us, vs); return np.stack(np.broadcast_arrays(*f(u, v)), 2).astype('f8')

def pleats(length, seed, w0=.27, w1=.4):
    """uneven folds of a heavy curtain: returns phase(s) with one turn per fold, and a depth factor per fold"""
    r = np.random.default_rng(seed); w = r.uniform(w0, w1, int(length / w0) + 4); e = np.concatenate([[0], np.cumsum(w)]); a = r.uniform(.75, 1.1, len(e))
    return (lambda s: np.interp(s, e, np.arange(len(e)))), (lambda s: np.interp(s, e, a)), e

def drape(seed, length, ys, tex, place, mat='drape', amp=.095, seg=8, face=None):
    ph, am, e = pleats(length, seed); n = np.searchsorted(e, length); s = np.unique(np.clip(np.interp(np.arange(0, n * seg + 1) / seg, np.arange(len(e)), e), 0, length))
    v = np.linspace(0, 1, ys); S, V = np.meshgrid(s, v)
    wob = .16 * np.sin(V * 3.1 + ph(S) * .7 + seed) * (1 - V) + .05 * np.sin(V * 9 + ph(S) * 1.9)
    c = .5 + .5 * np.cos(2 * np.pi * (ph(S) + wob)); d = amp * am(S) * (c ** .75 * .9 + .1 * np.cos(4 * np.pi * (ph(S) + wob) + 1)) * (.72 + .28 * (1 - V) ** .5)
    pos = place(S, V, d); arc = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(pos[ys // 2], axis=0), axis=1))]); h = np.linalg.norm(np.diff(pos.mean(1), axis=0), axis=1).sum()
    return Patch(pos, mat, *tex, uv=np.stack(np.meshgrid(arc, v * h), 2), face=face)

def patches():
    P = []; xs = np.linspace(-HW, HW, 41)
    stage = lambda x: 2.3 + bend(x) * .6
    P.append(Patch(grid(xs, np.linspace(0, 1, 9), lambda x, v: (x, 0 * x, stage(x) + (zf(0) + bend(x) - stage(x)) * v)), 'carpet', 330, 66, uv=grid(xs, np.linspace(0, 1, 9), lambda x, v: (x, (zf(0) - 2.3) * v, 0 * x))[..., :2], face=(0, 1, 0)))
    for i in range(ROWS):
        z1 = (lambda x: ZB + 0 * x) if i == ROWS - 1 else (lambda x, i=i: zf(i + 1) + bend(x))
        P.append(Patch(grid(xs, np.linspace(0, 1, 5), lambda x, v: (x, 0 * x + seat_y(i), zf(i) + bend(x) + (z1(x) - zf(i) - bend(x)) * v)), 'carpet', 470, 60 if i == ROWS - 1 else 30, uv=grid(xs, np.linspace(0, 1, 5), lambda x, v: (x, zf(i) + PITCH * v, 0 * x))[..., :2], face=(0, 1, 0)))
        if i: P.append(Patch(grid(xs, np.linspace(0, 1, 2), lambda x, v: (x, seat_y(i - 1) + RISE * v, 0 * x + zf(i) + bend(x))), 'carpet', 470, 8, uv=grid(xs, np.linspace(0, 1, 2), lambda x, v: (x, RISE * v, 0 * x))[..., :2], face=(0, 0, -1)))
    # stage: polished wood that mirrors the film, with a rounded front edge
    a = np.linspace(0, np.pi / 2, 6); prof = [(0, .5)] + [(-.05 + .05 * np.sin(t), .45 + .05 * np.cos(t)) for t in a] + [(0, 0)]
    P.append(Patch(grid(xs, np.linspace(0, 1, 6), lambda x, v: (x, 0 * x + .5, -.1 + (stage(x) + .05) * v)), 'wood', 440, 50, uv=grid(xs, np.linspace(0, 1, 6), lambda x, v: (x, 2.3 * v, 0 * x))[..., :2], face=(0, 1, 0)))
    pr = np.array(prof[1:]); P.append(Patch(np.stack([np.stack([xs, 0 * xs + y, stage(xs) + z], 1) for z, y in pr]), 'velvet', 440, 14, face=(0, 0, 1)))
    # side walls: padded panels below, a trim, then heavy pleated curtains (reference pictures 1 and 3)
    for sx, sd in ((-1, 11), (1, 23)):
        zs = np.linspace(2.2, ZB, 64)
        P.append(Patch(grid(zs, np.linspace(0, 1, 4), lambda z, v: (0 * z + sx * HW, slope(z) - .3 + 1.5 * v, z)), 'panel', 480, 32, uv=grid(zs, np.linspace(0, 1, 4), lambda z, v: (z, 1.5 * v, 0 * z))[..., :2], face=(-sx, 0, 0)))
        P.append(drape(sd, ZB - 2.2, 12, (800, 176), lambda s, v, d: np.stack([sx * (HW - .02 - d), slope(s + 2.2) + 1.24 + (CEIL - .2 - slope(s + 2.2) - 1.24) * v, s + 2.2], 2), face=(-sx, 0, 0)))
        # dark curtains that frame the screen (video 1)
        P.append(drape(sd + 5, 3.0, 8, (96, 150), lambda s, v, d: np.stack([sx * (HW - 2.05 + s * .72 + d * .5), -.05 + (CEIL + .05) * v, 2.25 - np.cos(s / 3 * np.pi / 2) * 1.25 + d * .7], 2), mat='black', amp=.12, face=(0, 0, 1)))
    # wall behind the screen, the screen itself
    P.append(Patch(grid(np.linspace(-HW, HW, 9), np.linspace(0, CEIL, 7), lambda x, y: (x, y, 0 * x - .3)), 'black', 96, 60, face=(0, 0, 1)))
    P.append(Patch(grid(np.linspace(-SW / 2, SW / 2, 25), np.linspace(SB, SB + SH, 9), lambda x, y: (x, y, screen_z(x))), 'screen', 96, 54, face=(0, 0, 1)))
    # ceiling: long acoustic panels, each tilted a little towards the screen
    z, y = [0.], [CEIL - .5]; z.append(2.2); y.append(CEIL - .5); k = (ZB - 2.2) / 5
    for i in range(5): z += [2.2 + k * i + .02, 2.2 + k * i + .1, 2.2 + k * (i + .5), 2.2 + k * (i + 1) - .08]; y += [CEIL - .06, CEIL, CEIL - .24, CEIL - .5]
    z.append(ZB); y.append(CEIL - .52); z, y = np.array(z), np.array(y)
    P.append(Patch(np.stack([np.stack([xs, 0 * xs + b, 0 * xs + a], 1) for a, b in zip(z, y)]), 'ceiling', 300, 330, uv=np.stack(np.meshgrid(xs, z), 2), face=(0, -1, 0)))
    P.append(Patch(grid(np.linspace(-HW, HW, 25), np.linspace(seat_y(ROWS - 1), CEIL, 9), lambda x, y: (x, y, 0 * x + ZB)), 'panel', 300, 130, uv=grid(np.linspace(-HW, HW, 25), np.linspace(seat_y(ROWS - 1), CEIL, 9), lambda x, y: (x, y, 0 * x))[..., :2], face=(0, 0, -1)))
    return P

# ------------------------------------------------------------------ meshes
class Mesh:
    def __init__(s): s.v, s.n, s.f, s.m, s.c = [], [], [], [], 0
    def add(s, v, n, f, mat): s.v.append(np.asarray(v, 'f8')); s.n.append(np.asarray(n, 'f8')); s.f.append(np.asarray(f) + s.c); s.m.append(np.full(len(v), M[mat] if isinstance(mat, str) else mat)); s.c += len(v); return s
    def done(s): s.v, s.n, s.f, s.m = np.concatenate(s.v), np.concatenate(s.n), np.concatenate(s.f), np.concatenate(s.m); s.n /= np.maximum(np.linalg.norm(s.n, axis=1, keepdims=True), 1e-9); return s

def rot(ax=0, ay=0, az=0):
    c, s = np.cos, np.sin
    return np.array([[c(ay), 0, s(ay)], [0, 1, 0], [-s(ay), 0, c(ay)]]) @ np.array([[1, 0, 0], [0, c(ax), -s(ax)], [0, s(ax), c(ax)]]) @ np.array([[c(az), -s(az), 0], [s(az), c(az), 0], [0, 0, 1]])

def bevel_box(c, h, b, mat, R=np.eye(3), nx=1):
    """box with real bevels: flat faces, rounded-looking edges. nx: cuts along x, for long boxes"""
    h = np.asarray(h, 'f8'); V, N, F = [], [], []
    def quad(p, n):
        k = len(V); V.extend(p); N.extend(n); F.extend([[k, k + 1, k + 2], [k, k + 2, k + 3]])
    ids = {}
    for ax in range(3):
        for sg in (-1, 1):
            a, d = (ax + 1) % 3, (ax + 2) % 3; n = np.zeros(3); n[ax] = sg; cor = []
            for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                p = np.zeros(3); p[ax] = sg * h[ax]; p[a] = i * (h[a] - b); p[d] = j * (h[d] - b); cor.append(p); key = [0, 0, 0]; key[ax], key[a], key[d] = sg, i, j; ids[(ax, *key)] = p
            if sg < 0: cor = cor[::-1]
            cuts = nx if a == 0 or d == 0 else 1
            if cuts == 1: quad(cor, [n] * 4)
            else:
                xs = np.linspace(-(h[0] - b), h[0] - b, cuts + 1)
                for q in range(cuts):
                    cc = [p.copy() for p in cor]
                    for p in cc: p[0] = xs[q] if p[0] < 0 else xs[q + 1]
                    quad(cc, [n] * 4)
    E = np.eye(3)
    for ax in range(3):                                  # 12 edges
        a, d = (ax + 1) % 3, (ax + 2) % 3
        for i in (-1, 1):
            for j in (-1, 1):
                def pt(face, e): key = [0, 0, 0]; key[ax], key[a], key[d] = e, i, j; return ids[(face, *key)]
                p = [pt(a, -1), pt(a, 1), pt(d, 1), pt(d, -1)]; n = [E[a] * i, E[a] * i, E[d] * j, E[d] * j]
                if np.dot(np.cross(p[1] - p[0], p[2] - p[0]), E[a] * i + E[d] * j) < 0: p, n = p[::-1], n[::-1]
                for q in range(nx if ax == 0 else 1):         # long boxes are cut here too, or the lens could not bend them
                    if ax or nx == 1: quad(p, n); break
                    x0, x1 = (-(h[0] - b) + 2 * (h[0] - b) * t / nx for t in (q, q + 1)); cc = [e.copy() for e in p]
                    for e in cc: e[0] = x0 if e[0] < 0 else x1
                    quad(cc, n)
    for s in np.array(np.meshgrid([-1, 1], [-1, 1], [-1, 1])).T.reshape(-1, 3):          # 8 corners
        p = [ids[(ax, *s)] for ax in range(3)]; n = [E[ax] * s[ax] for ax in range(3)]
        if np.dot(np.cross(p[1] - p[0], p[2] - p[0]), s) < 0: p, n = p[::-1], n[::-1]
        k = len(V); V.extend(p); N.extend(n); F.append([k, k + 1, k + 2])
    return np.array(V) @ R.T + np.asarray(c), np.array(N) @ R.T, np.array(F), mat

def tube(path, r, mat, seg=10, caps=True):
    path = np.asarray(path, 'f8'); t = np.gradient(path, axis=0); t /= np.linalg.norm(t, axis=1, keepdims=True); up = np.where(np.abs(t[:, 1:2]) > .9, [[1., 0, 0]], [[0, 1., 0]]); a = np.cross(t, up); a /= np.linalg.norm(a, axis=1, keepdims=True); b = np.cross(t, a)
    r = np.broadcast_to(np.asarray(r, 'f8'), len(path)); q = np.linspace(0, 2 * np.pi, seg + 1); n = a[:, None] * np.cos(q)[None, :, None] + b[:, None] * np.sin(q)[None, :, None]; v = path[:, None] + n * r[:, None, None]
    k = (np.arange(len(path) - 1)[:, None] * (seg + 1) + np.arange(seg)).ravel(); f = np.stack([k, k + 1, k + seg + 2, k, k + seg + 2, k + seg + 1], 1).reshape(-1, 3)
    V, N, F = [v.reshape(-1, 3)], [n.reshape(-1, 3)], [f]; c = len(V[0])
    if caps:
        for e, sg in ((0, -1), (-1, 1)):
            V.append(np.concatenate([path[e][None], v[e]])); N.append(np.repeat(t[e][None] * sg, seg + 2, 0)); g = np.stack([np.full(seg, c), c + 1 + np.arange(seg), c + 2 + np.arange(seg)], 1); F.append(g if sg > 0 else g[:, ::-1]); c += seg + 2
    F = np.concatenate(F); V = np.concatenate(V); N = np.concatenate(N)
    fn = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]]); bad = (fn * N[F].mean(1)).sum(1) < 0; F[bad] = F[bad][:, ::-1]
    return V, N, F, mat

SCONCE_Z = [4.6, 7.8, 11.0, 14.2, 17.4, 20.6]; SPEAK_Z = [6.2, 9.4, 12.6, 15.8, 19.0]
sconce_y = lambda z: slope(z) + 3.0
DOWN = [(x, z) for z in np.linspace(4.2, 20.6, 5) for x in (-7.5, -2.5, 2.5, 7.5)]
COVE = [2.2 + (ZB - 2.2) / 5 * i + .06 for i in range(5)]
def ceil_y(z): k = (ZB - 2.2) / 5; return CEIL - .5 * (((z - 2.2) / k) % 1)

def props():
    m = Mesh()
    for sx in (-1, 1):
        for z in SCONCE_Z:                               # up / down wall lamps
            y, x = sconce_y(z), sx * (HW - .30)
            m.add(*tube([[x, y - .15, z], [x, y - .147, z], [x, y + .147, z], [x, y + .15, z]], [.052, .06, .06, .052], 'metal', 14, False)); m.add(*bevel_box((sx * (HW - .16), y, z), (.12, .03, .03), .006, 'metal'))
            for s in (-1, 1): m.add(*tube([[x, y + s * .12, z], [x, y + s * .135, z]], .05, 'sconce', 14))
        for z in SPEAK_Z:                                # surround speakers
            y = slope(z) + 5.3; R = rot(ax=0, ay=0, az=sx * .32); m.add(*bevel_box((sx * (HW - .36), y, z), (.17, .27, .2), .022, 'matte', R)); m.add(*bevel_box(np.array([sx * (HW - .36), y, z]) + R @ np.array([-sx * .172, 0, 0]), (.006, .235, .165), .004, 'black', R)); m.add(*bevel_box((sx * (HW - .14), y + .05, z), (.1, .03, .05), .006, 'metal'))
        zs = np.linspace(2.3, ZB - .05, 46)              # trim on top of the panels, and a hand rail
        for a, b in zip(zs[:-1], zs[1:]):
            p = np.array([[sx * (HW - .05), slope(q) + 1.21, q] for q in (a, b)]); d = p[1] - p[0]; L = np.linalg.norm(d); m.add(*bevel_box(p.mean(0), (.05, .035, L / 2), .012, 'wood', rot(ax=-np.arctan2(d[1], d[2]))))
        rail = np.array([[sx * (HW - .13), slope(q) + .92, q] for q in np.linspace(6.4, ZB - 1.4, 24)]); m.add(*tube(rail, .021, 'metal', 10))
        for q in rail[1::4]: m.add(*tube([q + [0, -.02, 0], q + [sx * .07, -.06, 0], q + [sx * .13, -.06, 0]], .009, 'metal', 6, False))
        # exit door and sign beside the screen
        X, zc = sx * (HW - .11), 4.0                       # deep enough to stand in front of the folds
        m.add(*bevel_box((X + sx * .035, 1.07, zc), (.07, 1.07, .5), .012, 'matte')); m.add(*bevel_box((X + sx * .015, 2.2, zc), (.085, .05, .6), .012, 'matte'))
        for s in (-1, 1): m.add(*bevel_box((X + sx * .015, 1.1, zc + s * .56), (.085, 1.14, .045), .012, 'matte'))
        m.add(*bevel_box((X - sx * .06, 1.02, zc - .2), (.02, .02, .22), .008, 'metal')); m.add(*bevel_box((X - sx * .06, 2.46, zc), (.045, .115, .24), .012, 'matte')); m.add(*bevel_box((X - sx * .108, 2.46, zc), (.004, .09, .215), .002, 'exit'))
        for i in range(1, ROWS):                         # aisle: a half step in front of every row, with a light line in the edge
            z = zf(i) + float(bend(AX)); y = seat_y(i); a = AX * .985 / RC; R = rot(ay=sx * a)
            m.add(*bevel_box((sx * AX, y - RISE * .75, z - .2), (AISLE / 2 - .02, RISE * .25, .2), .014, 'carpet', R, 4))
            for yy, zz in ((y - RISE * .5, z - .4), (y, z)): m.add(*bevel_box((sx * AX, yy - .012, zz - .004), (AISLE / 2 - .03, .013, .012), .004, 'metal', R, 2)); m.add(*bevel_box((sx * AX, yy - .034, zz - .003), (AISLE / 2 - .06, .005, .005), .002, 'step', R, 2))
    for x, z in DOWN: y = float(ceil_y(z)); m.add(*tube([[x, y - .012, z], [x, y + .004, z]], [.085, .1], 'metal', 16)); m.add(*tube([[x, y - .016, z], [x, y - .01, z]], .06, 'down', 14))
    for z in COVE: m.add(*bevel_box((0, CEIL - .2, z), (HW - .35, .016, .012), .005, 'down', nx=40)); m.add(*bevel_box((0, CEIL - .235, z + .012), (HW - .33, .022, .03), .006, 'matte', nx=40))      # light lines in the steps of the ceiling
    m.add(*bevel_box((0, 9.3, ZB - .03), (.62, .36, .05), .02, 'matte')); m.add(*bevel_box((0, 9.3, ZB - .075), (.5, .25, .012), .006, 'shell'))      # projection window
    return m.done()

# ---- the seat, modelled as soft solids (distance fields), so cushions swell and edges are round
def rbox(p, c, h, r): q = np.abs(p - np.asarray(c, 'f4')) - np.asarray(h, 'f4') + r; return np.linalg.norm(np.maximum(q, 0), axis=-1) + np.minimum(q.max(-1), 0) - r
def plate(p, c, h, corner, r):                           # rounded outline in x/y, thickness in z
    q = np.abs(p - np.asarray(c, 'f4')); a = q[..., :2] - np.asarray(h[:2], 'f4') + corner; d = np.linalg.norm(np.maximum(a, 0), axis=-1) + np.minimum(a.max(-1), 0) - corner; w = np.stack([d + r, q[..., 2] - h[2] + r], -1)
    return np.linalg.norm(np.maximum(w, 0), axis=-1) + np.minimum(w.max(-1), 0) - r
def groove(x, at, w, d): return d * np.exp(-((x - at) / w) ** 2)
TILT = .27
def back(p):                                             # into the frame of the tilted backrest: y along it, z out of its back
    y, z = p[..., 1] - .40, p[..., 2] - .10; c, s = np.cos(TILT), np.sin(TILT); return np.stack([p[..., 0], y * c + z * s, z * c - y * s], -1)
def cushion(p):
    q = p.copy(); q[..., 1] += .07 * (p[..., 2] + .2); d = rbox(q, (0, .375, -.235), (.312, .085, .315), .058); x, z = p[..., 0], p[..., 2]
    d -= .02 * np.clip(1 - (x / .31) ** 2, 0, 1) * np.clip(1 - ((z + .24) / .32) ** 2, 0, 1); d += groove(z, -.42, .010, .012) + groove(np.abs(x), .235, .008, .009) * (z > -.42)
    return d + .0022 * np.sin(z * 34 + 9 * x * x) * np.exp(-(x / .16) ** 2)
def pad(p):
    q = back(p); x, y = q[..., 0], q[..., 1]; d = plate(q, (0, .37, -.045), (.318, .385, .072), .12, .05)
    d -= .022 * np.clip(1 - (x / .30) ** 2, 0, 1) * np.exp(-((y - .63) / .10) ** 2) + .013 * np.clip(1 - (x / .3) ** 2, 0, 1) * np.exp(-((y - .17) / .13) ** 2)
    f = q[..., 2] < -.03; d += (groove(y, .50, .009, .013) + groove(y, .335, .008, .010) + groove(y, .19, .008, .009) + groove(np.abs(x), .245, .008, .009)) * f
    return d + .0016 * np.sin(x * 30 + y * 22) * f
def shell(p):
    q = back(p); x, y = q[..., 0], q[..., 1]; q = q.copy(); q[..., 2] += .10 * x * x; d = plate(q, (0, .315, .052), (.335, .43, .026), .13, .02); return d + groove(y, .14, .006, .005) * (q[..., 2] > .05)
def foot(p):
    y, z = p[..., 1] - .24, p[..., 2] + .575; c, s = np.cos(-.32), np.sin(-.32); q = np.stack([p[..., 0], y * c + z * s, z * c - y * s], -1); return rbox(q, (0, 0, 0), (.30, .155, .042), .034) + groove(q[..., 1], .02, .009, .009) * (q[..., 2] < 0)
def base(p): return rbox(p, (0, .15, -.14), (.27, .15, .26), .03)
AXS = SEATW / 2
def arm(p):
    d = rbox(p, (AXS, .575, -.185), (.058, .048, .335), .036) - .006 * np.clip(1 - ((p[..., 2] + .1) / .2) ** 2, 0, 1); r = np.hypot(p[..., 0] - AXS, p[..., 2] + .405); return np.maximum(d, -np.maximum(r - .040, .53 - p[..., 1]))
def side(p): return rbox(p, (AXS, .28, -.15), (.034, .28, .27), .02)
PARTS = [('cushion', cushion, 'velvet', (.36, .52, -.62, .16)), ('pad', pad, 'velvet', (.36, 1.24, -.16, .50)), ('shell', shell, 'shell', (.38, 1.22, -.05, .52)), ('foot', foot, 'leather', (.34, .46, -.74, -.42)), ('base', base, 'matte', (.32, .34, -.44, .16)),
         ('side', side, 'shell', (.46, .6, -.46, .16)), ('arm', arm, 'leather', (.46, .66, -.56, .19))]
def solid(fn, box, step):
    xm, ym, z0, z1 = box; x0 = AXS - .09 if fn in (arm, side) else -xm; ax = [np.arange(a, b + step, step, 'f4') for a, b in ((x0, xm), (-.03, ym + .03), (z0 - .03, z1 + .03))]
    p = np.stack(np.meshgrid(*ax, indexing='ij'), -1); d = fn(p); v, f, _, _ = measure.marching_cubes(d, 0, spacing=(step,) * 3); v += [ax[0][0], ax[1][0], ax[2][0]]; return v, f[:, ::-1]
def gradient(fn, v):
    e = .002; I = np.eye(3) * e; n = np.stack([fn((v + I[i]).astype('f4')) - fn((v - I[i]).astype('f4')) for i in range(3)], 1).astype('f8'); return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
_cache = {}
def seat(counts, only_arm=False, disc=True, ring=True):
    m = Mesh()
    for (name, fn, mat, box), k in zip(PARTS, counts):
        if only_arm != (name in ('arm', 'side')) and only_arm: continue
        if name not in _cache: _cache[name] = solid(fn, box, .0062)
        v, f = _cache[name]; v2, f2 = fast_simplification.simplify(v.astype('f4'), f.astype('i4'), target_count=k, agg=4); n = gradient(fn, v2)
        others = np.min([g(v2.astype('f4')) for nm, g, _, _ in PARTS if nm != name], 0); hid = others < -.004; keep = ~hid[f2].all(1); keep &= ~(v2[f2][:, :, 1] < .012).all(1); f2 = f2[keep]
        fn_ = np.cross(v2[f2[:, 1]] - v2[f2[:, 0]], v2[f2[:, 2]] - v2[f2[:, 0]]); bad = (fn_ * n[f2].mean(1)).sum(1) < 0; f2[bad] = f2[bad][:, ::-1]
        u, inv = np.unique(f2, return_inverse=True); m.add(v2[u], n[u], inv.reshape(-1, 3), mat)
    if ring: q = np.linspace(0, 2 * np.pi, 13 if ring == 2 else 25); m.add(*tube(np.stack([AXS + .043 * np.cos(q), .6225 + 0 * q, -.405 + .043 * np.sin(q)], 1), .0045, 'metal', 5, False))
    if disc and not only_arm:                            # seat number, on the red edge (reference picture 2)
        up = np.array([0, .80, .60]); o = np.array([0, 1.15, .33]) + up * .3
        for _ in range(40): o = o - up * pad(o[None].astype('f4'))[0] * .8
        up = gradient(pad, o[None])[0]; m.add(*tube([o - up * .004, o + up * .0035], [.021, .019], 'disc', 14))
    return m.done()

def seats():
    """x, y, z, turn for every seat, the rows bend towards the screen. Returns seats and the extra left arms at the start of each block"""
    S, A = [], []
    for i in range(ROWS):
        for c, n in ((-(AX + AISLE / 2 + NS * SEATW / 2), NS), (0, NC), (AX + AISLE / 2 + NS * SEATW / 2, NS)):
            for k in range(n):
                x = c + (k - (n - 1) / 2) * SEATW; S.append((x, seat_y(i), Z0 + PITCH * i + float(bend(x)), x / RC))
                if k == 0: a = x - SEATW; A.append((a, seat_y(i), Z0 + PITCH * i + float(bend(a)) + SEATW * np.sin(x / RC) - (float(bend(a)) - float(bend(x))) * 0, x / RC))
    return np.array(S), np.array(A)

def lights():
    """small lamps: position, direction, beam power (cos^n), strength, group. Colours are added on the phone"""
    L = []
    for sx in (-1, 1):
        for z in SCONCE_Z:
            for s in (-1, 1): d = np.array([sx * .36, s, 0]); L.append((sx * (HW - .30), sconce_y(z) + s * .14, z, *(d / np.linalg.norm(d)), 4.2, 8., 0))
        for i in range(1, ROWS):
            z = zf(i) + float(bend(AX)); y = seat_y(i)
            for yy, zz in ((y - RISE * .5, z - .4), (y, z)):
                for k in (-.38, 0, .38): L.append((sx * AX + k, yy - .045, zz - .02, 0, -.72, -.69, 1., .010, 2))
    for x, z in DOWN: L.append((x, float(ceil_y(z)) - .03, z, 0, -1, 0, 7., 13., 1))
    for z in COVE:
        for x in np.linspace(-HW + .45, HW - .45, 44): L.append((x, CEIL - .19, z + .05, 0, .06, .998, 1., .19, 1))
    return np.array(L, 'f8')
