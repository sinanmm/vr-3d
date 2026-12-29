"""Material textures, made from maths (so no licences): one height picture and one tone picture per material, 512 x 512, all tileable"""
import numpy as np
from scipy import ndimage
N = 512; r = np.random.default_rng(3); g = lambda a, s: ndimage.gaussian_filter(a, s, mode='wrap'); Y, X = np.mgrid[0:N, 0:N] / N
def noise(s, seed=None): a = g((np.random.default_rng(seed) if seed is not None else r).standard_normal((N, N)), s); return a / a.std()
def fbm(s): return sum(noise(s / 2 ** i) * .5 ** i for i in range(4)) / 1.3
def norm(a, lo=1, hi=99): p, q = np.percentile(a, [lo, hi]); return np.clip((a - p) / (q - p), 0, 1)
def weave(k): return np.maximum(np.abs(np.sin(np.pi * X * k)) * (np.sin(np.pi * (Y * k + np.floor(X * k) % 2)) ** 2 > .5), np.abs(np.sin(np.pi * Y * k)) * (np.sin(np.pi * (X * k + np.floor(Y * k) % 2)) ** 2 >= .5))
def scratches(n, seed):
    q = np.random.default_rng(seed); a = np.zeros((N, N))
    for _ in range(n):
        x, y, t, l = q.random() * N, q.random() * N, q.random() * np.pi, q.integers(20, 160); s = np.arange(l); b = q.uniform(-.003, .003); a[(y + s * np.sin(t + b * s)).astype(int) % N, (x + s * np.cos(t + b * s)).astype(int) % N] = q.uniform(.3, 1)
    return g(a, .5)
def cells(n, seed):                                      # leather grain
    q = np.random.default_rng(seed).random((n, 2)) * N; m = np.ones((N, N)); m[q[:, 0].astype(int), q[:, 1].astype(int)] = 0; m = np.tile(m, (3, 3)); d, i = ndimage.distance_transform_edt(m, return_indices=True); c = slice(N, 2 * N); lab = i[0] * 3 * N + i[1]; e = np.maximum(np.abs(lab - np.roll(lab, 1, 0)) > 0, np.abs(lab - np.roll(lab, 1, 1)) > 0); return ndimage.distance_transform_edt(~e)[c, c]
def materials():
    """name: (height, tone, metres covered by one tile)"""
    pile = noise(1.3) + .5 * noise(2.6)
    cloth = weave(96) * .8 + .25 * noise(1) + .5 * fbm(26)
    # carpet: loops, trodden darker paths, and a quiet woven pattern of rounded diamonds
    u, v = X * 4, Y * 4; da, db = np.abs(((u + v) % 2) - 1), np.abs(((u - v) % 2) - 1); pat = np.exp(-(np.minimum(da, db) / .07) ** 2) * .9 + np.exp(-((np.hypot(1 - da, 1 - db) - .26) / .07) ** 2) * .6; loops = noise(1.6)
    carpet = (loops * .9 + g(pat, 1) * .5, .52 + .16 * g(pat, 1) + .10 * norm(loops) + .035 * fbm(40))
    planks = 5; pi = np.floor(X * planks).astype(int); shift = np.array([.1, .55, .3, .8, .02])[pi]; seam = np.minimum(np.abs((X * planks) % 1 - .0), np.abs((X * planks) % 1 - 1)); end = np.abs(((Y + shift) % 1) - .5); gap = np.exp(-(seam / .012) ** 2) + np.exp(-(end / .0016) ** 2)
    grain = ndimage.gaussian_filter(r.standard_normal((N, N)), (42, .8), mode='wrap'); grain /= grain.std(); ring = np.sin(2 * np.pi * (X * 9 + .9 * ndimage.gaussian_filter(r.standard_normal((N, N)), (70, 16), mode='wrap') * 60)); wood = (.12 * grain - 3 * gap, .55 + .10 * grain + .06 * ring + np.array([-.07, .05, -.01, .08, -.04])[pi] - .32 * np.clip(gap, 0, 1))
    hx, hy = (X * 24) % 1 - .5, (Y * 24) % 1 - .5; hole = 1 / (1 + np.exp((np.hypot(hx, hy) - .19) * 60)); ceil = (-2.2 * hole + .35 * fbm(12), .72 - .5 * hole + .03 * fbm(30))
    leather = cells(5200, 5); leather = (np.minimum(leather, 3.2) + .25 * noise(1.2) + .5 * fbm(30), .56 + .06 * np.minimum(leather, 3) / 3 + .04 * fbm(34))
    sc = scratches(150, 9); shell = (.35 * noise(5) + .1 * noise(1) - 1.4 * sc, .5 + .22 * sc + .05 * fbm(28) + .10 * (norm(noise(.8), 97, 99.9)))
    brushed = ndimage.gaussian_filter(r.standard_normal((N, N)), (.6, 40), mode='wrap'); brushed /= brushed.std(); metal = (brushed * .5, .55 + .07 * brushed + .03 * fbm(20))
    velvet = (pile, .55 + .05 * norm(pile) + .022 * fbm(46) + .02 * noise(9))
    return [('cloth', (cloth, .54 + .06 * norm(cloth) + .05 * fbm(40)), .5), ('carpet', carpet, .9), ('wood', wood, 1.1), ('ceiling', ceil, .62), ('velvet', velvet, .34), ('leather', leather, .24), ('shell', shell, .5), ('metal', metal, .25)]
def sheet():
    ms = materials(); h = np.concatenate([norm(m[0], .3, 99.7) for _, m, _ in ms]); t = np.concatenate([np.clip(m[1], 0, 1) for _, m, _ in ms]); u8 = lambda a: np.rint(a * 255).astype('u1'); return [('tex.height', u8(h), 82), ('tex.tone', u8(t), 80)]
if __name__ == '__main__':
    from PIL import Image; import sys; s = sheet(); Image.fromarray(np.concatenate([np.concatenate(np.split(a, 8), 1) for _, a, _ in s])).resize((2048, 512)).save(sys.argv[1])
