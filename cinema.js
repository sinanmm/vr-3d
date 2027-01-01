/* SK Vision cinema: a real-size hall whose light comes from the film that is running.
   The light in cinema/hall.bin was simulated once (tools/cinema/bake.py): for every spot, how much light it gets from each of 8 zones of the
   screen, shadows and coloured bounces included. Here the zones get the colours of the current video frame, so the hall follows the film.
   Units in here: metres, x right, y up, the screen at z = 0. You sit at `eye` and look along -z. */
export async function createCinema({THREE, gl, lensU, LENS_GLSL, low = false, onNote = () => {}}){
  const g = gl.getContext(), V3 = THREE.Vector3, IPD = .063;
  if (!gl.capabilities.isWebGL2) throw new Error('WebGL 2 is missing');
  /* ---------- load ---------- */
  const res = await fetch(new URL('cinema/hall.bin', import.meta.url)); if (!res.ok) throw new Error('hall ' + res.status);
  const buf = await res.arrayBuffer(), dv = new DataView(buf), hl = dv.getUint32(4, true), H = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hl))), base = 8 + hl;
  const TYPES = {i2: Int16Array, i1: Int8Array, u2: Uint16Array, u1: Uint8Array, f4: Float32Array}, arr = n => { const h = H[n]; return new TYPES[h.type](buf, base + h.at, h.shape.reduce((a, b) => a * b, 1)); };
  const cv = document.createElement('canvas'), cx = cv.getContext('2d', {willReadFrequently: true});
  async function pixels(n, to, step, at){                  // a grey picture -> one channel of a texture
    const h = H[n], blob = new Blob([new Uint8Array(buf, base + h.at, h.size)], {type: 'image/webp'}); let im;
    if (self.createImageBitmap) im = await createImageBitmap(blob); else { im = new Image(); im.src = URL.createObjectURL(blob); await im.decode(); URL.revokeObjectURL(im.src); }
    if (cv.width !== im.width || cv.height !== im.height){ cv.width = im.width; cv.height = im.height; } cx.drawImage(im, 0, 0); if (im.close) im.close();
    const d = cx.getImageData(0, 0, cv.width, cv.height).data; for (let i = 0, k = at, n = d.length; i < n; i += 4, k += step) to[k] = d[i];
  }
  const trash = [], keep = x => (trash.push(x), x), [LW, LH] = H.lm, ZN = H.zones[0] * H.zones[1], K = H.k, NS = ZN + 3;
  const lm = []; for (let t = 0; t < 4; t++){
    const d = new Uint8Array(LW * LH * 4); for (let c = 0; c < 4; c++) await pixels('lm' + (t * 4 + c), d, 4, c);
    const x = keep(new THREE.DataTexture(d, LW, LH)); x.minFilter = x.magFilter = THREE.LinearFilter; x.needsUpdate = true; x.onUpdate = () => { x.image.data = null; x.source.data = {width: LW, height: LH, data: null}; }; lm.push(x);
  }
  /* materials: normals are worked out from the height pictures */
  const TN = 512, TL = 8, hgt = new Uint8Array(TN * TN * TL), ton = new Uint8Array(TN * TN * TL), det = new Uint8Array(TN * TN * TL * 4);
  await pixels('tex.height', hgt, 1, 0); await pixels('tex.tone', ton, 1, 0);
  for (let l = 0, STR = [1.5, 2.6, 1.3, 2.4, .8, 2.2, .5, .8]; l < TL; l++) for (let y = 0, s = STR[l] / 255, o = l * TN * TN; y < TN; y++){
    const u = o + ((y + 511) & 511) * TN, d = o + ((y + 1) & 511) * TN, r = o + y * TN;
    for (let x = 0; x < TN; x++){
      const nx = (hgt[r + ((x + 511) & 511)] - hgt[r + ((x + 1) & 511)]) * s, ny = (hgt[u + x] - hgt[d + x]) * s, n = 127 / Math.sqrt(nx * nx + ny * ny + 1), i = (r + x) * 4;
      det[i] = nx * n + 128; det[i + 1] = ny * n + 128; det[i + 2] = hgt[r + x]; det[i + 3] = ton[r + x];
    }
  }
  const detail = keep(new THREE.DataArrayTexture(det, TN, TN, TL)); Object.assign(detail, {wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: low ? 1 : 4, needsUpdate: true, onUpdate(){ detail.source.data = {width: TN, height: TN, depth: TL, data: null}; }});      // once it is on the graphics chip, the copy in memory can go
  cv.width = cv.height = 1;

  /* ---------- the light of the film ---------- */
  const GW = 32, GH = 18, MW = 64, MH = 36, LV = 4;         // the screen in 32 x 18 dots; with a dark border around it 64 x 36, in 4 steps of blur
  const [SW, SH, SB, RS] = H.screen, eye = new V3(...H.eye), FS = 'varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 0., 1.); }';
  const film = {tex: null, aspect: 16 / 9, on: false};
  const U = {
    ...lensU, detail: {value: detail}, lmA: {value: lm[0]}, lmB: {value: lm[1]}, lmC: {value: lm[2]}, lmD: {value: lm[3]}, top: {value: H.top[0]}, ltop: {value: new V3(...H.top.slice(10, 13))},
    zA: {value: new THREE.Matrix4()}, zB: {value: new THREE.Matrix4()}, lamp: {value: [new V3(), new V3(), new V3()]}, glowT: {value: null}, coef: {value: null}, sun: {value: new V3(0, 5.7, 0)}, haze: {value: new V3()}, expo: {value: 1},
    dof: {value: 0}, screen: {value: new THREE.Vector4(SW, SH, SB, RS)}, map: {value: null}, fit: {value: new THREE.Vector2(1, 1)}, gain: {value: 0}, time: {value: 0}, bk: {value: 1}
  };
  const glowD = new Uint8Array(MW * MH * LV * 4).fill(255), glowT = U.glowT.value = keep(new THREE.DataArrayTexture(glowD, MW, MH, LV)); glowT.minFilter = glowT.magFilter = THREE.LinearFilter;
  const small = keep(new THREE.WebGLRenderTarget(GW, GH, {depthBuffer: false, generateMipmaps: false})), quad = new THREE.PlaneGeometry(2, 2), oCam = new THREE.Camera(), oScene = new THREE.Scene();
  const SRGB = 'vec3 lin(vec3 c){ return mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c)); } vec3 enc(vec3 c){ return mix(c * 12.92, 1.055 * pow(max(c, 0.), vec3(1. / 2.4)) - .055, step(.0031308, c)); }\n';
  /* black where the picture does not reach (a wide or an upright film on a 16:9 screen) */
  const FILM = SRGB + 'uniform sampler2D map; uniform vec2 fit; uniform float gain; vec3 filmAt(vec2 p){ p = (p - .5) * fit + .5; vec2 i = step(vec2(0.), p) * step(p, vec2(1.)); return texture2D(map, clamp(p, 0., 1.)).rgb * i.x * i.y; }\n';
  const sample = keep(new THREE.ShaderMaterial({uniforms: U, vertexShader: FS, depthTest: false, depthWrite: false, fragmentShader: FILM + `varying vec2 v;
    void main(){ vec3 c = vec3(0.); for (int j = 0; j < 8; j++) for (int i = 0; i < 8; i++) c += lin(filmAt(v + (vec2(float(i), float(j)) - 3.5) / 8. / vec2(${GW}., ${GH}.))); gl_FragColor = vec4(sqrt(c / 64. * gain), 1.); }`}));
  const oQuad = new THREE.Mesh(quad, sample); oQuad.frustumCulled = false; oScene.add(oQuad);
  const raw = new Uint8Array(GW * GH * 4), want = new Float32Array(GW * GH * 3), lit = new Float32Array(GW * GH * 3), zones = new Float32Array(ZN * 3), avg = new V3(), pbo = g.createBuffer(); let fence = null, fresh = false;
  g.bindBuffer(g.PIXEL_PACK_BUFFER, pbo); g.bufferData(g.PIXEL_PACK_BUFFER, raw.length, g.STREAM_READ); g.bindBuffer(g.PIXEL_PACK_BUFFER, null);
  function measure(){                                       // graphics chip -> tiny picture -> processor, without waiting for it
    if (fence) return; oQuad.material = sample; gl.setRenderTarget(small); gl.render(oScene, oCam);
    g.bindBuffer(g.PIXEL_PACK_BUFFER, pbo); g.readPixels(0, 0, GW, GH, g.RGBA, g.UNSIGNED_BYTE, 0); g.bindBuffer(g.PIXEL_PACK_BUFFER, null); fence = g.fenceSync(g.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.setRenderTarget(null);
  }
  function collect(){
    if (!fence) return; const s = g.clientWaitSync(fence, 0, 0); if (s === g.TIMEOUT_EXPIRED) return; g.deleteSync(fence); fence = null; if (s === g.WAIT_FAILED) return;
    g.bindBuffer(g.PIXEL_PACK_BUFFER, pbo); g.getBufferSubData(g.PIXEL_PACK_BUFFER, 0, raw); g.bindBuffer(g.PIXEL_PACK_BUFFER, null); if (film.tex && !st.seen) look(); if (film.tex) for (let i = 0, k = 0; k < want.length; i += 4){ for (let c = 0; c < 3; c++, k++){ const v = raw[i + c] / 255; want[k] = v * v; } } fresh = true;
  }
  const bigA = new Float32Array(MW * MH * 3), bigB = new Float32Array(MW * MH * 3), KER = [.4, .24, .06];
  function blur(a, t, st){                                   // both directions, 5 taps, st dots apart
    for (const [dx, dy] of [[st, 0], [0, st]]){
      for (let y = 0, k = 0; y < MH; y++) for (let x = 0; x < MW; x++) for (let c = 0; c < 3; c++, k++){ let s = a[k] * KER[0]; for (let j = 1; j < 3; j++) for (const q of [-j, j]){ const X = x + q * dx, Y = y + q * dy; if (X >= 0 && Y >= 0 && X < MW && Y < MH) s += a[(Y * MW + X) * 3 + c] * KER[j]; } t[k] = s; }
      [a, t] = [t, a];
    }
    return a;
  }
  /* seats: light = 8 patterns over the seat, their strength per seat comes from the zones */
  const sets = ['seat', 'arm'].map(n => ({n, at: arr(n + '.at'), a: arr(n + '.a')})), NSEAT = sets[0].at.length / 4, NALL = NSEAT + sets[1].at.length / 4, coefD = new Float32Array(NALL * K * 4), coefT = U.coef.value = keep(new THREE.DataTexture(coefD, K, NALL, THREE.RGBAFormat, THREE.FloatType));
  const src = new Float32Array(NS * 3), LAMPC = [[1, .56, .27], [1, .74, .5], [1, .70, .42]], level = [1, 1, 1]; let house = 1, houseTo = 1, adapt = 1, first = true;
  function relight(dt){
    const k = first ? 1 : 1 - Math.exp(-dt / .085); first = false; let mx = 0, my = 0, m = 0; avg.set(0, 0, 0); zones.fill(0);   // about a tenth of a second: soft on cuts, still together with the picture
    for (let i = 0; i < lit.length; i++) lit[i] += (want[i] - lit[i]) * k;
    for (let y = 0, i = 0; y < GH; y++) for (let x = 0; x < GW; x++, i += 3){
      const z = (y * H.zones[1] / GH | 0) * H.zones[0] + (x * H.zones[0] / GW | 0), r = lit[i], G = lit[i + 1], b = lit[i + 2], l = .2126 * r + .7152 * G + .0722 * b + 1e-4;
      zones[z * 3] += r; zones[z * 3 + 1] += G; zones[z * 3 + 2] += b; mx += l * (x + .5) / GW; my += l * (y + .5) / GH; m += l;
    }
    for (let i = 0, n = ZN / (GW * GH); i < zones.length; i++) zones[i] *= n;
    for (let z = 0; z < ZN; z++){ avg.x += zones[z * 3] / ZN; avg.y += zones[z * 3 + 1] / ZN; avg.z += zones[z * 3 + 2] / ZN; }
    U.sun.value.set((mx / m - .5) * SW, SB + my / m * SH, .4);
    for (const [u, o] of [[U.zA, 0], [U.zB, 4]]){ const e = u.value.elements; for (let z = 0; z < 4; z++) for (let c = 0; c < 3; c++) e[z * 4 + c] = zones[(o + z) * 3 + c]; }
    /* lamps: up while you choose, down to a faint safety light during the film */
    house += (houseTo - house) * (1 - Math.exp(-dt / 1.1)); level[0] = .022 + .978 * house; level[1] = house * house; level[2] = .55 + .45 * house;
    for (let s = 0; s < 3; s++) U.lamp.value[s].fromArray(LAMPC[s]).multiplyScalar(level[s]);
    src.set(zones); for (let s = 0; s < 3; s++) for (let c = 0; c < 3; c++) src[(ZN + s) * 3 + c] = LAMPC[s][c] * level[s];
    let o = 0; for (const {a} of sets) for (let s = 0, n = a.length / (NS * 3 * K), p = 0; s < n; s++, o += K * 4){
      coefD.fill(0, o, o + K * 4); for (let z = 0; z < NS; z++) for (let c = 0; c < 3; c++){ const L = src[z * 3 + c]; if (L < 1e-5){ p += K; continue; } for (let q = 0; q < K; q++) coefD[o + q * 4 + c] += a[p++] * L; }
    }
    coefT.needsUpdate = true;
    /* your eyes get used to dark and bright scenes, slowly */
    const lum = .2126 * avg.x + .7152 * avg.y + .0722 * avg.z, to = 1 / Math.pow(.10 + lum + .35 * house, .32); adapt += (to - adapt) * (1 - Math.exp(-dt / (to > adapt ? 2.2 : .7))); U.expo.value = 5 * adapt; U.haze.value.copy(avg);
    if (!fresh && k < 1) return; fresh = false;
    /* the screen as seen in shiny and rough surfaces */
    let a = bigA, t = bigB; a.fill(0); for (let y = 0; y < GH; y++) a.set(lit.subarray(y * GW * 3, (y + 1) * GW * 3), ((y + (MH - GH) / 2) * MW + (MW - GW) / 2) * 3);
    for (let l = 0; l < LV; l++){ if (l){ const r = blur(a, t, l < 3 ? l : 3); if (l > 1) blur(r, r === bigA ? bigB : bigA, l * 2 - 1); a = r; t = r === bigA ? bigB : bigA; } for (let i = 0, d = l * MW * MH * 4; i < a.length; i += 3, d += 4){ glowD[d] = Math.sqrt(a[i]) * 255; glowD[d + 1] = Math.sqrt(a[i + 1]) * 255; glowD[d + 2] = Math.sqrt(a[i + 2]) * 255; } }
    glowT.needsUpdate = true;
  }

  /* ---------- surfaces ---------- */
  /* per material: [layer, size of the texture in m, roughness, mirror strength, bump, fabric rim] */
  const MAT = {drape: [0, .5, .9, .02, .8, .5], carpet: [1, .9, .97, .01, 1, .25], wood: [2, 1.1, .3, .045, .5, 0], ceiling: [3, .62, .9, .03, .7, 0], black: [0, .5, .95, .01, .8, .15], panel: [0, .42, .85, .03, 1, .35], velvet: [4, .34, .95, .006, .22, 1.2], leather: [5, .24, .46, .045, .9, .1],
    shell: [6, .5, .27, .05, .6, 0], metal: [7, .25, .34, .62, 1, 0], matte: [6, .4, .55, .04, .5, 0], sconce: [6, .5, .5, .04, 0, 0], step: [6, .5, .5, .04, 0, 0], exit: [6, .5, .4, .04, 0, 0], down: [6, .5, .5, .04, 0, 0], screen: [0, .5, 1, 0, 0, 0], disc: [6, .1, .35, .05, .3, 0]};
  const names = Object.keys(H.mats), f = x => (+x).toFixed(4), list = fn => names.map(fn).join(',');
  const PTS = [[-1, 20.6], [1, 20.6], [-1, 14.2], [1, 14.2]].map(([a, z]) => { const l = H.sconce.find(p => Math.sign(p[0]) === a && Math.abs(p[2] - z) < .1); return `vec3(${f(l[0] - a * .1)}, ${f(l[1])}, ${f(z)})`; }).join(',');
  const COMMON = `const vec3 PT[5] = vec3[](${PTS}, vec3(0., 9.3, ${f(H.hall[1] - .1)}));
const vec3 ALB[${names.length}] = vec3[](${list((n, i) => `vec3(${H.alb[i].map(f)})`)}); const vec4 M1[${names.length}] = vec4[](${list(n => `vec4(${MAT[n].slice(0, 4).map(f)})`)}); const vec2 M2[${names.length}] = vec2[](${list(n => `vec2(${MAT[n].slice(4).map(f)})`)});\n`;
  const VERT = LENS_GLSL + `
    attribute vec4 nm; uniform float scale; varying vec3 vP, vN, vE, vL; varying float vVis; flat varying int vM; varying vec3 vQ; varying vec3 vS;
    #ifdef HALL
      attribute vec2 luv, duv; varying vec2 vUV, vD;
    #endif
    #ifdef PROPS
      attribute vec4 l0, l1, l2, l3; uniform mat4 zA, zB; uniform vec3 lamp[3], ltop; uniform float top;
    #endif
    #ifdef SEAT
      attribute vec4 b0, b1, at; attribute float sid, aw; uniform sampler2D coef; uniform float bs;
    #endif
    void main(){
      vec3 p = position.xyz * scale, n = nm.xyz; vM = int(nm.w * 127. + .5); vQ = p; vS = n; vE = vL = vec3(0.); vVis = 1.;
      #ifdef HALL
        vUV = luv; vD = duv;
      #endif
      #ifdef PROPS
        vec4 a = l0 * l0 * top, b = l1 * l1 * top, c = l2 * l2, d = l3 * l3; vec3 e = (zA * a + zB * b).rgb; e.r *= c.x * 4.; e.b *= c.y * 4.; vE = e; vVis = d.w;
        vL = (lamp[0] * c.z * ltop.x + lamp[1] * c.w * ltop.y + lamp[2] * d.x * ltop.z) * vec3(d.y * 4., 1., d.z * 4.);
      #endif
      #ifdef SEAT
        vVis = aw; vec3 e = vec3(0.); int s = int(sid + .5); for (int i = 0; i < 4; i++) e += texelFetch(coef, ivec2(i, s), 0).rgb * b0[i] + texelFetch(coef, ivec2(i + 4, s), 0).rgb * b1[i];
        vE = max(e * bs, 0.); float c = cos(at.w), z = sin(at.w); p = vec3(c * p.x - z * p.z, p.y, z * p.x + c * p.z) + at.xyz; n = vec3(c * n.x - z * n.z, n.y, z * n.x + c * n.z); vQ.xz += at.xz * .37;
      #endif
      vP = p; vN = n; gl_Position = lensWarp(projectionMatrix * viewMatrix * vec4(p, 1.));
    }`;
  const FRAG = `precision highp sampler2DArray; ${SRGB}${COMMON}
    uniform sampler2DArray detail, glowT; uniform vec3 sun, haze; uniform float expo, dof; uniform vec4 screen; uniform vec3 lamp[3]; varying vec3 vP, vN, vE, vL; varying float vVis; flat varying int vM; varying vec3 vQ; varying vec3 vS;
    #ifdef HALL
      uniform sampler2D lmA, lmB, lmC, lmD; uniform mat4 zA, zB; uniform vec3 ltop; uniform float top; varying vec2 vUV, vD;
    #endif
    vec3 glow(vec2 p, float l){ p = p * .5 + .25; float a = floor(l); vec3 x = texture(glowT, vec3(p, a)).rgb, y = texture(glowT, vec3(p, min(a + 1., 3.))).rgb; x = mix(x, y, l - a); return x * x; }
    vec3 film(vec3 x){ return clamp(x * (2.51 * x + .03) / (x * (2.43 * x + .59) + .14), 0., 1.); }
    void main(){
      vec4 m = M1[vM]; vec2 m2 = M2[vM]; vec3 N = normalize(vN), P = vP, V = cameraPosition - P; float dist = length(V); V /= dist; vec2 uv; vec3 T, B;
      #ifdef HALL
        uv = vD; T = normalize(abs(N.x) > .7 ? vec3(0., 0., 1.) : vec3(1., 0., 0.)); vec3 E, L; float vis;
        { vec4 a = texture(lmA, vUV), b = texture(lmB, vUV), c = texture(lmC, vUV), d = texture(lmD, vUV); a *= a * top; b *= b * top; c.xy *= c.xy * 4.; c.zw *= c.zw; d *= d;
          E = (zA * a + zB * b).rgb; E.r *= c.x; E.b *= c.y; L = (lamp[0] * c.z * ltop.x + lamp[1] * c.w * ltop.y + lamp[2] * d.x * ltop.z) * vec3(d.y * 4., 1., d.z * 4.); vis = d.w; }
      #else
        vec3 E = vE, L = vL, an = abs(vS); float vis = vVis; if (an.y > an.x && an.y > an.z){ uv = vQ.xz; T = vec3(1., 0., 0.); } else if (an.x > an.z){ uv = vQ.zy; T = vec3(0., 0., 1.); } else { uv = vQ.xy; T = vec3(1., 0., 0.); }
      #endif
      T = normalize(T - N * dot(N, T)); B = cross(N, T); vec4 t = texture(detail, vec3(uv / m.y, m.x)); vec2 b = (t.xy * 255. - 128.) / 127. * m2.x; float near = 1. - smoothstep(5., 16., dist); vec3 Nd = normalize(N + (T * b.x + B * b.y) * (.25 + .75 * near));
      vec3 S = normalize(sun - P), alb = ALB[vM] * (t.a * 1.85); float cav = mix(1., .55 + .6 * t.b, .7 * near);
      /* small bumps turn towards or away from the screen */
      float w = clamp((dot(Nd, S) + .35) / (max(dot(N, S), -.05) + .35), .3, 1.8); vec3 I = (E * w + L) * cav; vec3 c = alb * I;
      float NV = clamp(dot(Nd, V), 0., 1.), fr = pow(1. - NV, 5.); c += (alb * .7 + .02) * m2.y * pow(1. - NV, 3.) * I * 1.6;
      /* the film mirrored in wood, plastic, leather and metal */
      vec3 R = reflect(-V, Nd); float rough = clamp(m.z + (.5 - t.a) * .35, .08, 1.); { vec3 a = dFdx(Nd), d = dFdy(Nd); rough = sqrt(min(1., rough * rough + min(.6 * (dot(a, a) + dot(d, d)), .25))); }      // calmer glints, less flicker
      float F = m.w + (max(1. - rough, m.w) - m.w) * fr; vec3 sp = vec3(0.);
      if (R.z < -.02){ float k = (P.z - .3) / -R.z; vec3 h = P + R * k; vec2 q = vec2(h.x / screen.x + .5, (h.y - screen.z) / screen.y); float l = clamp(rough * rough * k / screen.y * 7., 0., 3.); if (abs(q.x - .5) < 1. && abs(q.y - .5) < 1.) sp = glow(q, l) * smoothstep(0., .55, vis); }
      /* small bright points in plastic, leather and metal: the wall lamps behind you and the glow of the projection window */
      #ifndef HALL
        if (rough < .62){ float a2 = rough * rough; a2 *= a2; for (int i = 0; i < 5; i++){ vec3 l = PT[i] - P; float r2 = dot(l, l); l /= sqrt(r2); vec3 h = normalize(l + V); float nh = max(dot(Nd, h), 0.), q = nh * nh * (a2 - 1.) + 1., nl = max(dot(Nd, l), 0.); sp += (i < 4 ? (lamp[0] + vec3(.25, .14, .07)) * 2.4 : haze * 9.) * (m.w > .3 ? .16 : 1.) * nl * min(a2 / (3.14 * q * q), 40.) / (r2 + 4.); } }
      #endif
      vec3 tint = m.w > .3 ? vec3(1., .8, .52) : vec3(1.); c += tint * F * (sp * (1. - rough * .55) + (E + L) * .8 * (1. - rough * .4));
      EMIT
      /* fine dust in the air scatters some of the screen's light */
      c += haze * (1. - exp(-dist * .010)) * .030 * (.55 + .45 * clamp(-dot(V, normalize(sun - cameraPosition)), 0., 1.));
      c = enc(film(c * expo * .8)); c += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5) / 255.;
      gl_FragColor = vec4(c, dof > 0. ? clamp(abs(1. / dist - 1. / 14.) * dof, 0., 1.) : 1.);
    }`.replace('EMIT', `if (vM == ${H.mats.sconce}) c = lamp[0] * 2.4; else if (vM == ${H.mats.step}) c = lamp[2] * .55; else if (vM == ${H.mats.down}) c += lamp[1] * 2.; else if (vM == ${H.mats.exit}) c = vec3(.34, .012, .008);`);
  const scene = new THREE.Scene();
  const surface = (define, more = {}) => keep(new THREE.ShaderMaterial({uniforms: {...U, ...more}, defines: {[define]: 1}, vertexShader: VERT, fragmentShader: FRAG}));
  const add = (geo, mat, order = 0) => { const m = new THREE.Mesh(keep(geo), mat); m.frustumCulled = false; m.matrixAutoUpdate = false; m.renderOrder = order; scene.add(m); return m; };
  const inter = (a, stride, parts, norm, geo) => { const b = new THREE.InterleavedBuffer(a, stride); for (const [n, size, off] of parts) geo.setAttribute(n, new THREE.InterleavedBufferAttribute(b, size, off, norm)); };
  function geometry(n, G = THREE.BufferGeometry){ const o = new G(); inter(arr(n + '.pos'), 4, [['position', 3, 0], ['aw', 1, 3]], true, o); o.setAttribute('nm', new THREE.BufferAttribute(arr(n + '.nrm'), 4, true)); o.setIndex(new THREE.BufferAttribute(arr(n + '.idx'), 1)); return o; }
  const hall = geometry('hall'); hall.setAttribute('luv', new THREE.BufferAttribute(arr('hall.luv'), 2, true)); hall.setAttribute('duv', new THREE.BufferAttribute(arr('hall.uv'), 2));
  H['hall.idx'].groups.forEach(([a, n, m]) => { if (m !== H.mats.screen) hall.addGroup(a, n, 0); }); add(hall, [surface('HALL', {scale: {value: H['hall.pos'].scale}})]);
  /* neighbouring groups in one draw call */
  { const gs = hall.groups; for (let i = gs.length - 1; i > 0; i--) if (gs[i - 1].start + gs[i - 1].count === gs[i].start){ gs[i - 1].count += gs[i].count; gs.splice(i, 1); } }
  const props = geometry('props'); inter(arr('props.light'), 16, [['l0', 4, 0], ['l1', 4, 4], ['l2', 4, 8], ['l3', 4, 12]], true, props); add(props, surface('PROPS', {scale: {value: H['props.pos'].scale}}));
  /* seats near you are finer than those far away */
  const seatLOD = [0, 1, 2].map(i => seatGeo('seat', i, NSEAT)), armLOD = [0, 1].map(i => seatGeo('arm', i, NALL - NSEAT));
  function seatGeo(n, i, max){
    const o = geometry(n + i, THREE.InstancedBufferGeometry); inter(arr(`${n}${i}.b`), 8, [['b0', 4, 0], ['b1', 4, 4]], true, o); const at = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4), sid = new THREE.InstancedBufferAttribute(new Float32Array(max), 1); at.setUsage(THREE.DynamicDrawUsage); sid.setUsage(THREE.DynamicDrawUsage); o.setAttribute('at', at); o.setAttribute('sid', sid); o.instanceCount = 0;
    const m = add(o, surface('SEAT', {scale: {value: H[`${n}${i}.pos`].scale}, bs: {value: H[`${n}${i}.b`].scale}}), -1); return {o, at, sid, m, tris: o.index.count / 3};
  }
  const lookV = new V3(), lastV = new V3(9, 9, 9); let lodK = low ? .72 : 1;
  function choose(cam, half){                                // only seats you can see, at the detail they need
    lookV.set(0, 0, -1).applyQuaternion(cam.quaternion); if (lookV.distanceToSquared(lastV) < .0004) return; lastV.copy(lookV); const cosA = Math.cos(Math.min(3.1, half + .12));
    sets.forEach(({at}, k) => {
      const L = k ? armLOD : seatLOD, n = L.map(() => 0);
      for (let i = 0; i < at.length; i += 4){
        const x = at[i] - eye.x, y = at[i + 1] + .6 - eye.y, z = at[i + 2] - eye.z, d = Math.hypot(x, y, z); if (d > 1.5 && (x * lookV.x + y * lookV.y + z * lookV.z) / d < cosA - .75 / d) continue;
        const l = k ? (d < 3.2 * lodK ? 0 : 1) : d < 2.9 * lodK ? 0 : d < 7.5 * lodK ? 1 : 2, q = L[l], j = n[l]++; q.at.array.set(at.subarray(i, i + 4), j * 4); q.sid.array[j] = i / 4 + (k ? NSEAT : 0);
      }
      L.forEach((q, l) => { q.o.instanceCount = n[l]; q.m.visible = n[l] > 0; q.at.needsUpdate = q.sid.needsUpdate = true; });
    });
  }
  /* the screen: the film as it is, plus the light that comes back from the hall */
  const sg = keep(new THREE.PlaneGeometry(1, 1, 24, 12)), screenM = new THREE.Mesh(sg, keep(new THREE.ShaderMaterial({uniforms: U, vertexShader: LENS_GLSL + 'uniform vec4 screen; varying vec2 v; void main(){ v = uv; float x = position.x * screen.x; vec3 p = vec3(x, screen.z + uv.y * screen.y, screen.w - sqrt(screen.w * screen.w - x * x) + .01); gl_Position = lensWarp(projectionMatrix * viewMatrix * vec4(p, 1.)); }',
    fragmentShader: FILM + `uniform vec3 haze, lamp[3]; uniform float dof, bk; varying vec2 v; void main(){ vec2 a = dFdx(v), b = dFdy(v); vec3 c = (filmAt(v + a * .125 + b * .375) + filmAt(v - a * .125 - b * .375) + filmAt(v + a * .375 - b * .125) + filmAt(v - a * .375 + b * .125)) * .25;
      vec2 e = smoothstep(vec2(0.), vec2(.0012, .002), min(v, 1. - v)); vec3 l = lin(c) * gain + (haze * .012 + lamp[0] * .010 + lamp[1] * .02) * bk; gl_FragColor = vec4(enc(l * mix(.15, 1., e.x * e.y)), dof > 0. ? .0 : 1.); }`})));
  screenM.frustumCulled = false; scene.add(screenM);
  /* things that only add light: projector beam and the shine around the lamps */
  const glowMat = (vertexShader, fragmentShader) => keep(new THREE.ShaderMaterial({uniforms: U, vertexShader: LENS_GLSL + vertexShader, fragmentShader, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor}));
  const lens0 = new V3(0, 9.3, H.hall[1] - .12), beam = new THREE.BufferGeometry(); { const p = [], u = [], ix = [], rows = low ? 4 : 7, N = 14; for (let r = 0; r < rows; r++){ const v = (r + .5) / rows; for (let i = 0; i <= N; i++) for (let j = 0; j <= 8; j++){ const t = .02 + .98 * i / N, s = j / 8; p.push((s - .5) * SW * t, lens0.y + (SB + v * SH - lens0.y) * t, lens0.z * (1 - t) + .2 * t); u.push(s, v, t); if (i < N && j < 8){ const k = r * (N + 1) * 9 + i * 9 + j; ix.push(k, k + 1, k + 10, k, k + 10, k + 9); } } } beam.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); beam.setAttribute('bv', new THREE.Float32BufferAttribute(u, 3)); beam.setIndex(ix); }
  const beamM = add(beam, glowMat('attribute vec3 bv; varying vec3 v; varying float d; void main(){ v = bv; d = distance(cameraPosition, position); gl_Position = lensWarp(projectionMatrix * viewMatrix * vec4(position, 1.)); }',
    `precision highp sampler2DArray; uniform sampler2DArray glowT; uniform float time, expo; varying vec3 v; varying float d; void main(){ vec3 c = texture(glowT, vec3(v.xy * .5 + .25, 1.)).rgb; vec2 e = smoothstep(vec2(0.), vec2(.05), v.xy) * smoothstep(vec2(0.), vec2(.05), 1. - v.xy);
      float n = .8 + .2 * sin(v.x * 34. + v.y * 57. + time * .21) * sin(v.x * 13. - time * .13 + v.y * 21.); gl_FragColor = vec4(c * c * expo * e.x * n * ${low ? '.0008' : '.00045'} / (v.z * v.z + .05) * smoothstep(1., .75, v.z) * smoothstep(.4, 2.5, d), 0.); }`), 5);
  const halo = new THREE.BufferGeometry(); { const p = [], c = [], w = [], ix = []; const one = (x, y, z, r, k) => { const i = p.length / 3; for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]){ p.push(x, y, z); c.push(a, b); w.push(r, k); } ix.push(i, i + 1, i + 2, i, i + 2, i + 3); }; for (const [x, y, z] of H.sconce) for (const s of [-1, 1]) one(x, y + s * .16, z, .34, 0); for (const [x, y, z] of H.down) one(x, y - .03, z, .30, 1);
    halo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); halo.setAttribute('co', new THREE.Float32BufferAttribute(c, 2)); halo.setAttribute('rk', new THREE.Float32BufferAttribute(w, 2)); halo.setIndex(ix); }
  add(halo, glowMat('attribute vec2 co, rk; uniform vec3 lamp[3]; varying vec2 v; varying vec3 l; void main(){ v = co; l = rk.y < .5 ? lamp[0] : lamp[1]; vec4 p = viewMatrix * vec4(position, 1.); p.xy += co * rk.x; p.z += .12; gl_Position = lensWarp(projectionMatrix * p); }', 'varying vec2 v; varying vec3 l; void main(){ float r = length(v); gl_FragColor = vec4(l * (.10 * exp(-r * r * 22.) + .028 * pow(max(0., 1. - r), 2.)), 0.); }'), 6);
  { const c = document.createElement('canvas'); c.width = 256; c.height = 108; const x = c.getContext('2d'); x.fillStyle = '#5c0a06'; x.fillRect(0, 0, 256, 108); x.fillStyle = '#ffd9cf'; x.font = '700 78px "Helvetica Neue",Arial,sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('EXIT', 128, 58); const t = keep(new THREE.CanvasTexture(c)); t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4;
    const o = new THREE.BufferGeometry(), p = [], u = [], ix = [], X = H.hall[0] - .11 - .115; [-1, 1].forEach((s, k) => { for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]]){ p.push(s * X, 2.46 + (b - .5) * .176, 4 + (a - .5) * .42 * s); u.push(a, b); } ix.push(k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3); }); o.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); o.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2)); o.setIndex(ix);
    const m = keep(new THREE.ShaderMaterial({uniforms: {...U, sign: {value: t}}, side: THREE.DoubleSide, vertexShader: LENS_GLSL + 'varying vec2 v; varying float d; void main(){ v = uv; d = distance(cameraPosition, position); gl_Position = lensWarp(projectionMatrix * viewMatrix * vec4(position, 1.)); }', fragmentShader: 'uniform sampler2D sign; uniform float dof; varying vec2 v; varying float d; void main(){ gl_FragColor = vec4(texture2D(sign, v).rgb * .8, dof > 0. ? clamp(abs(1. / d - 1. / 14.) * dof, 0., 1.) : 1.); }'})); add(o, m, 1); }

  /* ---------- the film ---------- */
  const black = keep(new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1)); black.needsUpdate = true; U.map.value = black;
  const st = {video: null, own: false, live: false, url: '', name: '', blind: 0, vfc: 0, dirty: false, small: null, rt: null, t: 0, seen: false, tries: 0, n: 0, m: 0, wide: false, calm: false, last: 0, fix: null};
  function fitFilm(){ const v = st.video, a = v && v.videoWidth ? v.videoWidth / v.videoHeight : 16 / 9, s = SW / SH; U.fit.value.set(a < s ? s / a : 1, a > s ? a / s : 1); }
  function dropFilm(){
    const v = st.video; if (!v) return; if (st.vfc && v.cancelVideoFrameCallback) v.cancelVideoFrameCallback(st.vfc); st.vfc = 0; sound.off(); st.video = null;
    if (st.own){ v.pause(); v.removeAttribute('src'); v.load(); v.remove(); } if (st.url){ URL.revokeObjectURL(st.url); st.url = ''; } st.own = false;
    if (st.fix){ st.fix.stop(); st.fix = null; } if (st.rt){ st.rt.dispose(); st.rt = null; } if (film.tex){ film.tex.dispose(); film.tex = null; } st.small = null; st.seen = false; st.t = st.tries = st.n = st.m = upMs = 0; U.map.value = black; U.gain.value = 0; want.fill(0); fresh = true;
  }
  const CODES = {1: 'Loading was stopped', 2: 'The file could not be read', 3: 'This video is damaged, or your phone cannot decode it', 4: 'Your browser cannot play this kind of video'};
  /* what: {video, own, url, name, file}. own: this video belongs to the cinema and is thrown away with everything it holds */
  function play(what){
    dropFilm(); const v = what.video; Object.assign(st, {video: v, own: !!what.own, url: what.url || '', name: what.name || '', live: !what.own});
    const t = film.tex = new THREE.Texture(v); t.generateMipmaps = false; t.minFilter = t.magFilter = THREE.LinearFilter; t.isVideoTexture = true; t.update = () => {};      // frame() decides when it is uploaded
    const tick = () => { if (st.video !== v) return; st.dirty = true; if (v.currentTime > 0) st.t = v.currentTime; st.vfc = v.requestVideoFrameCallback(tick); }; if (v.requestVideoFrameCallback) st.vfc = v.requestVideoFrameCallback(tick);
    return new Promise((ok, no) => {
      let done = false, fixing = false, tried = false, told = '', slow = 0, hang = 0, lives = 3, again = true; const file = what.file, alive = () => st.video === v, end = f => { done = true; clearTimeout(slow); clearTimeout(hang); f(); };
      const bad = m => { if (done){ if (alive()){ dropFilm(); onNote(m); } return; } end(() => { if (!alive()) return no(new Error('')); dropFilm(); no(new Error(m)); }); };
      /* cinema-remux.js feeds the film to the browser in small parts. Needed for very large films on iPhones, and when only the wrapper is the problem (MKV, HEVC labelled "hev1") */
      const feed = (at, sorry) => {
        fixing = tried = true; import('./cinema-remux.js').then(m => alive() && m.rewrap(file, v, e => broke(e), {at, small: what.small, apple: what.apple})).then(f => {
          fixing = false; if (!f) return; if (!alive()) return f.stop(); st.fix = f; if (f.note && !at) onNote(f.note); if (v.error) broke(v.error); else if (v.readyState >= 2) ready();
        }).catch(e => { fixing = false; if (alive()) sorry(e.friendly ? e.message : '', e); });
      };
      const unfeed = () => { if (st.fix){ st.fix.stop(); st.fix = null; } };
      /* the browser's own player */
      const plain = m => { unfeed(); told = m; clearTimeout(hang); if (!st.url) st.url = URL.createObjectURL(file); v.src = st.url; v.play().catch(() => {}); };
      /* it stopped in the middle (another app, a call, little memory): carry on at the same spot */
      const broke = e => {
        if (fixing || !alive()) return; const why = `This film is damaged, or your phone cannot play it (${String(e && (e.name && e.name !== 'Error' ? e.name : e.message) || 'stopped').slice(0, 60)})`, t = v.currentTime || st.t, go = !v.paused || !!v.error;
        if (!done){ unfeed(); if (again){ again = false; return feed(what.at || 0, m => what.plain ? plain(m) : bad(m || why)); } return what.plain ? plain(why) : bad(why); } if (!lives-- || t < 1) return bad(why); unfeed(); feed(t, m => bad(m || why)); if (!go) v.addEventListener('loadeddata', () => v.pause(), {once: true});
      };
      const retry = why => { if (fixing || !alive()) return; if (st.fix) return broke(v.error); if (!file || tried) return bad(told || why); onNote('Getting this film ready for your phone…'); feed(0, m => bad(m || why)); };
      const failed = () => retry((CODES[v.error && v.error.code] || CODES[4]) + (file && (!v.error || v.error.code >= 3) ? '. Try an MP4 (H.264) copy of it' : ''));
      const ready = () => { if (done || fixing) return; if (!alive()) return end(() => no(new Error(''))); if (!v.videoWidth) return retry('Your phone can play the sound of this file, but not its picture. Try an MP4 (H.264) copy of it'); fitFilm(); st.dirty = true; end(() => ok(v)); };
      slow = setTimeout(() => alive() && onNote('Still loading. Very large films can take a moment'), 9000);
      v.addEventListener('resize', () => alive() && fitFilm()); v.addEventListener('error', failed); v.addEventListener('loadeddata', ready);
      if (what.way === 'feed'){ feed(what.at || 0, m => what.plain ? plain(m) : bad(m || CODES[4])); hang = setTimeout(() => { if (!done && alive()) what.plain ? plain('') : bad('Your phone did not start this film. Close other apps and try again'); }, 25000); return; }
      if (v.error) failed(); else if (v.readyState >= 2) ready();
    });
  }
  /* Films up to about 2.5K go to the graphics chip as they are. 4K goes there once per picture and is made smaller on the chip: the cinema screen covers
     some 700 dots per eye, so 1920 show all of it, without flicker. A phone that cannot do that (error, black picture, too slow) gets it through a canvas */
  let upMs = 0; const long = v => Math.max(v.videoWidth, v.videoHeight), sized = (v, m) => { const k = Math.min(1, m / long(v)); return [Math.round(v.videoWidth * k), Math.round(v.videoHeight * k)]; };
  const maxTex = Math.min(4096, gl.capabilities.maxTextureSize), copyM = keep(new THREE.ShaderMaterial({uniforms: {t: {value: null}}, depthTest: false, depthWrite: false, vertexShader: FS, fragmentShader: 'uniform sampler2D t; varying vec2 v; void main(){ gl_FragColor = vec4(texture2D(t, v).rgb, 1.); }'}));
  function viaCanvas(v, m){ const c = document.createElement('canvas'); [c.width, c.height] = sized(v, m); st.small = c.getContext('2d', {alpha: false}); film.tex.dispose(); film.tex.image = c; if (st.rt){ st.rt.dispose(); st.rt = null; } upMs = st.m = 0; st.dirty = true; }
  function look(){                                           // has a picture arrived at all? Only a really black film may stay black
    let m = 0; for (let i = 0; i < raw.length; i++) if (i % 4 < 3 && raw[i] > m) m = raw[i]; if (m > 8){ st.seen = true; return; } const v = st.video; if (!v || st.small || st.tries++ % 12) return;
    try { const c = document.createElement('canvas'); c.width = 16; c.height = 9; const x = c.getContext('2d', {willReadFrequently: true}); x.drawImage(v, 0, 0, 16, 9); const d = x.getImageData(0, 0, 16, 9).data; for (let i = 0; i < d.length; i++) if (i % 4 < 3 && d[i] > 40) return viaCanvas(v, low ? 1280 : 1920); } catch {}
  }
  function frame(){                                          // a new picture of the film -> texture, once for both eyes
    const v = st.video; if (!v || v.readyState < 2 || !v.videoWidth) return; if (!v.requestVideoFrameCallback) st.dirty = !v.paused || st.dirty; if (!st.dirty || fence && upMs > 9) return;
    const L = long(v), t0 = performance.now(); if (st.calm && L > 2600 && t0 - st.last < 30) return; st.dirty = false; st.last = t0;      // a struggling phone: 30 pictures a second are enough
    if (!st.small){ if (L > maxTex || L > 2600 && low || st.m > 4 && upMs > 11 && L > 1300) viaCanvas(v, low ? 1280 : 1920); } else if (st.m > 4 && upMs > 12 && Math.max(st.small.canvas.width, st.small.canvas.height) > 1300) viaCanvas(v, 1280);
    if (st.small){ st.dirty = false; st.small.drawImage(v, 0, 0, st.small.canvas.width, st.small.canvas.height); } const check = st.n++ < 3 && !st.small; if (check) while (g.getError());
    film.tex.needsUpdate = true; try { gl.initTexture(film.tex); } catch (e){ dropFilm(); onNote('This site does not allow its video on the cinema screen'); return; }
    if (check && g.getError()) return viaCanvas(v, low ? 1280 : 1920);
    if (!st.small && L > 2600){
      const [w, h] = sized(v, st.wide ? 2560 : 1920); if (!st.rt || st.rt.width !== w || st.rt.height !== h){ if (st.rt) st.rt.dispose(); st.rt = new THREE.WebGLRenderTarget(w, h, {depthBuffer: false, generateMipmaps: false}); }
      copyM.uniforms.t.value = film.tex; oQuad.material = copyM; gl.setRenderTarget(st.rt); gl.render(oScene, oCam); gl.setRenderTarget(null);
    }
    U.map.value = st.rt ? st.rt.texture : film.tex; U.gain.value = 1; if (st.m++) upMs += (performance.now() - t0 - upMs) / Math.min(st.m - 1, 8); measure();      // the first one on a new way is always slow
  }

  /* ---------- sound: two speakers behind the screen, a little echo of the hall ---------- */
  const sound = (() => {
    let ac = null, n = null, on = false, vol = 1;
    function impulse(){ const len = ac.sampleRate * .9 | 0, b = ac.createBuffer(2, len, ac.sampleRate); for (let c = 0; c < 2; c++){ const d = b.getChannelData(c); let lp = 0; for (let i = 0; i < len; i++){ const t = i / ac.sampleRate, k = .55 * Math.exp(-t * 6); lp += ((Math.random() * 2 - 1) - lp) * Math.min(1, .12 + k); d[i] = t < .012 ? 0 : lp * Math.exp(-t * 7.5); } for (const [t, a] of [[.019, .5], [.031, .35], [.047, .28], [.068, .2]]) d[(t + c * .0023) * ac.sampleRate | 0] += a * .5; } return b; }
    return {
      start(v, ctx){                                         // only once the context really runs: before that the video simply plays its own sound
        if (n || !ctx || ctx.state !== 'running') return on; ac = ctx;
        try {
          const s = ac.createMediaElementSource(v), split = ac.createChannelSplitter(2), out = ac.createGain(), dry = ac.createGain(), pan = ac.createGain(), wet = ac.createGain(), rev = ac.createConvolver(), up = ac.createGain(); up.channelCount = 2; up.channelCountMode = 'explicit';
          n = {v, s, out}; out.connect(ac.destination); s.connect(up); dry.gain.value = .45; pan.gain.value = .75; wet.gain.value = .11; rev.buffer = impulse(); up.connect(dry).connect(out); up.connect(split); up.connect(rev).connect(wet).connect(out); pan.connect(out);
          [-1, 1].forEach((sd, c) => { const p = ac.createPanner(); p.panningModel = low ? 'equalpower' : 'HRTF'; p.rolloffFactor = 0; const X = sd * SW * .36, Y = SB + SH / 2 - eye.y, Z = -eye.z; if (p.positionX){ p.positionX.value = X; p.positionY.value = Y; p.positionZ.value = Z; } else p.setPosition(X, Y, Z); split.connect(p, c); p.connect(pan); });
          on = true; this.volume(vol);
        } catch {} return on;
      },
      volume(k){ vol = k; if (n) n.out.gain.value = k; else if (st.video) st.video.volume = k; },      // iPhones ignore video.volume, but not this
      head(fx, fy, fz, ux, uy, uz){ if (!on) return; const l = ac.listener; if (l.forwardX){ l.forwardX.value = fx; l.forwardY.value = fy; l.forwardZ.value = fz; l.upX.value = ux; l.upY.value = uy; l.upZ.value = uz; } else l.setOrientation(fx, fy, fz, ux, uy, uz); },
      off(){ if (n){ try { n.s.disconnect(); n.out.disconnect(); } catch {} n = null; on = false; } }, get spatial(){ return on; }
    };
  })();

  /* ---------- drawing ---------- */
  const cams = [new THREE.PerspectiveCamera(), new THREE.PerspectiveCamera()], yawQ = new THREE.Quaternion(), upV = new V3(0, 1, 0); cams.forEach(c => { c.matrixAutoUpdate = false; });
  let yaw = 0, dofRT = null, dofM = null; const stat = {calls: 0, tris: 0};
  const api = {
    eye, screen: {w: SW, h: SH, y: SB + SH / 2 - eye.y, z: eye.z}, film: st, sound, stat, U, lit: zones, play, drop: dropFilm,
    set yaw(a){ yaw = a; lastV.set(9, 9, 9); }, get yaw(){ return yaw; }, get house(){ return house; }, set lod(k){ lodK = k; lastV.set(9, 9, 9); }, get lod(){ return lodK; },
    /* blind: a player we may not look into (YouTube ...). Then the screen gives a plain, even light of that strength */
    blind(k){ if (st.video || st.blind === k) return; st.blind = k; for (let i = 0; i < want.length; i += 3){ want[i] = k * .92; want[i + 1] = k * .97; want[i + 2] = k * 1.05; } fresh = true; },
    set lights(k){ houseTo = k; }, set calm(k){ st.calm = k; }, beam(on){ beamM.visible = on; },
    /* the picture on the way through the chip: call once per frame before draw() */
    update(dt, time){ U.time.value = time % 1000; collect(); frame(); relight(dt); },
    draw(eyes, place, {preview = false} = {}){              // eyes: the app's cameras; place(i): sets the part of the canvas for eye i
      yawQ.setFromAxisAngle(upV, -yaw); const n = eyes.length; let half = 0; if (st.wide !== preview){ st.wide = preview; if (st.rt) st.dirty = true; }
      eyes.forEach((c, i) => { const k = cams[i]; k.fov = c.fov; k.aspect = c.aspect; k.near = .08; k.far = 48; k.updateProjectionMatrix(); k.quaternion.copy(yawQ).multiply(c.quaternion); k.position.set(n > 1 ? (i ? IPD : -IPD) / 2 : 0, 0, 0).applyQuaternion(k.quaternion).add(eye); k.updateMatrix(); k.matrixWorld.copy(k.matrix); k.matrixWorldInverse.copy(k.matrix).invert(); const t = Math.tan(k.fov * Math.PI / 360); half = Math.atan(t * Math.hypot(1, c.aspect)) * (n > 1 ? 1.12 : 1); });
      choose(cams[0], half); const q = cams[0].quaternion; lookV.set(0, 0, -1).applyQuaternion(q); const a = lookV.x, b = lookV.y, c = lookV.z; lookV.set(0, 1, 0).applyQuaternion(q); sound.head(a, b, c, lookV.x, lookV.y, lookV.z);
      stat.calls = stat.tris = 0; const count = () => { stat.calls += gl.info.render.calls; stat.tris += gl.info.render.triangles; };
      if (preview && !low) return focus(place, count);
      U.dof.value = 0; eyes.forEach((_, i) => { place(i); gl.render(scene, cams[i]); count(); });
    },
    warm(){ return gl.compileAsync ? gl.compileAsync(scene, cams[0]) : Promise.resolve(); }, scene,
    dispose(){ dropFilm(); if (fence) g.deleteSync(fence); g.deleteBuffer(pbo); for (const x of trash) x.dispose(); quad.dispose(); if (dofRT) dofRT.dispose(); if (dofM) dofM.dispose(); trash.length = 0; }
  };
  /* normal view only: seats close to you a little out of focus, like through a camera. Never in the headset */
  function focus(place, count){
    const s = gl.getDrawingBufferSize(new THREE.Vector2()); if (!dofRT){ dofRT = new THREE.WebGLRenderTarget(s.x, s.y, {samples: 4, generateMipmaps: false}); dofM = new THREE.ShaderMaterial({uniforms: {t: {value: dofRT.texture}, px: {value: new THREE.Vector2()}}, depthTest: false, depthWrite: false, vertexShader: FS, fragmentShader: `uniform sampler2D t; uniform vec2 px; varying vec2 v; void main(){ vec4 c = texture2D(t, v); vec3 s = c.rgb; float n = 1.; for (int i = 1; i < 22; i++){ float a = float(i) * 2.39996, r = sqrt(float(i) / 21.); vec4 q = texture2D(t, v + vec2(cos(a), sin(a)) * r * px); float w = smoothstep(r - .25, r + .05, max(q.a, 0.)) ; s += q.rgb * w; n += w; } vec2 e = v - .5; gl_FragColor = vec4(s / n * (1. - .35 * dot(e, e) * 1.6), 1.); }`}); }
    if (dofRT.width !== s.x || dofRT.height !== s.y) dofRT.setSize(s.x, s.y); U.dof.value = .55; const r = Math.min(s.x, s.y) * .011; dofM.uniforms.px.value.set(r / s.x, r / s.y); gl.setRenderTarget(dofRT); gl.setClearColor(0, 1); gl.clear(); gl.render(scene, cams[0]); count(); gl.setRenderTarget(null); oQuad.material = dofM; place(0); gl.render(oScene, oCam); U.dof.value = 0;
  }
  relight(1); return api;
}
