# SK Vision

Phone mixed reality in the browser: camera passthrough, MediaPipe hand tracking, floating screens for YouTube and other video links.

## VR headset (Cardboard) view

Tap **Start in VR headset** on the first screen, or the **VR** button later. Turn the phone sideways and slide it in. You see your room at life size with the **Home view** (app icons) floating in it. Nothing opens until you pick it.

- **Look and pinch:** look at an app or button, then pinch thumb and index finger anywhere in view of the back camera.
- **Move a window:** look at the bar under it, pinch, move your hand. Next to the bar: close, smaller, bigger, Home.
- **No hands in view:** look at a button a little longer and it presses itself. Pointing with just your index finger works too.
- **Finger on the screen:** touch any button, in either eye. Touch the video to pause or play.
- **The headset's own button** (a touch somewhere else) presses what you look at. On the video it is pause / play, otherwise it opens Home. An open palm held still opens Home too.
- **✕** and **Lens spacing − / +** appear after a tap. Change the spacing until both pictures melt into one. It is remembered.
- **Settings** on the Home view: Room closer / wider, Change camera, Bring all here, My room / Space.

VR uses the ultra wide back camera (0.5x), because the normal one (1x) sees much less than your eyes do in the headset. SK Vision tries the back cameras until one really is wide: some phones offer it as its own camera, others as zoom 0.5 of a combined one. **Settings shows which camera is on**, for example "Back Ultra Wide Camera (0.5x wide)". Settings → Change camera picks another one, Room closer / wider changes the size.

On iPhone, switch off rotation lock. For a view without Safari's bars, use Share → Add to Home Screen and open it from there.

The picture for each eye is bent into the curved Cardboard shape, so it looks straight through the lenses. That covers the room, 3D objects, drawings and hands. An embedded YouTube player or web page can only be placed and stretched to fit, not bent, so its edges may curve slightly.

The right eye has its own player, always muted, that follows the left one. Web pages are not allowed to copy another site's picture, so there is no other way to show it to both eyes. iPhones want a finger tap before a player may start, so both load on the first screen and the tap on Start unlocks both. If one still refuses, that eye stays dark and SK Vision asks for one tap.

The two eyes should never show two different pictures. When one player has to load, the other waits, and the right eye is dark until both are at the same spot again. The players are kept small and scaled up, so the sites send a lighter picture that loads faster.

**Black strip on the left of the video?** iPhones with a notch make YouTube move its picture sideways. SK Vision corrects that by itself. If you still see a strip, press Settings → Fix black strip until it is gone. It is remembered.

## If the page closes itself ("A problem repeatedly occurred")

That is an iPhone running out of memory. To prevent it:

- VR shows one main screen at a time. Your other screens come back when you leave VR.
- A closed screen is unloaded, so closing Stocks, Browser or Spotify really frees memory.
- After a crash the next start keeps the extra screens closed. After two in a row it also leaves hand tracking off (turn it on again in Menu).

## Watch in Virtual Theatre

A real-size cinema (17 m screen, 11 rows, 231 seats, you sit in row 8) whose light comes from the film. Orange scenes warm up seats and walls, blue ones cool them down, red on the left of the screen lights the left side, dark scenes leave only the small wall and step lights.

