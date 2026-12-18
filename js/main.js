/* Living ASCII Portrait – WebGL2 engine
 * - GPU ASCII renderer (glyph atlas + shader), fixed-size glyph cells so zooming reveals detail
 * - Smooth spring-driven gaze, blinking, breathing, head follow, idle wandering
 * - Controls: move / scroll / pinch / double-click (eye close-up) / C colour / [ ] density / F fullscreen
 */
(() => {
  'use strict';

  const SRC_W = 1363, SRC_H = 2048;
  const HOME = { x: 650, y: 545 };         // head-and-shoulders framing
  const EYE = { x: 611, y: 533 };          // visible eye (source px)
  const VIS_H = 740, VIS_W = 900;         // source px visible at zoom 1
  const ZMIN = 0.55, ZMAX = 7;
  const CHARSET = " .'`,:;-_~^\"!|/\\()<>+=?[]{}1*#%&$@";
  const DENSITIES = [[4, 7], [5, 9], [6, 11], [8, 14]];
  const MODES = ['Colour', 'Mono', 'Matrix', 'Amber'];

  const params = new URLSearchParams(location.search);
  const reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  const stage = document.getElementById('stage');
  const canvas = document.getElementById('portrait');
  const loading = document.getElementById('loading');
  const ui = document.getElementById('ui');

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const rand = (a, b) => a + Math.random() * (b - a);

  /* ---------- critically-damped spring (no overshoot, always smooth) ---------- */
  class Damped {
    constructor(v = 0) { this.v = v; this.t = v; this.vel = 0; }
    update(dt, smooth) {
      const o = 2 / Math.max(0.0001, smooth), x = o * dt;
      const e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
      const ch = this.v - this.t, tmp = (this.vel + o * ch) * dt;
      this.vel = (this.vel - o * tmp) * e;
      this.v = this.t + (ch + tmp) * e;
      return this.v;
    }
  }

  /* ---------- state ---------- */
  let viewW = 1, viewH = 1, dpr = 1, baseScale = 1;
  let densityIdx = +(localStorage.getItem('lap.density') ?? 0);
  let mode = +(localStorage.getItem('lap.mode') ?? 0);
  if (!(densityIdx >= 0 && densityIdx < DENSITIES.length)) densityIdx = 0;
  if (!(mode >= 0 && mode < MODES.length)) mode = 0;
  if (params.has('mode') && MODES[+params.get('mode')]) mode = +params.get('mode');
  if (params.has('density') && DENSITIES[+params.get('density')]) densityIdx = +params.get('density');

  const zoom = new Damped(params.has('intro') ? 0.7 : 0.78); zoom.t = 1;
  const camX = new Damped(HOME.x), camY = new Damped(HOME.y);
  const gx = new Damped(0), gy = new Damped(0);
  const head = new Damped(0), headY = new Damped(0);
  let userZoom = 1, eyeMode = false;
  let pointer = null, lastMove = -1e9, pointerAct = 0;
  const touches = new Map(); let pinchStart = null;
  let blink = 0, blinkT = -1, nextBlink = 1.6, doubleBlink = false;
  let wanderT = 0, wanderGX = 0, wanderGY = 0;
  let introT = params.has('noIntro') ? 3 : 0;
  let time = 0, last = 0, running = false;
  let forced = null;   // test hook: { gx, gy, blink, zoom, eye }

  /* ---------- WebGL ---------- */
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
  if (!gl) { fallback2D(); return; }

  function compile(type, src) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  const prog = gl.createProgram();
  try {
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, ASCII_SHADERS.vertex));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, ASCII_SHADERS.fragment));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  } catch (e) { console.error(e); loading.textContent = 'Shader error: ' + e.message; return; }
  gl.useProgram(prog);

  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const U = {};
  ['uPhoto', 'uMask', 'uAtlas', 'uRes', 'uCell', 'uCam', 'uScale', 'uTime', 'uIntro', 'uHead', 'uBreath',
    'uBlink', 'uGaze', 'uPointer', 'uPointerAct', 'uNGlyph', 'uMode', 'uDebug']
    .forEach(n => U[n] = gl.getUniformLocation(prog, n));

  function makeTexture(unit, source, mip) {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    if (mip) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  /* ---------- glyph atlas: picks glyphs by measured ink so tones step evenly ---------- */
  let atlasTex = null, nGlyph = 0, cellPx = [5, 9];
  const GLYPH_LEVELS = 12;
  function buildAtlas() {
    const [cw, ch] = cellPx;
    const chars = [...new Set(CHARSET.split(''))];
    const c = document.createElement('canvas');
    c.width = cw * chars.length; c.height = ch;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `700 ${Math.round(ch * 0.92)}px "Cascadia Mono","SF Mono",Menlo,Consolas,"DejaVu Sans Mono","Courier New",monospace`;
    chars.forEach((chr, i) => g.fillText(chr, i * cw + cw / 2, ch / 2 + ch * 0.04));
    const data = g.getImageData(0, 0, c.width, c.height).data;
    const ink = chars.map((chr, i) => {
      let s = 0;
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) s += data[((y * c.width) + i * cw + x) * 4];
      return { chr, i, s };
    }).sort((a, b) => a.s - b.s);
    const lo = ink[0].s, hi = ink[ink.length - 1].s;
    const pick = [], used = new Set();
    for (let k = 0; k < GLYPH_LEVELS; k++) {
      const want = lo + (hi - lo) * Math.pow(k / (GLYPH_LEVELS - 1), 0.92);
      let best = null, bd = Infinity;
      for (const e of ink) { const d = Math.abs(e.s - want); if (d < bd && !used.has(e.i)) { bd = d; best = e; } }
      used.add(best.i); pick.push(best);
    }
    pick.sort((a, b) => a.s - b.s);
    const out = document.createElement('canvas');
    out.width = cw * pick.length; out.height = ch;
    const og = out.getContext('2d');
    pick.forEach((e, k) => og.drawImage(c, e.i * cw, 0, cw, ch, k * cw, 0, cw, ch));
    nGlyph = pick.length;
    if (atlasTex) gl.deleteTexture(atlasTex);
    atlasTex = makeTexture(2, out, false);
    gl.uniform1i(U.uAtlas, 2);
    gl.uniform1i(U.uNGlyph, nGlyph);
  }

  /* ---------- sizing ---------- */
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    viewW = stage.clientWidth; viewH = stage.clientHeight;
    canvas.width = Math.round(viewW * dpr); canvas.height = Math.round(viewH * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
    baseScale = Math.min(viewH / VIS_H, viewW / VIS_W);
    const [cw, ch] = DENSITIES[densityIdx];
    cellPx = [Math.max(3, Math.round(cw * dpr)), Math.max(5, Math.round(ch * dpr))];
    buildAtlas();
  }

  /* ---------- helpers ---------- */
  const scale = () => baseScale * zoom.v;
  const srcToScreen = (x, y) => ({ x: (x - camX.v) * scale() + viewW / 2, y: (y - camY.v) * scale() + viewH / 2 });

  function targetCamera() {
    const z = zoom.t;
    if (eyeMode) {
      const ox = pointer ? (pointer.x / viewW - 0.5) * 70 : 0, oy = pointer ? (pointer.y / viewH - 0.5) * 40 : 0;
      return { x: EYE.x + ox, y: EYE.y + oy };
    }
    if (!pointer) return { x: HOME.x, y: HOME.y };
    const s0 = baseScale, k = 1 - 1 / z;     // keep the source point under the cursor fixed while zooming
    return { x: HOME.x + (pointer.x - viewW / 2) / s0 * k, y: HOME.y + (pointer.y - viewH / 2) / s0 * k };
  }

  function clampCam(c) {
    const s = baseScale * zoom.t, hw = viewW / s / 2, hh = viewH / s / 2;
    const fit = (v, half, max) => (half * 2 >= max ? max / 2 : clamp(v, half - 60, max - half + 60));
    return { x: fit(c.x, hw, SRC_W), y: fit(c.y, hh, SRC_H) };
  }

  function setZoom(z, keepEye) {
    userZoom = clamp(z, ZMIN, ZMAX);
    zoom.t = userZoom;
    if (!keepEye) eyeMode = false;
    syncUI();
  }
  function toggleEyes(force) {
    eyeMode = force ?? !eyeMode;
    zoom.t = eyeMode ? Math.min(ZMAX, Math.max(3.6, 4.2 * Math.min(viewH / 800, 1.2))) : 1;
    userZoom = zoom.t;
    syncUI();
  }
  function cycleMode(d = 1) {
    mode = (mode + d + MODES.length) % MODES.length;
    localStorage.setItem('lap.mode', mode); syncUI();
  }
  function cycleDensity(d) {
    densityIdx = clamp(densityIdx + d, 0, DENSITIES.length - 1);
    localStorage.setItem('lap.density', densityIdx); resize(); syncUI();
  }
  function toggleFullscreen() {
    if (!document.fullscreenElement) stage.requestFullscreen?.(); else document.exitFullscreen?.();
  }

  /* ---------- gaze / blink brain ---------- */
  function updateGaze(dt) {
    let tx = 0, ty = 0;
    const idle = time - lastMove > 3.2 || !pointer;
    if (forced && forced.gx !== undefined) { tx = forced.gx; ty = forced.gy; }
    else if (!idle) {
      const eye = srcToScreen(EYE.x, EYE.y);
      const ref = 0.26 * Math.min(viewW, viewH);
      tx = Math.tanh(((pointer.x - eye.x) / ref) * 1.3);
      ty = Math.tanh(((pointer.y - eye.y) / ref) * 1.3) * 0.95;
    } else if (!reduceMotion) {
      wanderT -= dt;
      if (wanderT <= 0) {            // little saccades while nobody is interacting
        wanderT = rand(1.1, 3.0);
        wanderGX = rand(-0.9, 0.9); wanderGY = rand(-0.7, 0.7);
        if (Math.random() < 0.3) triggerBlink();
      }
      tx = wanderGX; ty = wanderGY;
    }
    // tiny micro-saccades keep the eye from looking frozen
    if (!reduceMotion) { tx += Math.sin(time * 2.7) * 0.012; ty += Math.cos(time * 3.1) * 0.012; }
    gx.t = tx; gy.t = ty;
    gx.update(dt, 0.075); gy.update(dt, 0.09);
    head.t = tx * 0.020; headY.t = ty * 0.01;     // ±1.1° turn
    head.update(dt, 0.55); headY.update(dt, 0.6);
  }

  function triggerBlink() { if (blinkT < 0) { blinkT = 0; } }
  function updateBlink(dt) {
    if (forced && forced.blink !== undefined) { blink = forced.blink; return; }
    nextBlink -= dt;
    if (blinkT < 0 && nextBlink <= 0) {
      blinkT = 0; doubleBlink = Math.random() < 0.16;
      nextBlink = rand(2.3, 5.8);
    }
    if (blinkT >= 0) {
      blinkT += dt;
      const D = 0.17, t = blinkT / D;                   // fast close, slower open
      blink = t < 0.4 ? Math.sin((t / 0.4) * Math.PI / 2) : Math.cos(((t - 0.4) / 0.6) * Math.PI / 2);
      if (t >= 1) { blink = 0; blinkT = -1; if (doubleBlink) { doubleBlink = false; nextBlink = 0.12; } }
    }
  }

  /* ---------- frame ---------- */
  function frame(now) {
    const t = now / 1000;
    const dt = Math.min(0.05, last ? t - last : 0.016);
    last = t; time += dt;
    if (introT < 3) introT += dt;

    if (forced && forced.zoom !== undefined) { zoom.t = forced.zoom; }
    if (forced && forced.eye !== undefined) eyeMode = forced.eye;

    updateGaze(dt); updateBlink(dt);
    pointerAct += ((pointer && time - lastMove < 3 ? 1 : 0) - pointerAct) * Math.min(1, dt * 5);

    zoom.update(dt, 0.45);
    const c = clampCam(targetCamera());
    camX.t = c.x; camY.t = c.y + (reduceMotion ? 0 : Math.sin(time * 0.5) * 3 / zoom.v);
    camX.update(dt, 0.6); camY.update(dt, 0.6);

    const breath = reduceMotion ? 0 : Math.sin(time * 1.25) * 0.5 + Math.sin(time * 0.37) * 0.15;

    gl.uniform2f(U.uRes, canvas.width, canvas.height);
    gl.uniform2f(U.uCell, cellPx[0], cellPx[1]);
    gl.uniform2f(U.uCam, camX.v, camY.v);
    gl.uniform1f(U.uScale, scale() * dpr);
    gl.uniform1f(U.uTime, time);
    gl.uniform1f(U.uIntro, clamp(introT / 2.6, 0, 1));
    gl.uniform1f(U.uHead, head.v);
    gl.uniform1f(U.uBreath, breath);
    gl.uniform1f(U.uBlink, blink);
    gl.uniform2f(U.uGaze, gx.v, gy.v);
    gl.uniform2f(U.uPointer, (pointer ? pointer.x : -9999) * dpr, (pointer ? pointer.y : -9999) * dpr);
    gl.uniform1f(U.uPointerAct, pointerAct);
    gl.uniform1i(U.uMode, mode);
    gl.uniform1i(U.uDebug, params.has('debug') ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    if (time - lastMove > 3 && time - lastUI > 3) document.body.classList.add('idle');
    if (running) requestAnimationFrame(frame);
  }

  /* ---------- input ---------- */
  let lastUI = 0;
  function onMove(e) {
    const r = stage.getBoundingClientRect();
    pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
    lastMove = time; wakeUI();
  }
  stage.addEventListener('pointermove', e => {
    if (touches.has(e.pointerId)) {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size === 2) {
        const [a, b] = [...touches.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
        if (!pinchStart) pinchStart = { d, z: zoom.t };
        else setZoom(pinchStart.z * d / pinchStart.d, true);
        return;
      }
    }
    onMove(e);
  });
  stage.addEventListener('pointerdown', e => {
    if (e.target.closest('#ui')) return;
    if (e.pointerType === 'touch') { touches.set(e.pointerId, { x: e.clientX, y: e.clientY }); }
    onMove(e);
  });
  const endPtr = e => {
    touches.delete(e.pointerId); if (touches.size < 2) pinchStart = null;
    if (e.pointerType === 'touch' && touches.size === 0) { /* keep last gaze, then idle */ }
  };
  stage.addEventListener('pointerup', endPtr);
  stage.addEventListener('pointercancel', endPtr);
  stage.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') { pointer = null; if (!eyeMode) zoom.t = userZoom; } });
  stage.addEventListener('wheel', e => {
    e.preventDefault(); onMove(e);
    setZoom(zoom.t * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0014)), eyeMode);
  }, { passive: false });
  stage.addEventListener('dblclick', e => { if (!e.target.closest('#ui')) toggleEyes(); });
  window.addEventListener('keydown', e => {
    const k = e.key.toLowerCase();
    if (k === 'c') cycleMode(e.shiftKey ? -1 : 1);
    else if (k === 'f') toggleFullscreen();
    else if (k === 'e') toggleEyes();
    else if (k === 'r') { eyeMode = false; setZoom(1); }
    else if (k === '[') cycleDensity(+1);   // bigger glyphs
    else if (k === ']') cycleDensity(-1);   // finer glyphs
    else if (k === '+' || k === '=') setZoom(zoom.t * 1.25, eyeMode);
    else if (k === '-' || k === '_') setZoom(zoom.t / 1.25, eyeMode);
    wakeUI();
  });
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', () => { last = 0; });

  /* ---------- UI ---------- */
  function wakeUI() { lastUI = time; document.body.classList.remove('idle'); }
  function syncUI() {
    const q = id => document.getElementById(id);
    if (q('btn-colour')) q('btn-colour').textContent = MODES[mode];
    if (q('btn-eyes')) q('btn-eyes').classList.toggle('on', eyeMode);
  }
  ui.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    ({ colour: () => cycleMode(1), eyes: () => toggleEyes(), finer: () => cycleDensity(-1),
       coarser: () => cycleDensity(1), full: toggleFullscreen, reset: () => { eyeMode = false; setZoom(1); } })[b.dataset.act]?.();
    wakeUI();
  });

  /* ---------- load ---------- */
  function loadImage(src) {
    return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Could not load ' + src)); i.src = src; });
  }
  const data = window.PORTRAIT_DATA;
  Promise.all([loadImage(data ? data.photo : 'assets/portrait.webp'), loadImage(data ? data.mask : 'assets/portrait-mask.png')])
    .then(([photo, mask]) => {
      makeTexture(0, photo, true); gl.uniform1i(U.uPhoto, 0);
      makeTexture(1, mask, true);  gl.uniform1i(U.uMask, 1);
      resize(); syncUI();
      loading.classList.add('hidden');
      running = true;
      window.__lap = { // test / debug hook
        force: o => { forced = o; }, setTime: () => {}, state: () => ({ gx: gx.v, gy: gy.v, blink, zoom: zoom.v })
      };
      requestAnimationFrame(frame);
    })
    .catch(err => { console.error(err); loading.textContent = err.message; });

  /* ---------- plain 2D fallback (no WebGL2) ---------- */
  function fallback2D() {
    const ctx = canvas.getContext('2d');
    Promise.all([loadImage(window.PORTRAIT_DATA ? PORTRAIT_DATA.photo : 'assets/portrait.webp'),
                 loadImage(window.PORTRAIT_DATA ? PORTRAIT_DATA.mask : 'assets/portrait-mask.png')]).then(([photo, mask]) => {
      const draw = () => {
        const w = canvas.width = stage.clientWidth, h = canvas.height = stage.clientHeight;
        const cw = 6, ch = 10, cols = Math.ceil(w / cw), rows = Math.ceil(h / ch);
        const s = Math.min(w / SRC_W, h / SRC_H) * 0.95, iw = SRC_W * s, ih = SRC_H * s, ox = (w - iw) / 2, oy = (h - ih) / 2;
        const tmp = document.createElement('canvas'); tmp.width = cols; tmp.height = rows;
        const t = tmp.getContext('2d', { willReadFrequently: true });
        const tm = document.createElement('canvas'); tm.width = cols; tm.height = rows;
        const m = tm.getContext('2d', { willReadFrequently: true });
        t.fillStyle = m.fillStyle = '#000'; t.fillRect(0, 0, cols, rows); m.fillRect(0, 0, cols, rows);
        t.drawImage(photo, ox / cw, oy / ch, iw / cw, ih / ch); m.drawImage(mask, ox / cw, oy / ch, iw / cw, ih / ch);
        const P = t.getImageData(0, 0, cols, rows).data, M = m.getImageData(0, 0, cols, rows).data;
        ctx.fillStyle = '#050505'; ctx.fillRect(0, 0, w, h);
        ctx.font = 'bold 9px monospace'; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
        const ramp = ' .:-=+*#%@';
        for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
          const i = (y * cols + x) * 4; if (M[i] < 128) continue;
          const l = (0.2126 * P[i] + 0.7152 * P[i + 1] + 0.0722 * P[i + 2]) / 255;
          ctx.fillStyle = `rgb(${P[i]},${P[i + 1]},${P[i + 2]})`;
          ctx.fillText(ramp[Math.max(1, Math.round(Math.pow(l, 0.8) * 9))], x * cw + cw / 2, y * ch + ch / 2);
        }
      };
      loading.classList.add('hidden'); draw(); window.addEventListener('resize', draw);
    });
  }
})();
