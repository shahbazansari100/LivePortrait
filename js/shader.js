/* GLSL shaders for the Living ASCII Portrait (WebGL2).
 * Kept in a plain script (not fetched) so the site also works from file://. */
window.ASCII_SHADERS = {
  vertex: `#version 300 es
in vec2 aPos;
void main(){ gl_Position = vec4(aPos, 0.0, 1.0); }`,

  fragment: `#version 300 es
precision highp float;
precision highp int;
out vec4 outColor;

uniform sampler2D uPhoto;
uniform sampler2D uMask;
uniform sampler2D uAtlas;
uniform vec2  uRes;        // framebuffer size (device px)
uniform vec2  uCell;       // glyph cell size (device px, integers)
uniform vec2  uCam;        // camera centre (source px)
uniform float uScale;      // device px per source px
uniform float uTime;
uniform float uIntro;      // 0..1 reveal progress
uniform float uHead;       // head turn (radians)
uniform float uBreath;     // -1..1
uniform float uBlink;      // 0 open .. 1 closed
uniform vec2  uGaze;       // -1..1 (eye-local axes)
uniform vec2  uPointer;    // device px, y down
uniform float uPointerAct; // 0..1
uniform int   uNGlyph;
uniform int   uMode;
uniform int   uDebug;

const vec2  SRC    = vec2(1363.0, 2048.0);
const vec2  PIVOT  = vec2(690.0, 1000.0);
// Far (visible) eye, measured on the source photo.
const vec2  E0     = vec2(613.0, 533.0);
const vec2  EAB    = vec2(29.0, 8.5);
const float EANG   = 0.355;
const vec2  IRIS0  = vec2(610.5, 533.0);
const float IRIS_R = 10.5;
// Near eye (mostly in shadow) – blink only.
const vec2  N0     = vec2(514.0, 481.0);
const vec2  NAB    = vec2(14.0, 8.0);
const float NANG   = 1.10;

float hash(vec2 p){
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
vec2 rot(vec2 v, float a){
  float c = cos(a), s = sin(a);
  return vec2(c * v.x - s * v.y, s * v.x + c * v.y);
}
float lum(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

const float BAYER[16] = float[16](
   0.0,  8.0,  2.0, 10.0,
  12.0,  4.0, 14.0,  6.0,
   3.0, 11.0,  1.0,  9.0,
  15.0,  7.0, 13.0,  5.0);

// Screen-space source coordinate -> source photo coordinate (living warp).
vec2 warpSrc(vec2 p){
  float hw = 1.0 - smoothstep(760.0, 1060.0, p.y);         // head follows gaze, shoulders stay
  p = PIVOT + rot(p - PIVOT, -uHead * hw);
  float cw = smoothstep(850.0, 1500.0, p.y);               // chest breathes
  p.y += uBreath * 6.0 * cw;
  p.x = mix(p.x, PIVOT.x + (p.x - PIVOT.x) / (1.0 + uBreath * 0.008), cw);
  vec2 f = (p - vec2(600.0, 580.0)) / vec2(250.0, 300.0);  // face parallax
  float fw = exp(-dot(f, f));
  p.x -= uGaze.x * 4.5 * fw;
  p.y -= uGaze.y * 2.2 * fw;
  return p;
}

// Eyelid blink: skin slides down from the upper lid, lash line follows.
vec3 blinkFX(vec2 p, vec2 c, vec2 ab, float ang, vec3 col, float lod){
  if (uBlink < 0.004) return col;
  vec2 q = rot(p - c, -ang);
  vec2 e = vec2(q.x / (ab.x * 1.12), (q.y + ab.y * 0.8) / (ab.y * 2.0));
  float region = 1.0 - smoothstep(0.88, 1.2, length(e));
  float ylid = mix(-ab.y * 3.2, ab.y * 1.25, uBlink);
  float cover = region * (1.0 - smoothstep(ylid - 1.2, ylid + 1.2, q.y));
  vec3 lid = textureLod(uPhoto, (p + rot(vec2(2.0, -ab.y * 2.0), ang)) / SRC, lod).rgb;
  col = mix(col, lid, cover);
  float lash = exp(-pow((q.y - ylid) / 1.7, 2.0))
             * (1.0 - smoothstep(0.82, 1.1, abs(q.x) / (ab.x * 1.02)))
             * smoothstep(0.05, 0.25, uBlink);
  return mix(col, vec3(0.09, 0.05, 0.08), lash * 0.9);
}

// Procedural iris so it can glide inside the eye opening.
vec3 eyeFX(vec2 p, vec3 col, float lod){
  vec2 q  = rot(p - E0, -EANG);
  float eo = 1.0 - smoothstep(0.78, 1.0, length(q / EAB));
  vec2 ic0 = rot(IRIS0 - E0, -EANG);
  vec2 ic  = ic0 + vec2(uGaze.x * 13.0, uGaze.y * 3.4);
  float shade = mix(0.55, 1.0, smoothstep(-EAB.y, EAB.y * 0.35, q.y));  // upper-lid shadow

  vec3 sclera = vec3(0.72, 0.66, 0.72) * shade;
  float oldI = 1.0 - smoothstep(IRIS_R * 0.8, IRIS_R * 1.2, length(q - ic0));
  col = mix(col, sclera, oldI * eo);

  vec2  dp = q - ic;
  float rd = length(dp);
  float irisM = (1.0 - smoothstep(IRIS_R * 0.85, IRIS_R * 1.05, rd)) * eo;
  vec3 iris = mix(vec3(0.46, 0.52, 0.60), vec3(0.14, 0.17, 0.23), smoothstep(IRIS_R * 0.45, IRIS_R, rd));
  iris = mix(iris, vec3(0.03, 0.03, 0.05), 1.0 - smoothstep(IRIS_R * 0.26, IRIS_R * 0.42, rd));
  float cl = 1.0 - smoothstep(1.1, 2.3, length(dp - vec2(-3.0, -3.3)));
  iris = mix(iris * shade, vec3(1.0), cl * 0.95);
  col = mix(col, iris, irisM);
  return col;
}

void main(){
  vec2 frag   = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 cellId = floor(frag / uCell);
  vec2 inCell = floor(frag - cellId * uCell);
  vec2 ctr    = (cellId + 0.5) * uCell;

  vec2 p0 = uCam + (ctr - uRes * 0.5) / uScale;
  vec2 p  = warpSrc(p0);
  vec2 uv = p / SRC;
  float lod = max(0.0, log2(max(uCell.x, uCell.y) / uScale) - 0.35);

  float m = textureLod(uMask, uv, lod).r;
  bool inside = m > 0.5 && p.x > 0.0 && p.y > 0.0 && p.x < SRC.x && p.y < SRC.y;

  float h  = hash(cellId);
  float yN = ctr.y / uRes.y;
  vec3 ink = vec3(0.0);
  float tone = 0.0;
  int idx = 0;

  vec3 base;
  if (inside){
    vec3 col  = textureLod(uPhoto, uv, lod).rgb;
    vec3 blur = textureLod(uPhoto, uv, lod + 3.3).rgb;
    col = eyeFX(p, col, lod);
    col = blinkFX(p, E0, EAB, EANG, col, lod);
    col = blinkFX(p, N0, NAB, NANG, col, lod);

    float L  = lum(col);
    float Lb = lum(blur);
    // Local-contrast tone map: features (eyes, lips, brows, hair strands) pop,
    // bright skin no longer saturates into a flat wall of heavy glyphs.
    float t  = 0.50 + (L - Lb) * 2.3 + (Lb - 0.50) * 0.62;
    t = clamp(t, 0.0, 1.0);
    t = pow(smoothstep(0.03, 0.97, t), 1.28);     // skin lands in mid glyphs, highlights stay special
    t += (hash(cellId + floor(uTime * 5.0)) - 0.5) * 0.035;                    // alive shimmer
    float band = fract(uTime / 8.0) * 1.5 - 0.25;                              // slow scan light
    t += 0.07 * exp(-pow((band - yN) / 0.035, 2.0));
    float pd = length(ctr - uPointer);
    t += uPointerAct * 0.10 * exp(-pd * pd / (2.0 * 110.0 * 110.0));          // cursor glow
    t = clamp(t, 0.0, 1.0);

    float dith = (BAYER[int(mod(cellId.x, 4.0)) + 4 * int(mod(cellId.y, 4.0))] / 16.0 - 0.47) * 0.55;
    float fi = t * float(uNGlyph - 1) + dith + 0.5;
    idx = clamp(int(floor(fi)), 1, uNGlyph - 1);      // never fully blank inside the subject
    tone = t;

    float mx = max(max(col.r, col.g), col.b);
    vec3 hue = pow(col / max(mx, 0.05), vec3(1.25));
    float lvl = 0.34 + 0.66 * pow(t, 0.9);
    if (uMode == 0)      base = hue * lvl;
    else if (uMode == 1) base = vec3(0.94, 0.96, 1.0) * lvl;
    else if (uMode == 2) base = vec3(0.18, 1.0, 0.42) * lvl;
    else                 base = vec3(1.0, 0.70, 0.28) * lvl;
    float edge = 1.0 - abs(m - 0.5) * 2.0;             // soft rim light on the silhouette
    base *= 1.0 + 0.0 * edge;

    // intro: glyphs "decode" top-down
    float rev = clamp(uIntro * 1.7 - yN * 0.55 - h * 0.3, 0.0, 1.0);
    if (rev < 1.0){
      float rnd = hash(cellId + floor(uTime * 14.0));
      idx = int(mix(floor(rnd * float(uNGlyph - 1)) + 1.0, float(idx), step(0.72, rev)));
      base *= smoothstep(0.0, 0.7, rev);
    }
  } else {
    // calm backdrop: faint dust that wakes up near the cursor
    float tw = hash(cellId + 7.0);
    float pd = length(ctr - uPointer);
    float near = uPointerAct * exp(-pd * pd / (2.0 * 150.0 * 150.0));
    float show = step(0.965, tw) * (0.55 + 0.45 * sin(uTime * 0.9 + tw * 60.0));
    show += near * step(0.80, tw) * 0.9;
    float vig = 1.0 - smoothstep(0.2, 0.95, length((ctr / uRes - 0.5) * vec2(1.0, 1.15)));
    idx = 1 + int(near * 2.0);
    base = (uMode == 2 ? vec3(0.1, 0.8, 0.3) : (uMode == 3 ? vec3(0.9, 0.55, 0.2) : vec3(0.65, 0.6, 0.72)));
    base *= 0.22 * show * vig;
    float rev = clamp(uIntro * 1.7 - yN * 0.55 - h * 0.3, 0.0, 1.0);
    base *= rev;
  }

  float cov = texelFetch(uAtlas, ivec2(idx * int(uCell.x) + int(inCell.x), int(inCell.y)), 0).r;
  ink = base * cov;

  // ambient wash behind glyphs keeps shapes readable without clutter
  vec3 bgc = vec3(0.016, 0.014, 0.022) + vec3(0.03, 0.018, 0.035) * (1.0 - length((ctr / uRes - vec2(0.5, 0.45)) * 1.3));
  vec3 wash = inside ? base * 0.085 * (0.4 + tone) : vec3(0.0);
  vec3 outc = max(bgc, vec3(0.0)) + wash + ink;

  if (uDebug == 1){
    vec2 q = rot(p - E0, -EANG);
    float ring = abs(length(q / EAB) - 1.0);
    if (ring < 0.04) outc = vec3(0.0, 1.0, 0.0);
    vec2 qn = rot(p - N0, -NANG);
    if (abs(length(qn / NAB) - 1.0) < 0.06) outc = vec3(1.0, 0.0, 1.0);
  }
  outColor = vec4(pow(outc, vec3(0.95)), 1.0);
}`
};
