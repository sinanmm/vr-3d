/* SK Vision cinema: films that are too big or in a wrapper the browser does not accept.
   1. iPhones read a film picked from the phone to its end and keep all of it in memory. With a film of some GB, iOS then stops the page.
   2. Many films hold a picture the phone can decode (HEVC, H.264, AV1), but come as MKV or TS, or as an MP4 whose HEVC is labelled "hev1".
   This reads the file in small parts while the film runs, puts the same picture into the form browsers take, and throws old parts away, so the
   length and size of the film do not matter. The picture is never encoded again. Sound the phone cannot play (DTS, TrueHD ...) is turned into AAC.
   Nothing leaves the phone. */
const V = '-1.66.8.min.js', LIB = './cinema/mediabunny' + V;            // github.com/Vanilagy/mediabunny, MPL-2.0, unchanged files of the npm packages
const NAMES = {avc: 'H.264', hevc: 'HEVC (H.265)', av1: 'AV1', vp9: 'VP9', vp8: 'VP8', prores: 'ProRes', ac3: 'Dolby Digital', eac3: 'Dolby Digital Plus', dts: 'DTS', truehd: 'Dolby TrueHD'};
const OLD = [[/^RIFF....AVI/s, 'AVI'], [/^\x30\x26\xb2\x75/, 'WMV'], [/^FLV/, 'FLV'], [/^\.RMF/, 'RealMedia'], [/^\0\0\x01\xba/, 'MPEG / VOB']];
const EXTRA = {dts: ['dts', 'registerDtsDecoder'], truehd: ['truehd', 'registerTrueHdDecoder'], ac3: ['ac3', 'registerAc3Decoder'], eac3: ['ac3', 'registerAc3Decoder']}, got = {};
const extra = (name, f) => got[name] = got[name] || import(`./cinema/mediabunny-${name}${V}`).then(m => m[f]()).catch(e => { delete got[name]; throw e; });
const say = m => Object.assign(new Error(m), {friendly: true}), wait = ms => new Promise(r => setTimeout(r, ms));

