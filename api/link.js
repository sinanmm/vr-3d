// Share links from apps (vm.tiktok.com, fb.watch, ...) only tell where the video is once they are opened, and a web page may not
// look at another site's redirects. This small Vercel function does that. It only follows links of the video sites below and only
// returns the address, never any content.
const SITES = ['tiktok.com', 'facebook.com', 'fb.watch', 'instagram.com', 't.co', 'x.com', 'twitter.com', 'youtube.com', 'youtu.be', 'vimeo.com', 'twitch.tv', 'dailymotion.com', 'dai.ly'];
const good = u => u.protocol === 'https:' && !u.port && !u.username && SITES.some(s => u.hostname === s || u.hostname.endsWith('.' + s));

module.exports = async (req, res) => {
  let u;
  try { u = new URL(String(req.query.u || '')); } catch { return res.status(400).json({error: 'not a link'}); }
  if (!good(u)) return res.status(400).json({error: 'not a video site we know'});
  try {
    for (let i = 0; i < 6; i++){
      const r = await fetch(u, {redirect: 'manual', signal: AbortSignal.timeout(4000), headers: {'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'}});
      const to = r.headers.get('location'); if (r.body) r.body.cancel().catch(() => {});
      if (!to || r.status < 300 || r.status > 399) break;
      let n = new URL(to, u); n.protocol = 'https:';
      const next = /\/login/.test(n.pathname) && n.searchParams.get('next');      // "please log in, then go to ...": the address is in there
      if (next) n = new URL(next, n);
      if (!good(n)) break;
      u = n; if (next) break;
    }
  } catch { return res.status(502).json({error: 'that site did not answer'}); }
  res.setHeader('cache-control', 'public, s-maxage=86400');
  res.status(200).json({url: u.href});
};
