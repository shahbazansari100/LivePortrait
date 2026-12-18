# Living ASCII Portrait 2.0

A portrait made of live text whose eyes follow your cursor, blink, wander when idle, and whose head
turns and chest breathes - all smoothly animated on the GPU (WebGL2).

## Run it
| Platform | How |
|---|---|
| **Any (easiest)** | Double-click `index.html` (or `START-WEBSITE.bat` on Windows). No server, Python or Node needed - the images are embedded in `js/portrait-data.js`. |
| Windows, local server | `server/START-SERVER-WINDOWS.bat` (built-in PowerShell, no installs) |
| macOS / Linux | `bash server/start.sh` (uses Python 3 or Node if found) |
| Python | `python3 server/server.py [port]` |
| Node.js | `node server/server.js [port]` or `npm start` |

Use a current Chrome, Edge, Firefox or Safari (WebGL2 required; a simple 2D fallback is included).

## Controls
- **Move mouse / finger** - she looks at it; head follows slightly
- **Scroll / pinch** - zoom (glyph size stays fixed, so zooming reveals more detail)
- **Double-click or `E`** - eye close-up
- **`C`** - colour mode (Colour / Mono / Matrix / Amber)  **`[` `]`** - bigger / finer glyphs
- **`R`** reset  **`F`** fullscreen  **`+` `-`** zoom
- Stop moving for ~3 s: she looks around and blinks on her own

## What's inside (languages)
- **HTML** `index.html` - page
- **CSS** `css/style.css` - layout and UI
- **JavaScript** `js/main.js` - springs, gaze/blink/breathing logic, camera, input, glyph atlas
- **GLSL** `js/shader.js` - ASCII renderer, procedural iris, eyelids, head/chest warp, tone mapping
- **PowerShell / Batch** `server/Start-Server.ps1`, `START-WEBSITE.bat`, `server/START-SERVER-WINDOWS.bat`
- **Python** `server/server.py`, **Node.js** `server/server.js`, **Bash** `server/start.sh`
- **JSON** `package.json`

## Tuning (top of `js/main.js` and `js/shader.js`)
- `DENSITIES` glyph cell sizes - `GLYPH_LEVELS` number of tone glyphs - `VIS_H` default framing
- Eye geometry constants `E0 / EAB / EANG / IRIS0` in the shader (measured on the supplied photo).
  Add `?debug` to the URL to draw the eye outlines. `?noIntro` skips the intro, `?mode=0-3` picks a colour mode.
- To use another photo: replace `assets/portrait.webp` + `assets/portrait-mask.png`, rebuild
  `js/portrait-data.js` (base64 data URIs), and re-measure the eye constants.