/* at: where to start. small: this phone ran out of memory before. apple: Safari and every browser on an iPhone */
export async function rewrap(file, v, fail, {at: from = 0, small = false, apple = false} = {}){
  const AHEAD = small ? 9 : 15, MAX = small ? 16e6 : apple ? 32e6 : 60e6;                   // how far to work ahead: seconds, bytes
  const MS = window.ManagedMediaSource || window.MediaSource; if (!MS) throw say('This kind of film needs iOS 17.1 or later. An MP4 copy (H.264) will work');
  let M; try { M = await import(LIB); } catch { throw say('This film needs a small helper from the internet. Check your connection and choose it again'); }
  const input = new M.Input({formats: M.ALL_FORMATS, source: new M.BlobSource(file)}), quit = e => { try { input.dispose(); } catch {} throw e; };
  if (!await input.canRead().catch(() => false)){
    const b = new Uint8Array(await file.slice(0, 16).arrayBuffer().catch(() => quit(say('Your phone did not let the app read this film. Save it to Files on this iPhone, then choose it there')))), h = String.fromCharCode(...b), o = OLD.find(x => x[0].test(h));
    return quit(say(o ? `This is ${o[1]}, an old kind of film that phones cannot play. An MP4 copy (H.264) will work` : 'This file is not a video this app knows, or it is damaged'));
  }
  const vt = await input.getPrimaryVideoTrack(); if (!vt) return quit(say('There is no picture in this file'));
  const type = async (t, kind) => { const c = await t.getCodec(), s = c && await t.getCodecParameterString(), m = s && `${kind}/mp4; codecs="${s.replace(/^hev1/, 'hvc1')}"`; return m && MS.isTypeSupported(m) ? m : ''; };
  const vm = await type(vt, 'video'), vc = await vt.getCodec();
  if (!vm) return quit(say(`This film is ${NAMES[vc] || 'in a rare format'}, ${await vt.getDisplayWidth()} x ${await vt.getDisplayHeight()}. This phone cannot play that. An MP4 copy in H.264 will work`));
  /* the sound: as it is if the phone knows it, otherwise as AAC */
  const AAC = {codec: 'aac', bitrate: 192000, transform: {numberOfChannels: 2, sampleRate: 48000}};
  const convert = async t => { try { const c = await t.getCodec(), x = EXTRA[c]; if (!c) return false; if (x) await extra(...x); if (!await t.canDecode()) return false; await extra('aac-encoder', 'registerAacEncoder'); return true; } catch { return false; } };
  let au = null, am = '', conv = false; const main = await input.getPrimaryAudioTrack(), all = main ? [main, ...(await input.getAudioTracks()).filter(t => t !== main)] : [];
  for (const t of all){ am = await type(t, 'audio'); if (!am && await convert(t)){ am = 'audio/mp4; codecs="mp4a.40.2"'; conv = true; } if (am){ au = t; break; } }
  const note = all.length && !au ? `Your browser cannot play the sound of this film (${NAMES[await main.getCodec()] || 'rare format'}), so it runs without sound` : '';
  const zero = await vt.getFirstTimestamp(), length = (await input.getDurationFromMetadata().catch(() => null) || await input.computeDuration()) - zero;

  /* one lane for the picture, one for the sound */
  const ms = new MS(), url = URL.createObjectURL(ms); let dead = false, door = Promise.resolve();
  const open = await new Promise(ok => { ms.addEventListener('sourceopen', () => ok(true), {once: true}); setTimeout(ok, 8000, false); v.disableRemotePlayback = true; v.src = url; v.load(); }); URL.revokeObjectURL(url); if (!open) return quit(new Error('not opened'));
  ms.duration = length;
  const lanes = [[vt, vm, 'video'], [au, am, 'audio']].filter(l => l[0]).map(([track, mime, kind]) => ({track, kind, conv: conv && kind === 'audio', sb: ms.addSourceBuffer(mime), sink: new M.EncodedPacketSink(track), q: Promise.resolve(), keys: [], sizes: [], done: false, last: 1e9, gen: 0, at: 0, fed: 0}));      // last: where this lane ends, once known. fed: up to where the browser was given something
  /* everything that touches a buffer waits for its turn. Picture and sound have a queue each: a browser may finish the first piece of one only when it has the other.
     alone: the small opening pieces go one after the other, some iPhones fail when both arrive at once */
  const turn = (l, f, alone) => l.q = l.q.catch(() => {}).then(() => alone ? door = door.catch(() => {}).then(() => step(l, f)) : step(l, f));
  const busy = l => !dead && ms.readyState !== 'closed' && l.sb.updating, step = async (l, f) => { if (dead || ms.readyState === 'closed') return; f(); while (busy(l)) await Promise.race([new Promise(ok => l.sb.addEventListener('updateend', ok, {once: true})), wait(1000)]); };
  const has = (l, t) => { const b = l.sb.buffered; for (let i = 0; i < b.length; i++) if (t >= b.start(i) - (b.start(i) < .5 ? .5 : .01) && t < b.end(i) - .05) return b.end(i) - t; return 0; };      // the very first picture may come a little late
  const tidy = l => { const now = v.currentTime, k = l.keys.filter(x => x < now - 4).pop(); if (k === undefined || !l.sb.buffered.length || l.sb.buffered.start(0) > k - 6) return; l.keys = l.keys.filter(x => x >= k); return turn(l, () => l.sb.remove(0, k)); };      // only whole groups of pictures, or the running one breaks
  async function append(l, data, my){
    for (;;){
      let full = false; await turn(l, () => { if (my !== l.gen) return; try { l.sb.appendBuffer(data); } catch (e){ if (e.name !== 'QuotaExceededError') throw e; full = true; } }, data.byteLength < 4000);
      if (!full || my !== l.gen || dead) return; const now = v.currentTime, k = l.keys.filter(x => x <= now).pop(); if (k > 0) await turn(l, () => l.sb.remove(0, k)); await wait(400);
    }
  }
  async function run(l, t, my){
    l.done = false; l.keys = []; l.sizes = []; l.at = l.fed = 0; let open = 0, top = -1, cut = 0;      // open: bytes that are not with the browser yet
    await turn(l, () => { if (ms.readyState === 'open') l.sb.abort(); l.sb.remove(0, Infinity); });
    const first = await l.sink.getKeyPacket(t + zero - (l.kind === 'audio' ? .3 : 0)) || await l.sink.getFirstKeyPacket(); if (my !== l.gen || !first) return;
    const base = first.timestamp; await turn(l, () => { if (my === l.gen) l.sb.timestampOffset = base - zero; });
    const src = l.conv ? new M.AudioSampleSource(AAC) : l.kind === 'video' ? new M.EncodedVideoPacketSource(await l.track.getCodec()) : new M.EncodedAudioPacketSource(await l.track.getCodec());
    const out = new M.Output({format: new M.Mp4OutputFormat({fastStart: 'fragmented', minimumFragmentDuration: .5}), target: new M.StreamTarget(new WritableStream({write: c => { if (c.data.byteLength > 4000 || l.kind === 'audio'){ l.fed = Math.max(l.fed, l.at); open = 0; } return append(l, c.data, my); }}))});
    if (l.kind === 'video') out.addVideoTrack(src, {rotation: await l.track.getRotation()}); else out.addAudioTrack(src);
    await out.start(); let end = 0;
    /* note what was read, and rest once it is far enough ahead. Counts what was given to the browser, not what it made of it: a phone that leaves a track unused must not make this read the whole film */
    const pace = async (at, len, bytes, key) => {
      end = Math.max(end, at + len); if (key) l.keys.push(at); l.sizes.push([at, bytes]);
      for (;;){
        const now = v.currentTime; while (l.sizes.length && l.sizes[0][0] < now) l.sizes.shift(); if (l.sizes.length > 40 && !(l.sizes.length % 40)) tidy(l);
        if (my !== l.gen || at < now + 3 || l.fed < now + 3 && open > 0 || at < now + AHEAD && l.sizes.reduce((a, x) => a + x[1], 0) < MAX) return; tidy(l); await wait(250);
      }
    };
    if (l.conv){
      for await (const s of new M.AudioSampleSink(l.track).samples(base)){
        if (my !== l.gen){ s.close(); break; } const at = s.timestamp - zero, len = s.duration; if (s.timestamp < base - .001){ s.close(); continue; }
        l.at = at; open += len * 24000; s.setTimestamp(s.timestamp - base); await src.add(s); s.close(); await pace(at, len, len * 24000, true);
      }
    } else {
      let meta = {decoderConfig: await l.track.getDecoderConfig()};
      for await (const p of l.sink.packets(first)){
        if (my !== l.gen) break; if (p.timestamp < base) continue;                       // pictures that belong to the part before the jump
        const at = p.timestamp - zero, size = p.data.byteLength, more = {timestamp: p.timestamp - base}; let key = p.type === 'key';
        if (key) cut = at; else if (at > top && (open > 9e7 || at - cut > 40)){ key = at > v.currentTime; cut = at; more.type = 'key'; }      // some films have minutes without a full picture: hand them over in parts all the same
        top = Math.max(top, at); l.at = at; await src.add(p.clone(more), meta); meta = undefined; open += size; await pace(at, p.duration, size, key);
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
  if (from > 0 && from < length - 1) v.currentTime = from; else from = 0;
  go(from, lanes); v.play().catch(() => {});
  return {note, stop(){ dead = true; for (const l of lanes) l.gen++; clearInterval(watch); v.removeEventListener('seeking', jump); try { input.dispose(); } catch {} }};
}
