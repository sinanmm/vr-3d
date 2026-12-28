# SK Vision

Phone mixed reality in the browser: camera passthrough, MediaPipe hand tracking, floating YouTube screen.

## VR headset (Cardboard) view

Tap **Start in VR headset** on the first screen, or the **VR** button later. Turn the phone sideways and slide it in. You see your room at life size with the **Home view** (app icons) floating in it. Nothing opens until you pick it.

- **Look and pinch:** look at an app or button, then pinch thumb and index finger anywhere in view of the back camera.
- **Move a window:** look at the bar under it, pinch, move your hand. Next to the bar: close, smaller, bigger, Home.
- **No hands in view:** look at a button a little longer and it presses itself. Pointing with just your index finger works too.
- **Finger on the screen:** touch any button, in either eye. Touch the video to pause or play.
- **The headset's own button** (a touch somewhere else) presses what you look at. On the video it is pause / play, otherwise it opens Home. An open palm held still opens Home too.
- **✕** and **Lens spacing − / +** appear after a tap. Change the spacing until both pictures melt into one. It is remembered.
- **Settings** on the Home view: Room closer / wider, Change camera, Bring all here, My room / Space.

VR uses the ultra wide back camera when the phone offers it to websites, because the normal one sees much less than your eyes do in the headset. If the room looks too big or too small, use Settings → Change camera, or Room closer / wider.

On iPhone, switch off rotation lock. For a view without Safari's bars, use Share → Add to Home Screen and open it from there.

The picture for each eye is bent into the curved Cardboard shape, so it looks straight through the lenses. That covers the room, 3D objects, drawings and hands. An embedded YouTube player or web page can only be placed and stretched to fit, not bent, so its edges may curve slightly.

The right eye has its own YouTube player, always muted, that follows the left one. Web pages are not allowed to copy YouTube's picture, so there is no other way to show it to both eyes. iPhones want a finger tap before a player may start, so both load on the first screen and the tap on Start unlocks both. If one still refuses, that eye stays dark and SK Vision asks for one tap.

## If the page closes itself ("A problem repeatedly occurred")

That is an iPhone running out of memory. To prevent it:

- VR shows one main screen at a time. Your other screens come back when you leave VR.
- A closed screen is unloaded, so closing Stocks, Browser or Spotify really frees memory.
- After a crash the next start keeps the extra screens closed. After two in a row it also leaves hand tracking off (turn it on again in Menu).

## YouTube

- Phones only allow sound after a real touch. If you see "Tap the screen once for sound", tap anywhere.
- **Next / Prev** go through the links you played, then a few free films.
- Links and buttons inside a web page (YouTube's own controls, Browser, Stocks) cannot be pressed in VR. Use the buttons under the screen.
- Some videos are blocked outside YouTube by their owner. SK Vision tells you when that happens.
- Open the app from an `https` address. From a saved file YouTube refuses to play (error 153).