- **Start screen → Watch in Virtual Theatre**, pick a video from your gallery, then tap Start or Start in VR headset. This way needs no camera. Inside the app: Home view → **Cinema**, or Menu → **Watch in Virtual Theatre**.
- **Your video stays on your phone.** It is played from the gallery file, nothing is uploaded.
- **Controls:** tap or pinch once for the buttons (play, ±10 s, a bar to jump, volume, Choose video, Centre, Leave). In the headset looking down shows them too. They disappear while you watch. "Centre" turns the hall to where you look.
- **Sound** comes from two speakers behind the screen, stays there when you turn your head, and has a little echo of the hall.
- **4K works**, also HDR and upright 4K. The phone decodes the full 4K film; for the cinema screen each picture is made smaller on the graphics chip (1920 dots in the headset, 2560 in the normal view), which is more than a phone can show there.
- **Whole films of any size.** An iPhone keeps a film it plays from a file in memory, and iOS stops the page ("A problem repeatedly occurred") when that is some GB. So on iPhones everything above 200 MB is fed to the player in small parts by `cinema-remux.js`: about 15 seconds ahead (32 MB at most), and old parts are thrown away. From 1 GB on, the YouTube players, the camera and hand tracking rest until you leave the cinema.
- **Formats:** MP4, MOV, MKV, WebM, TS with H.264 or HEVC, and AV1 / VP9 where the phone has a decoder. MKV and TS are put into a form the browser accepts while the film runs; the picture is not encoded again. Sound the phone does not know (DTS, Dolby TrueHD, Dolby Digital on Android ...) is turned into AAC stereo on the phone. iPhones need iOS 17.1 for this. Old formats (AVI, WMV, FLV) do not work; the app says which format a film has.
- **If the phone stops the page anyway**, the start screen says so. Choose the film again: it carries on where it was, in a lighter way.
- **iPhone tip for long videos:** Photos may prepare a video for a while before it hands it over. Saving it to Files first and choosing it from there may avoid that.
- The helpers in `cinema/mediabunny*` are unchanged files of [mediabunny](https://github.com/Vanilagy/mediabunny) 1.66.8 (MPL-2.0; the sound converters contain parts of FFmpeg) and are loaded only when a film needs them.
- **Any shape:** wide and upright films keep their proportions, with black around them.
- **What can light the hall:** gallery videos, direct links to video files whose site allows it, and the PS5 cast. YouTube, Vimeo and the others sit exactly on the cinema screen, but their picture is locked for other pages, so the hall then gets plain soft light.
- **Slow phone?** The cinema measures itself and lowers the resolution and the far seats step by step until it runs smoothly.

How it works: `cinema.js` draws the hall, `cinema/hall.bin` (4 MB, loaded only when you open the cinema) holds the geometry, the materials and the simulated light. The light is path traced once per zone of the screen (4 x 2) and per lamp group, with shadows and three coloured bounces. On the phone each video frame is shrunk to 32 x 18 dots, and those colours are multiplied with the stored light. To change the hall, edit `tools/cinema/hall.py` and run `python tools/cinema/bake.py` (about 1.5 minutes on 4 cores).

## Videos from any link

Copy the link of a video (Share → Copy link), then open **Paste link** on the Home view, or Menu → **Paste a video link**. You can also put a link into the box on the first screen before you tap Start, which is easiest for the headset.

| | What works |
| --- | --- |
| YouTube, Vimeo, TikTok, Twitch, Facebook, Streamable | Both eyes, and all buttons under the screen |
| Video files (`.mp4` `.mov` `.webm` `.m3u8`), Dropbox links to such files | Both eyes, always the same picture |
| Instagram, X, Dailymotion, Google Drive, Loom, Twitch clips, other pages | Left eye only in VR. Their players take no orders from other pages, so press play inside the video with your finger. Some pages refuse to be shown at all |
| Netflix, Prime Video, Hotstar, Disney+ and other copy-protected services | Not possible in any web page but their own |

Private videos do not play. Shortened share links (`vm.tiktok.com`, `fb.watch`, …) are looked up by `api/link.js`, a small Vercel function that only follows links of these video sites and returns the full address. Without it (another host, or a site that wants a login first), open the link in Safari and copy the address from there.

## YouTube

- Phones only allow sound after a real touch. If you see "Tap the screen once for sound", tap anywhere.
- **Next / Prev** go through the links you played, then a few free films.
- Links and buttons inside a web page (YouTube's own controls, Browser, Stocks) cannot be pressed in VR. Use the buttons under the screen.
- Some videos are blocked outside YouTube by their owner. SK Vision tells you when that happens.
- Open the app from an `https` address. From a saved file YouTube refuses to play (error 153).
