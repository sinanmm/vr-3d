/* SK Vision cinema: films in a wrapper the browser does not accept.
   Many 4K films hold a picture the phone can decode (HEVC, H.264, AV1), but come as MKV or TS, or as an MP4 whose HEVC is labelled "hev1",
   which iPhones refuse. This puts the same picture and sound into the form browsers take, piece by piece while the film runs. Nothing is
   encoded again, so nothing gets worse, and nothing leaves the phone. Loaded only when the browser has refused a file. */
const LIB = './cinema/mediabunny-1.66.8.min.js';            // github.com/Vanilagy/mediabunny, MPL-2.0, unchanged file of the npm package
const NAMES = {avc: 'H.264', hevc: 'HEVC (H.265)', av1: 'AV1', vp9: 'VP9', vp8: 'VP8', prores: 'ProRes', ac3: 'Dolby Digital', eac3: 'Dolby Digital Plus', dts: 'DTS', truehd: 'Dolby TrueHD'};
const AHEAD = 15, MAX = 60e6;                              // how far to work ahead: seconds, bytes
const say = m => Object.assign(new Error(m), {friendly: true}), wait = ms => new Promise(r => setTimeout(r, ms));

export async function rewrap(file, v, fail){
  const MS = window.ManagedMediaSource || window.MediaSource; if (!MS) throw say('This kind of film needs iOS 17.1 or later. An MP4 copy (H.264) will work');
  let M; try { M = await import(LIB); } catch { throw say('This film needs a small helper from the internet. Check your connection and choose it again'); }
  const input = new M.Input({formats: M.ALL_FORMATS, source: new M.BlobSource(file)});
  if (!await input.canRead().catch(() => false)) throw say('This file is not a video this app knows, or it is damaged');
  const vt = await input.getPrimaryVideoTrack(); if (!vt) throw say('There is no picture in this file');
  const type = async (t, kind) => { const c = await t.getCodec(), s = c && await t.getCodecParameterString(), m = s && `${kind}/mp4; codecs="${s.replace(/^hev1/, 'hvc1')}"`; return m && MS.isTypeSupported(m) ? m : ''; };
  const vm = await type(vt, 'video'), vc = await vt.getCodec();
  if (!vm) throw say(`This film is ${NAMES[vc] || 'in a rare format'}, ${await vt.getDisplayWidth()} x ${await vt.getDisplayHeight()}. This phone cannot play that. An MP4 copy in H.264 will work`);
  let at = null, am = ''; const all = await input.getAudioTracks(); for (const t of all) if (am = await type(t, 'audio')){ at = t; break; }
  const note = all.length && !at ? `Your browser cannot play the sound of this film (${NAMES[await all[0].getCodec()] || 'rare format'}), so it runs without sound` : '';
  const zero = await vt.getFirstTimestamp(), length = (await input.getDurationFromMetadata().catch(() => null) || await input.computeDuration()) - zero;

  /* one lane for the picture, one for the sound */
  const ms = new MS(), url = URL.createObjectURL(ms); let dead = false;
  await new Promise(ok => { ms.addEventListener('sourceopen', ok, {once: true}); v.disableRemotePlayback = true; v.src = url; v.load(); }); URL.revokeObjectURL(url);
  ms.duration = length;
  const lanes = [[vt, vm, 'video'], [at, am, 'audio']].filter(l => l[0]).map(([track, mime, kind]) => ({track, kind, sb: ms.addSourceBuffer(mime), sink: new M.EncodedPacketSink(track), q: Promise.resolve(), keys: [], sizes: [], done: false, last: 1e9, gen: 0}));      // last: where this lane ends, once known
  /* everything that touches the buffer waits for its turn */
  const turn = (l, f) => l.q = l.q.catch(() => {}).then(() => { if (dead || ms.readyState === 'closed') return; const w = f(); return l.sb.updating ? new Promise(ok => l.sb.addEventListener('updateend', ok, {once: true})) : w; });
  const has = (l, t) => { const b = l.sb.buffered; for (let i = 0; i < b.length; i++) if (t >= b.start(i) - (b.start(i) < .5 ? .5 : .01) && t < b.end(i) - .05) return b.end(i) - t; return 0; };      // the very first picture may come a little late
  const tidy = l => { const now = v.currentTime, k = l.keys.filter(x => x < now - 4).pop(); if (k === undefined || !l.sb.buffered.length || l.sb.buffered.start(0) > k - 6) return; l.keys = l.keys.filter(x => x >= k); return turn(l, () => l.sb.remove(0, k)); };      // only whole groups of pictures, or the running one breaks
  async function append(l, data, my){
    for (;;){
      let full = false; await turn(l, () => { if (my !== l.gen) return; try { l.sb.appendBuffer(data); } catch (e){ if (e.name !== 'QuotaExceededError') throw e; full = true; } });
      if (!full || my !== l.gen || dead) return; const now = v.currentTime, k = l.keys.filter(x => x <= now).pop(); if (k > 0) await turn(l, () => l.sb.remove(0, k)); await wait(400);
    }
  }
  async function run(l, t, my){
    l.done = false; l.keys = []; l.sizes = [];
    await turn(l, () => { if (ms.readyState === 'open') l.sb.abort(); l.sb.remove(0, Infinity); });
    const first = await l.sink.getKeyPacket(t + zero - (l.kind === 'audio' ? .3 : 0)) || await l.sink.getFirstKeyPacket(); if (my !== l.gen || !first) return;
    const base = first.timestamp, cfg = await l.track.getDecoderConfig(); await turn(l, () => { if (my === l.gen) l.sb.timestampOffset = base - zero; });
    const src = l.kind === 'video' ? new M.EncodedVideoPacketSource(await l.track.getCodec()) : new M.EncodedAudioPacketSource(await l.track.getCodec());
    const out = new M.Output({format: new M.Mp4OutputFormat({fastStart: 'fragmented', minimumFragmentDuration: .5}), target: new M.StreamTarget(new WritableStream({write: c => append(l, c.data, my)}))});
    if (l.kind === 'video') out.addVideoTrack(src, {rotation: await l.track.getRotation()}); else out.addAudioTrack(src);
    await out.start(); let meta = {decoderConfig: cfg}, end = 0;
    for await (const p of l.sink.packets(first)){
      if (my !== l.gen) break; if (p.timestamp < base) continue;                         // pictures that belong to the part before the jump
      const at = p.timestamp - zero; end = Math.max(end, at + p.duration); if (p.type === 'key') l.keys.push(at); l.sizes.push([at, p.data.byteLength]);
      await src.add(p.clone({timestamp: p.timestamp - base}), meta); meta = undefined;
      for (;;){                                                                        // far enough ahead: rest
        const now = v.currentTime; while (l.sizes.length && l.sizes[0][0] < now) l.sizes.shift(); if (l.sizes.length > 40 && !(l.sizes.length % 40)) tidy(l);
        if (my !== l.gen || has(l, now) < 3 || at < now + AHEAD && l.sizes.reduce((a, x) => a + x[1], 0) < MAX) break; tidy(l); await wait(250);
      }
    }
    if (my !== l.gen) return out.cancel().catch(() => {});
    await out.finalize(); if (my !== l.gen) return; l.done = true; l.last = end; if (lanes.every(x => x.done)) { await Promise.all(lanes.map(x => x.q)); if (my === l.gen && ms.readyState === 'open') ms.endOfStream(); }
  }
  /* only what is missing is loaded again: replacing a part the browser is just reading makes it skip to the next key picture */
  const go = (t, which) => { for (const l of which){ const my = ++l.gen; run(l, t, my).catch(e => { if (my === l.gen && !dead) fail(e); }); } };
  const jump = () => { const t = v.currentTime; if (!dead) go(t, lanes.filter(l => !has(l, t) && t < l.last - .06)); };
  v.addEventListener('seeking', jump);
  let stuck = 0; const watch = setInterval(() => {            // phones may throw buffered parts away
    const t = v.currentTime, lost = v.seeking || v.readyState > 2 ? [] : lanes.filter(l => !has(l, t) && t < l.last - .06 && (l.done || l.sb.buffered.length && l.sb.buffered.end(l.sb.buffered.length - 1) > t + .5)); stuck = lost.length ? stuck + 1 : 0; if (stuck > 2){ stuck = 0; go(t, lost); }
  }, 500);
  go(0, lanes); v.play().catch(() => {});
  return {note, stop(){ dead = true; for (const l of lanes) l.gen++; clearInterval(watch); v.removeEventListener('seeking', jump); try { input.dispose(); } catch {} }};
}
