"""Light simulation for the cinema. For every spot in the hall it works out how much light arrives from each of the 8 zones of the screen
(4 x 2) and from the lamps, with shadows and three bounces between the coloured surfaces. The phone then only multiplies these numbers with the
colours that are on the screen right now, so the light follows the film at almost no cost.

    pip install embreex scikit-image fast-simplification scipy pillow      python tools/cinema/bake.py      -> cinema/hall.bin"""
import io, json, os, sys, time, struct
import numpy as np
from multiprocessing import Pool
from scipy import ndimage
from PIL import Image
from embreex import rtcore_scene as rs
from embreex.mesh_construction import TriangleMesh
sys.path.insert(0, os.path.dirname(__file__))
from hall import *
from textures import sheet
OUT = os.path.join(os.path.dirname(__file__), '..', '..', 'cinema', 'hall.bin')
QUICK = '--quick' in sys.argv
ZX, ZY, SUB = 4, 2, (3, 2) if QUICK else (4, 3)
GATHER, FINAL = (32, 48) if QUICK else (96, 256)
NS_ = ZX * ZY + 3                                        # light sources: 8 zones, wall lamps, ceiling lamps, step lights
K = 8
t0 = time.time(); log = lambda *a: print(f'{time.time() - t0:6.1f}s', *a, flush=True)

P, props_, (SEATS, ARMS), LAMPS = patches(), props(), seats(), lights()
LOD = [seat((2200, 2600, 1700, 700, 300, 350, 1700)), seat((420, 560, 420, 130, 60, 70, 260), ring=2), seat((60, 110, 90, 24, 12, 12, 40), disc=False, ring=False)]
ARM = [seat((1, 1, 1, 1, 1, 300, 1400), only_arm=True), seat((1, 1, 1, 1, 1, 60, 200), only_arm=True, ring=False)]
def placed(inst, v, n=None):
    c, s = np.cos(inst[3]), np.sin(inst[3]); R = np.array([[c, 0, -s], [0, 1, 0], [s, 0, c]])      # rows face the middle of the screen
    return v @ R.T + inst[:3] if n is None else (v @ R.T + inst[:3], n @ R.T)

# ---- light map: where each patch lies
W = 1024
def pack():
    x = y = h = 0; order = sorted(range(len(P)), key=lambda i: -P[i].th)
    for i in order:
        p = P[i]
        if x + p.tw > W: x, y, h = 0, y + h, 0
        p.lx, p.ly = x, y; x += p.tw; h = max(h, p.th)
    return y + h
# simple shelves waste little here: wide patches first, the small ones fill up
H = pack()
def texels(p, w, h):
    j, i = np.meshgrid(np.linspace(0, p.pos.shape[0] - 1, h), np.linspace(0, p.pos.shape[1] - 1, w), indexing='ij'); c = [j.ravel(), i.ravel()]
    f = lambda a: np.stack([ndimage.map_coordinates(a[..., k], c, order=1) for k in range(3)], 1); n = f(p.nrm); return f(p.pos), n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)

# ---- everything that blocks light, as one big mesh; each triangle knows which light value to use when it is hit
tri, kind, idx, corner = [], [], [], []                  # kind 0 patch, 1 per vertex
pts, nrm, mat = [], [], []; n0 = 0
def points(p, n, m): global n0; pts.append(p); nrm.append(n); mat.append(np.broadcast_to(m, len(p)) if np.ndim(m) == 0 else m); a = n0; n0 += len(p); return a
for p in P:
    p.hw, p.hh = max(4, p.tw // 2), max(4, p.th // 2); p.base = points(*texels(p, p.hw, p.hh), p.mat); t = p.tris(); g = p.pos.shape; v = p.pos.reshape(-1, 3)
    tri.append(v[t]); kind.append(np.zeros(len(t), 'i1')); idx.append(np.tile([p.base, p.hw, p.hh], (len(t), 1))); corner.append(np.stack([t % g[1] / (g[1] - 1), t // g[1] / (g[0] - 1)], 2))
base_props = points(props_.v, props_.n, props_.m); tri.append(props_.v[props_.f]); kind.append(np.ones(len(props_.f), 'i1')); idx.append(props_.f + base_props); corner.append(np.zeros((len(props_.f), 3, 2)))
def cluster(hi, lo):                                     # the coarse corner that stands for each fine triangle
    from scipy.spatial import cKDTree; c = hi.v[hi.f].mean(1); n = hi.n[hi.f].mean(1); return cKDTree(np.concatenate([lo.v, lo.n * .12], 1)).query(np.concatenate([c, n * .12], 1))[1]
cs, ca = cluster(LOD[0], LOD[2]), cluster(ARM[0], ARM[1]); base_seat = n0
for inst in SEATS: b = points(*placed(inst, LOD[2].v, LOD[2].n), LOD[2].m); tri.append(placed(inst, LOD[0].v)[LOD[0].f]); kind.append(np.ones(len(LOD[0].f), 'i1')); idx.append(np.repeat((cs + b)[:, None], 3, 1)); corner.append(np.zeros((len(LOD[0].f), 3, 2), 'f4'))
base_arm = n0
for inst in ARMS: b = points(*placed(inst, ARM[1].v, ARM[1].n), ARM[1].m); tri.append(placed(inst, ARM[0].v)[ARM[0].f]); kind.append(np.ones(len(ARM[0].f), 'i1')); idx.append(np.repeat((ca + b)[:, None], 3, 1)); corner.append(np.zeros((len(ARM[0].f), 3, 2), 'f4'))
tri, kind, idx, corner = np.concatenate(tri).astype('f4'), np.concatenate(kind), np.concatenate(idx), np.concatenate(corner).astype('f4'); pts, nrm, mat = np.concatenate(pts), np.concatenate(nrm), np.concatenate(mat)
tn = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]); tn /= np.maximum(np.linalg.norm(tn, axis=1, keepdims=True), 1e-12)
log('light map', W, H, '| points', len(pts), '| triangles', len(tri)); SC = rs.EmbreeScene(); TriangleMesh(SC, tri); SC.run(np.array([[0, 3, 9]], 'f4'), np.array([[0, 0, 1]], 'f4')); log('ray tracer ready')

# ---- direct light. The same sample points on the screen for everybody: no noise
sx, sy = (np.arange(ZX * SUB[0]) + .5) / (ZX * SUB[0]), (np.arange(ZY * SUB[1]) + .5) / (ZY * SUB[1]); gx, gy = np.meshgrid(sx, sy); X = (gx.ravel() - .5) * SW
SP = np.stack([X, SB + gy.ravel() * SH, screen_z(X)], 1); a = X / RS; SN = np.stack([-np.sin(a), 0 * a, np.cos(a)], 1); SZ = (gy.ravel() * ZY).astype(int) * ZX + (gx.ravel() * ZX).astype(int); DA = SW * SH / len(SP)
def direct(args):
    p, n, off = args; p = p + n * off; out = np.zeros((len(p), NS_ + 1), 'f4')
    def seen(sel, target):
        d = target - p[sel]; r = np.linalg.norm(d, axis=1); return SC.run(p[sel].astype('f4'), (d / r[:, None]).astype('f4'), (r - .03).astype('f4'), query='OCCLUDED') < 0
    for q, m, z in zip(SP, SN, SZ):
        d = q - p; r2 = (d * d).sum(1); r = np.sqrt(r2); cn, cs_ = (d * n).sum(1) / r, -(d @ m) / r; w = np.clip(cn, 0, 1) * np.clip(cs_, 0, 1) * DA / np.maximum(np.pi * r2, .3); s = np.nonzero((cs_ > .01) & (cn > -.25))[0]
        if len(s): v = seen(s, q + m * .02); out[s, z] += w[s] * v; out[s, NS_] += v * np.where(cn[s] > -.1, 1., 0) / len(SP)
    for L in LAMPS:
        d = L[:3] - p; r2 = np.maximum((d * d).sum(1), 1e-6); r = np.sqrt(r2); g = int(L[8]); cb = -(d @ L[3:6]) / r; w = L[7] * np.clip(cb, 0, 1) ** L[6] * np.clip((d * n).sum(1) / r, 0, 1) / np.maximum(r2, .02); s = np.nonzero((w > 2e-5) & ((r2 < 2.2) if g == 2 else (r2 < 25) if L[7] < 1 else True))[0]
        if len(s): out[s, ZX * ZY + g] += w[s] * seen(s, L[:3])
    return out
B = None
def gather(args):
    p, n, off, rays, seed = args; r = np.random.default_rng(seed); out = np.zeros((len(p), NS_, 3), 'f4'); t = np.where(np.abs(n[:, 1:2]) > .9, [[1., 0, 0]], [[0, 1., 0]]); a = np.cross(n, t); a /= np.linalg.norm(a, axis=1, keepdims=True); b = np.cross(n, a); o = (p + n * off).astype('f4'); sh = r.random((len(p), 2))
    for i in range(rays):                                # evenly spread directions, shifted per point
        u = ((i + .5) / rays + sh[:, 0]) % 1; f = 2 * np.pi * ((i * .6180339887 + sh[:, 1]) % 1); s = np.sqrt(u); d = (a * (s * np.cos(f))[:, None] + b * (s * np.sin(f))[:, None] + n * np.sqrt(1 - u)[:, None]).astype('f4')
        h = SC.run(o, d, output=True); g = h['primID']; ok = np.nonzero(g >= 0)[0]; g = g[ok]; front = (tn[g] * d[ok]).sum(1) < 0; ok, g = ok[front], g[front]; uu, vv = h['u'][ok], h['v'][ok]; w = np.stack([1 - uu - vv, uu, vv], 1); q = idx[g][np.arange(len(g)), w.argmax(1)]
        k = kind[g] == 0; c = (corner[g[k]] * w[k][..., None]).sum(1); e = idx[g[k]]; q[k] = e[:, 0] + np.clip(np.rint(c[:, 1] * (e[:, 2] - 1)), 0, e[:, 2] - 1).astype(int) * e[:, 1] + np.clip(np.rint(c[:, 0] * (e[:, 1] - 1)), 0, e[:, 1] - 1).astype(int); out[ok] += B[q]
    return out / rays
def many(fn, p, n, off, *extra, size=12000):
    off = np.broadcast_to(np.asarray(off, 'f8').reshape(-1, 1), (len(p), 1)); jobs = [(p[i:i + size], n[i:i + size], off[i:i + size], *extra, *([i] if fn is gather else [])) for i in range(0, len(p), size)]
    with Pool(4) as pool: return np.concatenate(pool.map(fn, jobs, chunksize=1))

off = np.full(len(pts), .012); off[base_props:base_seat] = .006; off[base_seat:base_arm] = .03; off[base_arm:] = .015
D = many(direct, pts, nrm, off); log('direct light')
rho = ALB[mat][:, None, :]; B = rho * D[:, :NS_, None]
for k in range(3): B = rho * (D[:, :NS_, None] + many(gather, pts, nrm, off, GATHER)); log('bounce', k + 1, 'mean', float(B[:, :8].mean()))

# ---- final values
def smooth(a, h, w, s):                                  # the bounced light is soft, so its noise can be removed
    return ndimage.gaussian_filter(a.reshape(h, w, -1), (s, s, 0), mode='nearest')
LM = np.zeros((H, W, 16), 'f4')
def channels(d, ind):
    """8 zones, colour shift r/g and b/g of the screen light, 3 lamp groups, colour shift of the lamps, how much of the screen is visible"""
    t = d[..., :NS_, None] + ind; g = t[..., 1]; z = t[..., :8, :].sum(-2); l = t[..., 8:, :].sum(-2); e = 1e-5
    return np.concatenate([g[..., :8], (z[..., :1] + e) / (z[..., 1:2] + e), (z[..., 2:] + e) / (z[..., 1:2] + e), g[..., 8:], (l[..., :1] + e) / (l[..., 1:2] + e), (l[..., 2:] + e) / (l[..., 1:2] + e), d[..., NS_:]], -1)
full = [texels(p, p.tw, p.th) for p in P]; Dt = many(direct, np.concatenate([f[0] for f in full]), np.concatenate([f[1] for f in full]), .008); log('light map, direct')
cut = P[-1].base + P[-1].hw * P[-1].hh; It = many(gather, pts[:cut], nrm[:cut], .012, FINAL); log('light map, bounced'); o = 0
for p in P:
    i = smooth(It[p.base:p.base + p.hw * p.hh], p.hh, p.hw, .9 if P.index(p) > 22 else (.8, 1.6)[0]); i = ndimage.zoom(i, (p.th / p.hh, p.tw / p.hw, 1), order=1, grid_mode=False).reshape(p.th, p.tw, NS_, 3); d = Dt[o:o + p.tw * p.th].reshape(p.th, p.tw, -1); o += p.tw * p.th
    LM[p.ly:p.ly + p.th, p.lx:p.lx + p.tw] = channels(d, i)
def per_vertex(p, n, off): d = many(direct, p, n, off); i = many(gather, p, n, off, FINAL); return d, i
dp, ip = per_vertex(props_.v, props_.n, .005); PV = channels(dp, ip); log('lamps, rails, steps')

def factor(insts, lods, offs, name):
    """light on a seat = a few patterns over its corners (b) x how strong each pattern is for that seat and light source (a)"""
    lo = lods[-1]; q = [placed(i, lo.v, lo.n) for i in insts]; d, g = per_vertex(np.concatenate([a for a, _ in q]), np.concatenate([b for _, b in q]), offs[-1]); T = (d[:, :NS_, None] + g).reshape(len(insts), len(lo.v), NS_, 3)
    w = np.ones(NS_); w[8:] = [.5, .35, .5]; M_ = (T * w[None, None, :, None]).transpose(0, 2, 3, 1).reshape(-1, len(lo.v)); U, S, Vt = np.linalg.svd(M_, full_matrices=False); k = min(K, len(S)); err = np.sqrt((S[k:] ** 2).sum() / (S ** 2).sum())
    A = (U[:, :k] * S[:k]).reshape(len(insts), NS_, 3, k) / w[None, :, None, None]; out = []
    pick = np.unique(np.linspace(0, len(insts) - 1, min(len(insts), 24 if QUICK else 60)).astype(int)); Ap = (A[pick] * w[None, :, None, None]).reshape(-1, k); inv = np.linalg.pinv(Ap)
    for l, of in zip(lods, offs):
        if l is lo: b, vis = Vt[:k].T, d[:, NS_].reshape(len(insts), -1).mean(0)
        else: q = [placed(insts[i], l.v, l.n) for i in pick]; dd, gg = per_vertex(np.concatenate([a for a, _ in q]), np.concatenate([b for _, b in q]), of); Y = ((dd[:, :NS_, None] + gg).reshape(len(pick), len(l.v), NS_, 3) * w[None, None, :, None]).transpose(0, 2, 3, 1).reshape(-1, len(l.v)); b = (inv @ Y).T; vis = dd[:, NS_].reshape(len(pick), -1).mean(0); e2 = np.sqrt(((Ap @ b.T - Y) ** 2).sum() / (Y ** 2).sum()); log(name, 'detail level', len(l.v), 'corners, error %.1f%%' % (e2 * 100))
        out.append((b, vis))
    log(name, 'kept %d patterns, error %.1f%%' % (k, err * 100)); return A, out
SA, SB_ = factor(SEATS, LOD, (.004, .010, .03), 'seats'); AA, AB = factor(ARMS, ARM, (.004, .015), 'arms')

# ---- one file for the phone: a header, small number arrays, and pictures for the light map and the materials
blobs, head = [], {}; pos = 0
def put(name, data, **more):
    global pos
    if isinstance(data, np.ndarray): more.update(type=data.dtype.str[1:], shape=list(data.shape)); data = np.ascontiguousarray(data).tobytes()
    data += b'\0' * (-len(data) % 4); head[name] = {'at': pos, 'size': len(data), **more}; blobs.append(data); pos += len(data)
i16 = lambda a, s: np.clip(np.rint(a / s * 32767), -32767, 32767).astype('<i2'); i8 = lambda a: np.clip(np.rint(a * 127), -127, 127).astype('i1')
def nm(n, m): return np.concatenate([i8(n), np.asarray(m, 'i1').reshape(-1, 1)], 1)
def put_pos(name, v, m4=None): s = float(np.abs(v).max()); put(name, np.concatenate([i16(v, s), np.zeros((len(v), 1), '<i2') if m4 is None else m4], 1), scale=s)
v, n, luv, duv, m, f = [], [], [], [], [], []; c = 0; groups = []
for p in P:
    h, w = p.pos.shape[:2]; u, t = np.meshgrid(np.linspace(.5, p.tw - .5, w), np.linspace(.5, p.th - .5, h)); v.append(p.pos.reshape(-1, 3)); n.append(p.nrm.reshape(-1, 3)); luv.append(np.stack([(u.ravel() + p.lx) / W, (t.ravel() + p.ly) / H], 1)); duv.append(p.uv.reshape(-1, 2)); m.append(np.full(h * w, p.mat)); k = p.tris() + c; groups.append([sum(len(x) for x in f) * 3, k.size, p.mat]); f.append(k); c += h * w
v, n, luv, duv, m, f = map(np.concatenate, (v, n, luv, duv, m, f)); assert len(v) < 65536 and len(props_.v) < 65536
put_pos('hall.pos', v); put('hall.nrm', nm(n, m)); put('hall.luv', np.rint(luv * 65535).astype('<u2')); put('hall.uv', duv.astype('<f4')); put('hall.idx', f.astype('<u2'), groups=groups)
enc = lambda a, top: np.clip(np.rint(np.sqrt(np.clip(a / top, 0, 1)) * 255), 0, 255).astype('u1')
TOP = np.array([max(np.percentile(np.concatenate([LM[..., i].ravel()[::7], PV[:, i]]), 99.9), 1e-4) for i in range(8)] + [4, 4] + [max(np.percentile(LM[..., 10 + i], 99.7), 1e-3) for i in range(3)] + [4, 4, 1]); TOP[:8] = TOP[:8].max()
head['top'] = [float(x) for x in TOP]
put_pos('props.pos', props_.v); put('props.nrm', nm(props_.n, props_.m)); put('props.light', enc(PV, TOP)); put('props.idx', props_.f.astype('<u2'))
def put_inst(name, lods, A, B_, inst):
    bs = max(float(np.abs(b).max()) for b, _ in B_)
    for i, (l, (b, vis)) in enumerate(zip(lods, B_)): put_pos(f'{name}{i}.pos', l.v, np.rint(np.clip(vis, 0, 1) * 32767).astype('<i2').reshape(-1, 1)); put(f'{name}{i}.nrm', nm(l.n, l.m)); put(f'{name}{i}.b', i16(np.pad(b, ((0, 0), (0, K - b.shape[1]))), bs), scale=bs); put(f'{name}{i}.idx', l.f.astype('<u2'))
    put(f'{name}.a', np.pad(A, ((0, 0), (0, 0), (0, 0), (0, K - A.shape[3]))).astype('<f4')); put(f'{name}.at', inst.astype('<f4'))
put_inst('seat', LOD, SA, SB_, SEATS); put_inst('arm', ARM, AA, AB, ARMS)
def webp(a, q): b = io.BytesIO(); Image.fromarray(a).save(b, 'WEBP', quality=q, method=6); return b.getvalue()
E = enc(LM, TOP)
for i in range(16): put(f'lm{i}', webp(E[..., i], 94 if i < 13 else 85))
for name, img, q in sheet(): put(name, webp(img, q), shape=list(img.shape))
head.update(lm=[W, H], eye=EYE.tolist(), screen=[SW, SH, SB, RS], hall=[HW, ZB, CEIL], zones=[ZX, ZY], k=K, down=[[x, float(ceil_y(z)), float(z)] for x, z in DOWN], sconce=[[s * (HW - .30), float(sconce_y(z)), z] for s in (-1, 1) for z in SCONCE_Z], mats=M, alb=np.round(ALB, 4).tolist())
j = json.dumps(head, separators=(',', ':')).encode(); j += b' ' * (-len(j) % 4)
with open(OUT, 'wb') as o_: o_.write(b'SKV1' + struct.pack('<I', len(j)) + j); [o_.write(b) for b in blobs]
sizes = {}
for k_, b in zip([k for k in head if isinstance(head[k], dict) and 'at' in head[k]], blobs): sizes[k_.split('.')[0].rstrip('0123456789')] = sizes.get(k_.split('.')[0].rstrip('0123456789'), 0) + len(b) // 1024
log('written', os.path.getsize(OUT) // 1024, 'KB', sizes)
np.savez_compressed('/tmp/cinema_lm.npz', LM=LM[::2, ::2].astype('f2')) if '--debug' in sys.argv else None
