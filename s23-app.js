import * as THREE from 'three';

/* =====================================================================
   CAIRO RUSH — rebuild  (s22)
   Step 1: procedural instanced city, realistic street proportions,
           right-hand driving, arcade car, full touch controls.
   ===================================================================== */

const CFG = {
  street: 13.2,        // carriageway width (2 lanes each way @3.3)
  laneW: 3.3,
  sidewalk: 2.6,
  blockX: 84,
  blockZ: 68,
  radius: 520,
  fogNear: 70,
  fogFar: 430,
};

const STREET = CFG.street;
const HALF = STREET / 2;
const FRONT = HALF + CFG.sidewalk;   // building front face distance from street centre
const CURB_H = 0.15;

// ---------- seeded rng
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let rnd = mulberry32(20261231);

// ---------- renderer / scene
const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
// phones (Galaxy A13 is 360x800 CSS at dpr 3) render at 1.5x instead of 2x:
// ~45% fewer fragments for no visible loss on a 6.5" screen, and the HUD is DOM so it stays crisp
// ---------- device tier ----------------------------------------------------
// The target is a Galaxy A13 (Exynos 850 / Mali-G35, 4 GB). Everything below is
// chosen once, at start, from what the device actually reports - and the fps
// ladder can still walk further down from there.
const TIER = (() => {
  let gpu = '';
  try {
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) || '');
  } catch (e) {}
  const mem = navigator.deviceMemory || 0;          // GB, Chrome only, capped at 8
  const cores = navigator.hardwareConcurrency || 0;
  const mobileGpu = /mali|adreno|powervr|videocore|apple gpu|tegra/i.test(gpu);
  const weakGpu = /mali-[gt]?\s*(4|5|6|7|8|9)|mali-4|adreno\s*\(?tm\)?\s*(3|4|5|6[0-1]|61)|powervr|videocore|swiftshader|llvmpipe/i.test(gpu);
  const strongGpu = /rtx|geforce|radeon|apple m|arc a|nvidia/i.test(gpu);
  let level = 1;
  if (mobileGpu) level = 2;
  if (weakGpu) level = 2;
  if (mem && mem <= 4) level = Math.max(level, 2);
  if (mem && mem <= 2) level = Math.max(level, 3);
  if (cores && cores <= 4 && mobileGpu) level = Math.max(level, 2);
  if (strongGpu && !mobileGpu && !weakGpu) level = 0;
  if (/apple gpu|apple m/i.test(gpu)) level = 0;
  return { level, gpu, mem, cores };
})();
// ?tier=N pins the tier (test only: lets me look at the A13 path from a desktop)
try {
  const qt = new URLSearchParams(location.search).get('tier');
  if (qt !== null) TIER.level = Math.max(0, Math.min(3, parseInt(qt, 10) || 0));
} catch (e) {}
const TIER_CFG = [
  { pr: 2.0, shadow: 0, fogFar: 430, cars: 40 },
  { pr: 1.5, shadow: 1, fogFar: 430, cars: 40 },
  { pr: 1.0, shadow: 2, fogFar: 340, cars: 16 },
  { pr: 1.0, shadow: 3, fogFar: 280, cars: 8 },
][TIER.level];
// the shadow gets cheaper with the tier, it never switches off
const SHADOW_STEPS = [
  { size: 2048, sh: 118 },
  { size: 1024, sh: 118 },
  { size: 1024, sh: 52 },
  { size: 512, sh: 52 },
];
let shadowStep = TIER_CFG.shadow;
CFG.fogFar = TIER_CFG.fogFar;

renderer.setPixelRatio(Math.min(devicePixelRatio || 1, TIER_CFG.pr));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const SKY_TOP = new THREE.Color(0x2a5f9e);
const SKY_BOT = new THREE.Color(0xe8b98a);
scene.fog = new THREE.Fog(0xdcc0a4, CFG.fogNear, CFG.fogFar);
const skyGeo = new THREE.SphereGeometry(800, 24, 16);
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: {
    top: { value: new THREE.Color(0x3f7fbf) },
    bot: { value: new THREE.Color(0xdcc0a4) },
    sunDir: { value: new THREE.Vector3(0, 1, 0) },
    sunCol: { value: new THREE.Color(0xffe8c8) },
    sunAmt: { value: 1 },
  },
  vertexShader: 'varying float h; varying vec3 vDir; void main(){ vDir = position; h = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: [
    'uniform vec3 top; uniform vec3 bot; uniform vec3 sunDir; uniform vec3 sunCol; uniform float sunAmt;',
    'varying float h; varying vec3 vDir;',
    'void main(){',
    '  float t = clamp(h * 2.6, 0.0, 1.0);',
    '  vec3 c = mix(bot, top, pow(t, 0.8));',
    '  float s = max(dot(normalize(vDir), normalize(sunDir)), 0.0);',
    '  c += sunCol * pow(s, 900.0) * 2.2 * sunAmt;',
    '  c += sunCol * pow(s, 9.0) * 0.16 * sunAmt;',
    '  c += sunCol * pow(s, 2.0) * 0.05 * sunAmt;',
    '  gl_FragColor = vec4(c, 1.0);',
    '  #include <tonemapping_fragment>',
    '  #include <colorspace_fragment>',
    '}',
  ].join('\n'),
});
const sky = new THREE.Mesh(skyGeo, skyMat);
scene.add(sky);

// hazy ring of far buildings: reads as the city continuing past the fog
const skylineMat = new THREE.MeshBasicMaterial({ color: 0xcbb49b, fog: false, transparent: true, opacity: 0.9, depthWrite: false });
const skyline = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), skylineMat, 300);
skyline.count = 0;
(function buildSkyline() {
  const q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3(), m = new THREE.Matrix4();
  for (let i = 0; i < 300; i++) {
    const a = (i / 300) * Math.PI * 2 + rnd() * 0.02;
    const rad = 440 + rnd() * 90;
    const h = 8 + Math.pow(rnd(), 1.9) * 20;
    const w = 14 + rnd() * 40, d = 12 + rnd() * 30;
    v.set(Math.cos(a) * rad, h / 2, Math.sin(a) * rad);
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -a);
    sc.set(w, h, d);
    m.compose(v, q, sc);
    skyline.setMatrixAt(skyline.count++, m);
  }
  skyline.instanceMatrix.needsUpdate = true;
  scene.add(skyline);
})();

const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.3, 900);

// ---------- lights: late afternoon, warm sun, cool sky fill
const hemi = new THREE.HemisphereLight(0xd6e7ff, 0x9c8464, 1.85);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffe8c8, 2.1);
sun.position.set(-38, 240, 32);
sun.castShadow = true;
sun.shadow.mapSize.set(SHADOW_STEPS[shadowStep].size, SHADOW_STEPS[shadowStep].size);
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 620;
// the sun sits low, so a building's shadow is several times its height: the
// frustum has to reach far enough sideways to contain the casters themselves
const SH = SHADOW_STEPS[shadowStep].sh;
sun.shadow.camera.left = -SH; sun.shadow.camera.right = SH;
sun.shadow.camera.top = SH; sun.shadow.camera.bottom = -SH;
sun.shadow.bias = -0.0009;
sun.shadow.normalBias = 0.035;
sun.shadow.camera.updateProjectionMatrix();   // without this the frustum stays at the default +-5 m
scene.add(sun);
scene.add(sun.target);

// ---------- procedural textures -------------------------------------------
function cnv(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}
const TEX_SCALE = TIER.level >= 2 ? 0.5 : 1;   // weak phones: half-size canvas textures
function tex(c, repeat = 1) {
  if (TEX_SCALE < 1) {
    const w = Math.max(16, Math.round(c.width * TEX_SCALE)), h = Math.max(16, Math.round(c.height * TEX_SCALE));
    const d = document.createElement('canvas'); d.width = w; d.height = h;
    const g = d.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(c, 0, 0, w, h);
    c = d;
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  t.repeat.set(repeat, repeat);
  return t;
}

// asphalt: dark grey with grain and tar seams
function noiseFill(g, w, h, base, amp, alpha) {
  const img = g.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * amp;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  g.putImageData(img, 0, 0);
}
function asphaltTexture() {
  const [c, g] = cnv(256, 256);
  g.fillStyle = '#63625e'; g.fillRect(0, 0, 256, 256);
  noiseFill(g, 256, 256, 0, 46, 1);
  for (let i = 0; i < 10; i++) {
    const x = Math.random() * 256, y = Math.random() * 256, r = 10 + Math.random() * 34;
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, 'rgba(28,28,28,0.22)'); rg.addColorStop(1, 'rgba(28,28,28,0)');
    g.fillStyle = rg; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
  }
  for (let i = 0; i < 5; i++) {
    g.strokeStyle = 'rgba(22,22,22,0.45)'; g.lineWidth = 1;
    g.beginPath();
    let x = Math.random() * 256, y = Math.random() * 256;
    g.moveTo(x, y);
    for (let k = 0; k < 10; k++) { x += (Math.random() - 0.5) * 30; y += (Math.random() - 0.5) * 30; g.lineTo(x, y); }
    g.stroke();
  }
  // repair patches: slightly lighter, hard edged, different sizes
  for (let i = 0; i < 6; i++) {
    const w = 14 + Math.random() * 46, h = 10 + Math.random() * 30;
    const x = Math.random() * 256, y = Math.random() * 256;
    g.fillStyle = 'rgba(' + (108 + Math.random() * 22 | 0) + ',' + (106 + Math.random() * 20 | 0) + ',' + (100 + Math.random() * 18 | 0) + ',0.55)';
    g.fillRect(x, y, w, h);
    g.strokeStyle = 'rgba(30,30,30,0.35)'; g.lineWidth = 1.5; g.strokeRect(x, y, w, h);
  }
  // oil stains and tyre smudges
  for (let i = 0; i < 7; i++) {
    const x = Math.random() * 256, y = Math.random() * 256, r = 6 + Math.random() * 16;
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, 'rgba(16,16,18,0.42)'); rg.addColorStop(1, 'rgba(16,16,18,0)');
    g.fillStyle = rg; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
  }
  for (let i = 0; i < 4; i++) {
    const x = Math.random() * 256, y = Math.random() * 256, len = 40 + Math.random() * 90;
    g.fillStyle = 'rgba(24,24,26,0.20)';
    g.fillRect(x, y, len, 3 + Math.random() * 4);
  }
  // no long cracks: at road scale a 1 px stroke becomes a 4 cm dark worm that
  // tiles into a continuous tear along the lane. Keep only faint short hairlines.
  for (let i = 0; i < 4; i++) {
    g.strokeStyle = 'rgba(60,58,56,0.22)'; g.lineWidth = 1;
    let x = Math.random() * 256, y = Math.random() * 256;
    g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < 3; k++) { x += (Math.random() - 0.5) * 10; y += (Math.random() - 0.5) * 10; g.lineTo(x, y); }
    g.stroke();
  }
  return c;
}

// pavement slabs
function pavementTexture() {
  const [c, g] = cnv(512, 512);
  g.fillStyle = '#a89d8c'; g.fillRect(0, 0, 512, 512);
  noiseFill(g, 512, 512, 0, 26, 1);
  g.strokeStyle = 'rgba(90,84,74,0.55)'; g.lineWidth = 3;
  for (let i = 0; i <= 4; i++) {
    g.beginPath(); g.moveTo(i * 128, 0); g.lineTo(i * 128, 512); g.stroke();
    g.beginPath(); g.moveTo(0, i * 128); g.lineTo(512, i * 128); g.stroke();
  }
  return c;
}

// upper facade: plaster + window grid (world-mapped, 3.2 m floor pitch)
const FACADE_COLS = ['#d7c9ad', '#c4b295', '#b06a52', '#9a6248', '#b9bcc0',
  '#e6e2d8', '#c2a86a', '#9a6248', '#cbb3a4', '#8f9aa3', '#glass'];
function paintWindows(g) {
  // one floor per texture tile: 2 windows side by side, 3.2 m pitch
  const cols = 2, rows = 1;
  for (let cx = 0; cx < cols; cx++) for (let cy = 0; cy < rows; cy++) {
    const cw = 512 / cols, chh = 512 / rows;
    const w = cw * 0.40, h = chh * 0.50;
    const x = cx * cw + cw * 0.30, y = cy * chh + chh * 0.26;
    // deep reveal: dark opening, glass pushed back and shadowed under the head
    g.fillStyle = 'rgba(26,22,18,0.92)'; g.fillRect(x - 7, y - 8, w + 14, h + 16);
    const gx = x + 3, gy2 = y + 5, gw = w - 6, gh = h - 8;
    const gr = g.createLinearGradient(gx, gy2, gx, gy2 + gh);
    gr.addColorStop(0, 'rgba(88,104,120,0.95)');
    gr.addColorStop(0.55, 'rgba(38,50,62,0.95)');
    gr.addColorStop(1, 'rgba(24,30,38,0.97)');
    g.fillStyle = gr; g.fillRect(gx, gy2, gw, gh);
    const sg = g.createLinearGradient(gx, gy2, gx, gy2 + 22);
    sg.addColorStop(0, 'rgba(10,10,12,0.75)'); sg.addColorStop(1, 'rgba(10,10,12,0)');
    g.fillStyle = sg; g.fillRect(gx, gy2, gw, 22);
    g.fillStyle = 'rgba(222,214,198,0.95)'; g.fillRect(x - 7, y + h + 1, w + 14, 6);  // sill
    g.fillStyle = 'rgba(200,192,176,0.55)'; g.fillRect(x + w / 2 - 1.5, y, 3, h);      // mullion
    if (Math.random() < 0.28) {                                                       // AC box
      g.fillStyle = 'rgba(168,166,158,0.95)'; g.fillRect(x + w - 22, y + h - 20, 20, 15);
      g.fillStyle = 'rgba(110,110,104,0.9)'; g.fillRect(x + w - 21, y + h - 19, 18, 4);
    }
    g.fillStyle = 'rgba(52,44,36,0.12)'; g.fillRect(x - 10, y + h + 6, w + 20, 10);     // dirt under sill
  }
}

function bandTexture() {
  const [c, g] = cnv(256, 256);
  g.fillStyle = '#9a8f7d'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 900; i++) {
    const v = 0.5 + Math.random() * 0.5;
    g.fillStyle = 'rgba(' + (140 * v | 0) + ',' + (132 * v | 0) + ',' + (118 * v | 0) + ',0.35)';
    g.fillRect(Math.random() * 256, Math.random() * 256, 2 + Math.random() * 5, 2 + Math.random() * 5);
  }
  g.fillStyle = 'rgba(70,64,56,0.5)'; g.fillRect(0, 246, 256, 10);      // skirting
  g.fillStyle = 'rgba(48,44,40,0.55)'; g.fillRect(96, 118, 64, 138);    // shuttered doorway
  for (let y = 122; y < 252; y += 8) { g.fillStyle = 'rgba(120,116,108,0.5)'; g.fillRect(98, y, 60, 3); }
  return c;
}

function glassFacade(g) {
  // dark curtain wall: mullion grid + spandrel bands + a faint sky reflection
  g.fillStyle = '#1b2734'; g.fillRect(0, 0, 512, 512);
  const sky = g.createLinearGradient(0, 0, 512, 512);
  sky.addColorStop(0, 'rgba(150,186,214,0.42)');
  sky.addColorStop(0.45, 'rgba(84,116,146,0.22)');
  sky.addColorStop(1, 'rgba(18,28,40,0.0)');
  g.fillStyle = sky; g.fillRect(0, 0, 512, 512);
  // one floor per tile, four panes across
  for (let cx = 0; cx < 4; cx++) for (let cy = 0; cy < 1; cy++) {
    const pw = 128, x = cx * pw, y = 0;
    const gr = g.createLinearGradient(x, y, x + pw, y + 512);
    gr.addColorStop(0, 'rgba(64,96,126,0.75)');
    gr.addColorStop(0.5, 'rgba(30,46,64,0.9)');
    gr.addColorStop(1, 'rgba(20,30,44,0.95)');
    g.fillStyle = gr; g.fillRect(x + 5, y + 8, pw - 10, 380);
    // faint sky streak across the pane
    g.fillStyle = 'rgba(186,214,236,0.10)';
    g.beginPath(); g.moveTo(x + 10, y + 330); g.lineTo(x + pw - 10, y + 90); g.lineTo(x + pw - 10, y + 150); g.lineTo(x + 10, y + 390); g.closePath(); g.fill();
  }
  // spandrel band at the floor line
  g.fillStyle = 'rgba(44,58,74,0.95)'; g.fillRect(0, 392, 512, 120);
  g.fillStyle = 'rgba(24,34,46,0.9)'; g.fillRect(0, 392, 512, 8);
  // mullions: verticals every pane, horizontals at head and sill
  g.fillStyle = 'rgba(196,206,216,0.85)';
  for (let cx = 0; cx <= 4; cx++) g.fillRect(cx * 128 - 2, 0, 5, 512);
  g.fillStyle = 'rgba(188,198,210,0.8)';
  g.fillRect(0, 4, 512, 6); g.fillRect(0, 386, 512, 6); g.fillRect(0, 508, 512, 4);
  // dirt streaks
  for (let i = 0; i < 26; i++) {
    g.fillStyle = 'rgba(12,18,26,' + (0.05 + Math.random() * 0.1).toFixed(2) + ')';
    const x = Math.random() * 512; g.fillRect(x, Math.random() * 300, 2 + Math.random() * 4, 40 + Math.random() * 120);
  }
}

function facadeTexture(wall) {
  const [c, g] = cnv(512, 512);
  if (wall === '#glass') { glassFacade(g); return c; }
  g.fillStyle = wall; g.fillRect(0, 0, 512, 512);
  noiseFill(g, 512, 512, 0, 18, 1);
  paintWindows(g);
  return c;
}

// ground-floor shopfront band (3.4 m tall): glass, shutter, coloured sign
// bg, fg, board x/width/height inside the 512 texture, font size
const SHOP_SIGNS = [
  ['#1b3a5c', '#f3e6c8', 0, 512, 96, 56],
  ['#6b2418', '#f7e7c4', 40, 300, 84, 44],
  ['#0f5132', '#eafaf1', 120, 390, 104, 58],
  ['#3d2b1f', '#f5deb3', 0, 512, 72, 44],
  ['#5a1e3c', '#ffe9d6', 200, 300, 96, 46],
  ['#1c1c22', '#d8e6ff', 0, 512, 110, 60],
  ['#7a3b12', '#ffe9c2', 60, 380, 88, 48],
  ['#123f4a', '#e6fbff', 150, 360, 78, 42],
  ['#4a1f4f', '#ffe6fb', 0, 512, 90, 50],
  ['#2b4a1f', '#f0ffe0', 90, 330, 100, 52],
  ['#8a6a12', '#fffbe0', 0, 512, 80, 46],
  ['#20242c', '#ffd9a8', 180, 330, 92, 48],
];
const SHOP_NAMES = ['كافيه النيل', 'مخبز الأمل', 'صيدلية النور', 'بقالة السوق', 'مطعم الشرق', 'حلاق الأسمر',
  'ورشة الحداد', 'عصير القصب', 'مكتبة المعرفة', 'فطاطري التحرير', 'بوتيك هدى', 'مخازن النور',
  'جزارة البركة', 'كشري التوفيق', 'عطارة ابن سينا', 'مخبز الفجر', 'مطعم أبو طارق', 'حلويات الشام',
  'سمكة السيد', 'بقالة الحاج علي', 'مكتبة الأندلس', 'ورشة الكهرباء', 'كافيه الليل', 'تموين الجيزة'];
function shopTexture(i) {
  const [c, g] = cnv(512, 512);
  const sg = SHOP_SIGNS[i % SHOP_SIGNS.length];
  const bg = sg[0], fg = sg[1];
  g.fillStyle = '#9c9284'; g.fillRect(0, 0, 512, 512);
  // glass band
  const gy = 250;
  const gr = g.createLinearGradient(0, gy, 0, 512);
  gr.addColorStop(0, 'rgba(120,150,172,0.9)');
  gr.addColorStop(0.5, 'rgba(44,58,72,0.92)');
  gr.addColorStop(1, 'rgba(24,30,38,0.96)');
  g.fillStyle = gr; g.fillRect(14, gy, 484, 262);
  g.fillStyle = 'rgba(255,206,140,0.22)'; g.fillRect(20, gy + 10, 472, 90);
  g.fillStyle = 'rgba(210,205,190,0.75)';
  for (let i2 = 1; i2 < 4; i2++) g.fillRect(14 + (484 / 4) * i2 - 3, gy, 6, 262);
  g.fillStyle = 'rgba(18,22,26,0.9)'; g.fillRect(228, gy + 96, 58, 166);   // doorway
  // sign board
  g.fillStyle = bg; g.fillRect(sg[2], 150, sg[3], sg[4]);
  g.strokeStyle = 'rgba(0,0,0,0.45)'; g.lineWidth = 4; g.strokeRect(sg[2] + 3, 153, sg[3] - 6, sg[4] - 6);
  g.fillStyle = fg; g.font = 'bold ' + sg[5] + 'px system-ui, "Segoe UI", Tahoma, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(SHOP_NAMES[i % SHOP_NAMES.length], sg[2] + sg[3] / 2, 150 + sg[4] / 2 + 2);
  // awning strip
  g.fillStyle = bg; g.globalAlpha = 0.9; g.fillRect(0, 244, 512, 10); g.globalAlpha = 1;
  return c;
}

const texAsphalt = tex(asphaltTexture());
texAsphalt.repeat.set(1, 1);
const texPave = tex(pavementTexture());

// world-mapped instanced material (texture scale fixed in metres)
function worldMapped(mat, tileX, tileY) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace(
      '#include <uv_vertex>',
      `#include <uv_vertex>
       #ifdef USE_INSTANCING
         vec3 wp = (modelMatrix * instanceMatrix * vec4(position,1.0)).xyz;
         vec3 wn = normalize(mat3(modelMatrix * instanceMatrix) * normal);
       #else
         vec3 wp = (modelMatrix * vec4(position,1.0)).xyz;
         vec3 wn = normalize(mat3(modelMatrix) * normal);
       #endif
       float ux = abs(wn.x) > abs(wn.z) ? (wn.x > 0.0 ? -wp.z : wp.z) : (wn.z > 0.0 ? wp.x : -wp.x);
       vec2 wuv = vec2(ux / ${tileX.toFixed(2)}, wp.y / ${tileY.toFixed(2)});
       vMapUv = wuv;
       #ifdef USE_NORMALMAP
         vNormalMapUv = wuv;
       #endif
       #ifdef USE_ROUGHNESSMAP
         vRoughnessMapUv = wuv;
       #endif
       #ifdef USE_EMISSIVEMAP
         vEmissiveMapUv = wuv;
       #endif`
    );
  };
  mat.customProgramCacheKey = () => `wm${tileX}_${tileY}_e`;
  return mat;
}

// ---------- ground + roads ------------------------------------------------
const world = new THREE.Group();
scene.add(world);

const groundMat = new THREE.MeshStandardMaterial({
  map: texAsphalt, color: 0xb9b6b2, roughness: 0.97, metalness: 0.0,
});
texAsphalt.repeat.set(CFG.radius / 4, CFG.radius / 4);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(CFG.radius * 2.6, CFG.radius * 2.6), groundMat);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
world.add(ground);

// block platforms (raised pavement)
const paveMat = new THREE.MeshStandardMaterial({ map: texPave, color: 0xb5ab99, roughness: 0.92 });
texPave.repeat.set(3, 3);
const blockW = CFG.blockX - STREET;   // pavement platform size X
const blockD = CFG.blockZ - STREET;

const nBX = Math.ceil(CFG.radius / CFG.blockX);
const nBZ = Math.ceil(CFG.radius / CFG.blockZ);

const platformGeo = new THREE.BoxGeometry(1, CURB_H, 1);
const platforms = new THREE.InstancedMesh(platformGeo, paveMat, (nBX * 2 + 1) * (nBZ * 2 + 1) * 2);
platforms.receiveShadow = true; platforms.castShadow = false;
platforms.count = 0;
world.add(platforms);

const m4 = new THREE.Matrix4();
const q0 = new THREE.Quaternion();
const vS = new THREE.Vector3();
const vP = new THREE.Vector3();

function addPlatform(x, z, sx, sz) {
  vP.set(x, CURB_H / 2, z); vS.set(sx, 1, sz);
  m4.compose(vP, q0, vS);
  platforms.setMatrixAt(platforms.count++, m4);
}

const blockList = [];
for (let ix = -nBX; ix <= nBX; ix++) {
  for (let iz = -nBZ; iz <= nBZ; iz++) {
    const cx = (ix + 0.5) * CFG.blockX, cz = (iz + 0.5) * CFG.blockZ;
    if (Math.hypot(cx, cz) > CFG.radius + 90) continue;
    blockList.push({ cx, cz });
    addPlatform(cx, cz, blockW, blockD);
  }
}
platforms.count = platforms.count;
platforms.instanceMatrix.needsUpdate = true;

// ---------- road markings (merged quads) ----------------------------------
const markWhite = [], markYellow = [];
function quad(arr, x1, z1, x2, z2, w, y = 0.012) {
  // segment from (x1,z1) to (x2,z2) with width w, as 2 triangles
  const dx = x2 - x1, dz = z2 - z1, L = Math.hypot(dx, dz) || 1;
  const nx = -dz / L * w / 2, nz = dx / L * w / 2;
  const p = [x1 + nx, y, z1 + nz, x1 - nx, y, z1 - nz, x2 - nx, y, z2 - nz,
             x1 + nx, y, z1 + nz, x2 - nx, y, z2 - nz, x2 + nx, y, z2 + nz];
  arr.push(...p);
}
// lane dashes along every street
for (let ix = -nBX; ix <= nBX; ix++) {
  const x = ix * CFG.blockX;
  for (let z = -CFG.radius; z < CFG.radius; z += 9) {
    for (const s of [-1, 1]) {
      const off = s * CFG.laneW;                     // between lane 1 and 2
      quad(markWhite, x + off, z + 1.5, x + off, z + 6.0, 0.14);
    }
  }
  // double yellow centre line, broken at junctions
  for (let iz = -nBZ; iz <= nBZ; iz++) {
    const z0 = iz * CFG.blockZ;
    const a = z0 + HALF + 3, b = z0 + CFG.blockZ - HALF - 3;
    for (const s of [-1, 1]) quad(markYellow, x + s * 0.13, a, x + s * 0.13, b, 0.13);
  }
}
for (let iz = -nBZ; iz <= nBZ; iz++) {
  const z = iz * CFG.blockZ;
  for (let x = -CFG.radius; x < CFG.radius; x += 9) {
    for (const s of [-1, 1]) {
      const off = s * CFG.laneW;
      quad(markWhite, x + 1.5, z + off, x + 6.0, z + off, 0.14);
    }
  }
  for (let ix = -nBX; ix <= nBX; ix++) {
    const x0 = ix * CFG.blockX;
    const a = x0 + HALF + 3, b = x0 + CFG.blockX - HALF - 3;
    for (const s of [-1, 1]) quad(markYellow, a, z + s * 0.13, b, z + s * 0.13, 0.13);
  }
}
function marks(arr, color) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
  g.computeVertexNormals();
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const mesh = new THREE.Mesh(g, m);
  mesh.receiveShadow = true;
  world.add(mesh);
  return mesh;
}
marks(markWhite, 0xd8d3c4);
marks(markYellow, 0xd8a83a);

// ---------- shop awnings + rooftop clutter ---------------------------------
const awningCols = [0x9c3b32, 0x2f5d50, 0x8a7231, 0x3b4a6b];
const awnings = awningCols.map((c) => {
  const m = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: c, roughness: 0.88, metalness: 0.0 }), 700);
  m.castShadow = true; m.receiveShadow = true; m.count = 0; world.add(m); return m;
});
const tankMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a4, roughness: 0.55, metalness: 0.35 });
const tanks = new THREE.InstancedMesh(new THREE.CylinderGeometry(1.05, 1.05, 2.2, 10), tankMat, 1200);
tanks.castShadow = false; tanks.count = 0; world.add(tanks);
const bulkMat = new THREE.MeshStandardMaterial({ color: 0xa9a294, roughness: 0.95 });
const bulkheads = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), bulkMat, 900);
bulkheads.castShadow = true; bulkheads.count = 0; world.add(bulkheads);
const yAxis = new THREE.Vector3(0, 1, 0);

function addAwning(cx, cz, w, d, rotY, outX, outZ, h) {
  const a = awnings[Math.floor(rnd() * awnings.length)];
  if (a.count >= 700) return;
  const aw = w * 0.72, ad = 1.45;
  const qy = new THREE.Quaternion().setFromAxisAngle(yAxis, rotY);
  const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.22);
  const qA = qy.clone().multiply(tilt);
  vP.set(cx + outX * (d / 2 + ad / 2 - 0.30), CURB_H + 3.10, cz + outZ * (d / 2 + ad / 2 - 0.30));
  vS.set(aw, 0.16, ad);
  m4.compose(vP, qA, vS);
  a.setMatrixAt(a.count++, m4);
  // valance hanging from the awning lip
  if (a.count < 700) {
    vP.set(cx + outX * (d / 2 + ad - 0.30), CURB_H + 2.66, cz + outZ * (d / 2 + ad - 0.30));
    vS.set(aw, 0.40, 0.07);
    m4.compose(vP, qy, vS);
    a.setMatrixAt(a.count++, m4);
  }
}

function addRoofClutter(cx, cz, w, d, rotY, h) {
  const top = CURB_H + h + 0.24;
  if (parapets.count < 400) {
    vP.set(cx, top, cz); vS.set(w + 0.5, 1, d + 0.5);
    m4.compose(vP, new THREE.Quaternion().setFromAxisAngle(yAxis, rotY), vS);
    parapets.setMatrixAt(parapets.count++, m4);
  }
  const ntank = rnd() < 0.7 ? 1 + ((rnd() * 3) | 0) : 0;   // one to three tanks, Cairo style
  for (let k = 0; k < ntank && tanks.count < 1200; k++) {
    const ox = (rnd() - 0.5) * (w * 0.55), oz = (rnd() - 0.5) * (d * 0.55);
    const rx = ox * Math.cos(rotY) + oz * Math.sin(rotY);
    const rz = -ox * Math.sin(rotY) + oz * Math.cos(rotY);
    vP.set(cx + rx, top + 1.1, cz + rz); vS.set(1, 1, 1);
    m4.compose(vP, q0, vS);
    tanks.setMatrixAt(tanks.count++, m4);
  }
  if (bulkheads.count < 900 && rnd() < 0.8) {
    vP.set(cx, top + 0.8, cz); vS.set(2.0 + rnd() * 1.1, 1.5 + rnd() * 0.5, 1.8 + rnd() * 0.9);
    m4.compose(vP, new THREE.Quaternion().setFromAxisAngle(yAxis, rotY), vS);
    bulkheads.setMatrixAt(bulkheads.count++, m4);
  }
  // rooftop split units, pushed against the parapet
  const nrac = 1 + (rnd() < 0.5 ? 1 : 0);
  for (let k = 0; k < nrac && roofAC.count < 900; k++) {
    const ox = (rnd() - 0.5) * (w * 0.6), oz = (rnd() - 0.5) * (d * 0.6);
    const rx = ox * Math.cos(rotY) + oz * Math.sin(rotY);
    const rz = -ox * Math.sin(rotY) + oz * Math.cos(rotY);
    vP.set(cx + rx, top + 0.23, cz + rz);
    m4.compose(vP, new THREE.Quaternion().setFromAxisAngle(yAxis, rotY), new THREE.Vector3(1.1, 1, 1));
    roofAC.setMatrixAt(roofAC.count++, m4);
  }
  // laundry line strung across the roof with washing on it
  if (rnd() < 0.55 && dryLines.count < 500) {
    const ly = top + 1.9, half = Math.min(w, d) * 0.34;
    vP.set(cx, ly, cz); vS.set(1, 1, 1);
    m4.compose(vP, new THREE.Quaternion().setFromAxisAngle(yAxis, rotY), vS);
    dryLines.setMatrixAt(dryLines.count++, m4);
    const ncl = 2 + ((rnd() * 4) | 0);
    for (let k = 0; k < ncl && dryCloth.count < 1600; k++) {
      const u = -half + (2 * half) * ((k + 0.5) / ncl) + (rnd() - 0.5) * 0.3;
      const cxw = u * Math.cos(rotY), czw = -u * Math.sin(rotY);
      vP.set(cx + cxw, ly - 0.42, cz + czw);
      m4.compose(vP, new THREE.Quaternion().setFromAxisAngle(yAxis, rotY), vS);
      dryCloth.setMatrixAt(dryCloth.count, m4);
      dryCloth.setColorAt(dryCloth.count, cTmp.setHex(colCloth()));
      dryCloth.count++;
    }
  }
}
function colCloth() {
  const c = [0xe8e4da, 0xc94f3a, 0x3b5f8a, 0xd9c26a, 0x6b8f5e, 0xb9b3c9, 0x2f2f35];
  return c[(rnd() * c.length) | 0];
}

// ---------- kerbside props: bollards, planters, bins -----------------------
const bollMat = new THREE.MeshStandardMaterial({ color: 0x2f3338, roughness: 0.55, metalness: 0.45 });
const bollards = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.09, 0.11, 0.85, 6), bollMat, 2600);
bollards.castShadow = false; bollards.count = 0; world.add(bollards);   // 4k tiny posts: shadow pass cost with no visible gain
const planterMat = new THREE.MeshStandardMaterial({ color: 0x8d8377, roughness: 0.95 });
const planters = new THREE.InstancedMesh(new THREE.BoxGeometry(0.9, 0.55, 0.9), planterMat, 900);
planters.castShadow = true; planters.receiveShadow = true; planters.count = 0; world.add(planters);
const leafMat = new THREE.MeshStandardMaterial({ color: 0x3f5d33, roughness: 0.95 });
const leaves = new THREE.InstancedMesh(new THREE.SphereGeometry(0.52, 7, 5), leafMat, 900);
leaves.castShadow = false; leaves.count = 0; world.add(leaves);

function addKerbProps(cx, cz, e) {
  const along = (e.axis === 'x' ? blockD : blockW) / 2;   // half run along the block edge
  const edge = (e.axis === 'x' ? blockW : blockD) / 2;    // distance from block centre to the kerb
  for (let t = -along + 3; t < along - 3; t += 6.4) {
    const inX = e.axis === 'x' ? cx + e.sign * (edge - 0.55) : cx + t;
    const inZ = e.axis === 'x' ? cz + t : cz + e.sign * (edge - 0.55);
    if (Math.hypot(inX, inZ) > CFG.radius) continue;
    const r = rnd();
    if (r < 0.34 && bollards.count < 2600) {
      vP.set(inX, CURB_H + 0.42, inZ); vS.set(1, 1, 1); m4.compose(vP, q0, vS);
      bollards.setMatrixAt(bollards.count++, m4);
    } else if (r > 0.88 && planters.count < 900) {
      vP.set(inX, CURB_H + 0.28, inZ); vS.set(1, 1, 1); m4.compose(vP, q0, vS);
      planters.setMatrixAt(planters.count++, m4);
      vP.set(inX, CURB_H + 0.78, inZ); m4.compose(vP, q0, vS);
      leaves.setMatrixAt(leaves.count++, m4);
    }
  }
}
for (const b of blockList) {
  for (const e of [{ axis: 'x', sign: -1 }, { axis: 'x', sign: 1 }, { axis: 'z', sign: -1 }, { axis: 'z', sign: 1 }]) {
    addKerbProps(b.cx, b.cz, e);
  }
}
bollards.count = bollards.count; bollards.instanceMatrix.needsUpdate = true;
planters.count = planters.count; planters.instanceMatrix.needsUpdate = true;
leaves.count = leaves.count; leaves.instanceMatrix.needsUpdate = true;

// ---------- merged flat-shaded boxes: [cx,cy,cz,w,h,d,taperTop]
function partsGeo(list) {
  const pos = [], nor = [];
  const tri = (a, b, c, cx, cy, cz) => {
    let ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    let vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const mx = (a[0] + b[0] + c[0]) / 3 - cx, my = (a[1] + b[1] + c[1]) / 3 - cy, mz = (a[2] + b[2] + c[2]) / 3 - cz;
    if (nx * mx + ny * my + nz * mz < 0) { const t = b; b = c; c = t; nx = -nx; ny = -ny; nz = -nz; }
    for (const q of [a, b, c]) { pos.push(q[0], q[1], q[2]); nor.push(nx, ny, nz); }
  };
  for (const bx of list) {
    const cx = bx[0], cy = bx[1], cz = bx[2], w = bx[3], h = bx[4], d = bx[5];
    const k = bx[6] === undefined ? 1 : bx[6];
    const hw = w / 2, hh = h / 2, hd = d / 2, tw = hw * k, td = hd * k;
    const b = [[cx - hw, cy - hh, cz - hd], [cx + hw, cy - hh, cz - hd], [cx + hw, cy - hh, cz + hd], [cx - hw, cy - hh, cz + hd]];
    const t = [[cx - tw, cy + hh, cz - td], [cx + tw, cy + hh, cz - td], [cx + tw, cy + hh, cz + td], [cx - tw, cy + hh, cz + td]];
    tri(b[0], b[1], t[1], cx, cy, cz); tri(b[0], t[1], t[0], cx, cy, cz);
    tri(b[1], b[2], t[2], cx, cy, cz); tri(b[1], t[2], t[1], cx, cy, cz);
    tri(b[2], b[3], t[3], cx, cy, cz); tri(b[2], t[3], t[2], cx, cy, cz);
    tri(b[3], b[0], t[0], cx, cy, cz); tri(b[3], t[0], t[3], cx, cy, cz);
    tri(t[0], t[1], t[2], cx, cy, cz); tri(t[0], t[2], t[3], cx, cy, cz);
    tri(b[3], b[2], b[1], cx, cy, cz); tri(b[3], b[1], b[0], cx, cy, cz);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.computeBoundingSphere();
  return g;
}

// ---------- contact shadows: one soft dark quad under each thing, not a real shadow
function blobTexture() {
  const [c, g] = cnv(128, 128);
  const gr = g.createRadialGradient(64, 64, 16, 64, 64, 62);
  gr.addColorStop(0, 'rgba(0,0,0,0.90)');
  gr.addColorStop(0.55, 'rgba(0,0,0,0.52)');
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  return c;
}
const blobMat = new THREE.MeshBasicMaterial({ map: tex(blobTexture()), transparent: true, opacity: 0.62, depthWrite: false });
const bShadow = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), blobMat, 1100);
bShadow.count = 0; bShadow.frustumCulled = false; world.add(bShadow);
const qFlat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
function addContactShadow(x, z, sx, sz, yaw, y) {
  if (bShadow.count >= 1100) return;
  const q = new THREE.Quaternion().setFromAxisAngle(yAxis, yaw || 0).multiply(qFlat);
  vP.set(x, (y === undefined ? CURB_H : y) + 0.012, z); vS.set(sx, sz, 1);
  m4.compose(vP, q, vS);
  bShadow.setMatrixAt(bShadow.count++, m4);
}

// ---------- buildings ------------------------------------------------------
const facadeMats = FACADE_COLS.map((col) => {
  const t = tex(facadeTexture(col));
  return worldMapped(new THREE.MeshStandardMaterial({ map: t, roughness: 0.94, metalness: 0.0 }), 3.6, 3.2);
});
function shopGlowTexture(i) {
  const [c, g] = cnv(512, 512);
  const sg = SHOP_SIGNS[i % SHOP_SIGNS.length];
  g.fillStyle = '#000'; g.fillRect(0, 0, 512, 512);
  // only the sign board lights up, in the shop's own colours
  g.fillStyle = sg[0]; g.fillRect(sg[2], 150, sg[3], sg[4]);
  g.fillStyle = sg[1]; g.font = 'bold ' + sg[5] + 'px system-ui, "Segoe UI", Tahoma, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(SHOP_NAMES[i % SHOP_NAMES.length], sg[2] + sg[3] / 2, 150 + sg[4] / 2 + 2);
  return c;
}
const SHOP_N = 24;
const shopMats = Array.from({ length: SHOP_N }, (_, i) => {
  const t = tex(shopTexture(i));
  const m = worldMapped(new THREE.MeshStandardMaterial({ map: t, roughness: 0.82, metalness: 0.05 }), 6.0, 3.4);
  // shop signs light up at night: the board texture glows in its own colours
  m.emissiveMap = tex(shopGlowTexture(i)); m.emissive.setHex(0xffffff); m.emissiveIntensity = 0;
  return m;
});
const roofMat = new THREE.MeshStandardMaterial({ color: 0x8a8377, roughness: 0.95 });

const CAP = 1400;
// buildings split into four city quadrants so three.js can cull the half behind the camera
const UCHUNK = Math.ceil(CAP / 2);
const upper = facadeMats.map((m) => {
  const arr = [];
  for (let k = 0; k < 4; k++) {
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), m, UCHUNK);
    im.castShadow = true; im.receiveShadow = true; im.count = 0;
    im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(UCHUNK * 3).fill(1), 3);
    world.add(im); arr.push(im);
  }
  return arr;
});
const bandMat = worldMapped(new THREE.MeshStandardMaterial({ map: tex(bandTexture()), color: 0x9a9082, roughness: 0.95 }), 4.0, 3.4);
const lower = shopMats.map((m) => {
  const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), bandMat, CAP);
  im.castShadow = true; im.receiveShadow = true; im.count = 0; world.add(im); return im;
});
const frontGeo = new THREE.PlaneGeometry(1, 1);
const fronts = shopMats.map((m) => {
  const im = new THREE.InstancedMesh(frontGeo, m, CAP);
  im.receiveShadow = true; im.count = 0; world.add(im); return im;
});
const ROOFCAP = CAP * 4;
const roofs = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), roofMat, ROOFCAP);
roofs.castShadow = true; roofs.count = 0; world.add(roofs);
roofs.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(ROOFCAP * 3).fill(1), 3);
const ROOF_COLS = [0x8a8377, 0x9c9488, 0x746c60, 0xa79e8f, 0x8b7a66, 0x6b675e, 0x99856d];

// ---------- facade detail: balconies, window shades, AC units, roof dishes
const cTmp = new THREE.Color();
const BAL_COLS = [0xe9e5da, 0xd9d3c5, 0xcac3b3, 0xbab3a3, 0xf0ede4, 0xd3c9b5];
const SHADE_COLS = [0x8a3b2a, 0x2f4a6b, 0x3f5d33, 0x6b5a2a, 0x4a4a52, 0xa86a3a];
const detailGeo = {
  balcony: partsGeo([
    [0, 0.00, 0.42, 2.20, 0.14, 0.95],
    [0, 0.50, 0.86, 2.20, 0.80, 0.07],
    [-1.06, 0.50, 0.42, 0.08, 0.80, 0.95],
    [1.06, 0.50, 0.42, 0.08, 0.80, 0.95],
  ]),
  shade: partsGeo([[0, 0, 0, 1.30, 0.07, 0.62]]),
  ac: partsGeo([[0, 0, 0, 0.72, 0.46, 0.34]]),
  dish: partsGeo([[0, 0.12, 0, 0.55, 0.06, 0.55], [0, -0.30, -0.10, 0.07, 0.72, 0.07]]),
};
function mkDetail(geo, cap) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0.04 });
  const im = new THREE.InstancedMesh(geo, m, cap);
  im.castShadow = false; im.receiveShadow = true; im.count = 0;
  im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
  world.add(im);
  return im;
}
const balconies = mkDetail(detailGeo.balcony, 1500);
const shades = mkDetail(detailGeo.shade, 1400);
const acUnits = mkDetail(detailGeo.ac, 1600);
const dishes = mkDetail(detailGeo.dish, 500);
const parapets = mkDetail(partsGeo([
  [0, 0.45, 0.5, 1.0, 0.90, 0.12],
  [0, 0.45, -0.5, 1.0, 0.90, 0.12],
  [0.5, 0.45, 0, 0.12, 0.90, 1.0],
  [-0.5, 0.45, 0, 0.12, 0.90, 1.0],
]), 400);
const roofAC = mkDetail(detailGeo.ac, 900);
const dryLines = mkDetail(partsGeo([[0, 0, 0, 5.2, 0.035, 0.035]]), 500);
const dryCloth = mkDetail(partsGeo([[0, 0, 0, 0.62, 0.80, 0.02]]), 1600);

const colliders = [];   // AABB list for the car

function addFacadeDetail(cx, cz, w, d, h, rotY, outX, outZ) {
  const faceYaw = Math.atan2(outX, outZ);
  const qF = new THREE.Quaternion().setFromAxisAngle(yAxis, faceYaw);
  const tanX = -outZ, tanZ = outX;
  const faceX = cx + outX * (d / 2), faceZ = cz + outZ * (d / 2);
  const floors = Math.max(1, Math.floor((h - 3.4) / 3.2));
  const col = (arr) => arr[(rnd() * arr.length) | 0];
  const one = new THREE.Vector3(1, 1, 1);
  const qTilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.38);
  // balconies: roughly half the floors, random length and position
  for (let f = 1; f < floors && balconies.count < 1500; f++) {
    if (rnd() > 0.5) continue;
    const bw = 1.6 + rnd() * 0.9;
    const u = (rnd() - 0.5) * Math.max(0.4, w - bw - 1.2);
    vP.set(faceX + tanX * u + outX * 0.03, CURB_H + 3.4 + f * 3.2, faceZ + tanZ * u + outZ * 0.03);
    vS.set(bw / 2.2, 1, 1);
    m4.compose(vP, qF, vS);
    balconies.setMatrixAt(balconies.count, m4);
    balconies.setColorAt(balconies.count, cTmp.setHex(col(BAL_COLS)));
    balconies.count++;
  }
  // window shades above some floors
  for (let f = 1; f < floors && shades.count < 1400; f++) {
    if (rnd() > 0.42) continue;
    const u = (rnd() - 0.5) * Math.max(0.4, w - 2.4);
    vP.set(faceX + tanX * u + outX * 0.32, CURB_H + 3.4 + f * 3.2 + 2.55, faceZ + tanZ * u + outZ * 0.32);
    m4.compose(vP, qF.clone().multiply(qTilt), one);
    shades.setMatrixAt(shades.count, m4);
    shades.setColorAt(shades.count, cTmp.setHex(col(SHADE_COLS)));
    shades.count++;
  }
  // split AC units
  const nac = 1 + (rnd() < 0.55 ? 1 : 0);
  for (let k = 0; k < nac && acUnits.count < 1600; k++) {
    const f = 1 + Math.floor(rnd() * Math.max(1, floors - 1));
    const u = (rnd() - 0.5) * Math.max(0.4, w - 1.8);
    vP.set(faceX + tanX * u + outX * 0.19, CURB_H + 3.4 + f * 3.2 + 1.05, faceZ + tanZ * u + outZ * 0.19);
    m4.compose(vP, qF, one);
    acUnits.setMatrixAt(acUnits.count, m4);
    acUnits.setColorAt(acUnits.count, cTmp.setHex(0xd6d4cc));
    acUnits.count++;
  }
  // satellite dish on some roofs
  if (rnd() < 0.45 && dishes.count < 500) {
    const u = (rnd() - 0.5) * Math.max(0.4, w - 1.6);
    vP.set(cx + tanX * u + outX * (d / 2 - 1.0), CURB_H + h + 0.55, cz + tanZ * u + outZ * (d / 2 - 1.0));
    m4.compose(vP, qF, one);
    dishes.setMatrixAt(dishes.count, m4);
    dishes.setColorAt(dishes.count, cTmp.setHex(0xc2c5c9));
    dishes.count++;
  }
}

// the same facade twice in a row is what makes a street look copy-pasted
const recentFacade = [];
function pickFacade(variant) {
  const n = upper.length;
  let v = variant % n;
  for (let k = 0; k < n; k++) {
    v = (variant + k * 5) % n;
    if (recentFacade.indexOf(v) < 0) break;
  }
  recentFacade.push(v);
  if (recentFacade.length > 3) recentFacade.shift();
  return v;
}

function pushBuilding(cx, cz, w, d, h, variant, rotY, outX, outZ) {
  const ui = pickFacade(variant);
  const si = Math.floor(rnd() * lower.length);
  const u = upper[ui][(cx >= 0 ? 1 : 0) + (cz >= 0 ? 2 : 0)];
  const l = lower[si];
  if (u.count >= UCHUNK || l.count >= CAP) return;
  const groundY = CURB_H;
  const lowerH = 3.4;
  // shopfront band
  vP.set(cx, groundY + lowerH / 2, cz); vS.set(w, lowerH, d);
  m4.compose(vP, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY), vS);
  l.setMatrixAt(l.count++, m4);
  // shopfront plane on the street-facing side (correct text orientation)
  const fr = fronts[si];
  if (fr.count < CAP) {
    const yaw = rotY;
    vP.set(cx + outX * (d / 2 + 0.02), groundY + lowerH / 2, cz + outZ * (d / 2 + 0.02));
    vS.set(w, lowerH, 1);
    const faceYaw = Math.atan2(outX, outZ);
    m4.compose(vP, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), faceYaw), vS);
    fr.setMatrixAt(fr.count++, m4);
  }
  // upper block
  const upH = h - lowerH;
  vP.set(cx, groundY + lowerH + upH / 2, cz); vS.set(w, upH, d);
  m4.compose(vP, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY), vS);
  u.setMatrixAt(u.count, m4);
  const tint = 0.86 + rnd() * 0.26;
  u.setColorAt(u.count, cTmp.setRGB(Math.min(1.2, tint * (0.97 + rnd() * 0.07)), tint, Math.min(1.2, tint * (0.93 + rnd() * 0.09))));
  u.count++;
  // roof slab + parapet
  if (roofs.count < ROOFCAP) {
    vP.set(cx, groundY + h + 0.12, cz); vS.set(w + 0.5, 0.24, d + 0.5);
    m4.compose(vP, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY), vS);
    roofs.setColorAt(roofs.count, cTmp.setHex(ROOF_COLS[(rnd() * ROOF_COLS.length) | 0]));
    roofs.setMatrixAt(roofs.count++, m4);
  }
  addContactShadow(cx, cz, w + 2.6, d + 2.6, rotY);
  addAwning(cx, cz, w, d, rotY, outX, outZ, h);
  addRoofClutter(cx, cz, w, d, rotY, h);
  addFacadeDetail(cx, cz, w, d, h, rotY, outX, outZ);

  // collider (axis aligned enough for our grid)
  const hw = (Math.abs(Math.cos(rotY)) * w + Math.abs(Math.sin(rotY)) * d) / 2;
  const hd = (Math.abs(Math.sin(rotY)) * w + Math.abs(Math.cos(rotY)) * d) / 2;
  colliders.push({ x: cx, z: cz, hx: hw, hz: hd });
}

// place buildings around each block edge, flush behind the pavement
for (const b of blockList) {
  const edges = [
    { axis: 'x', sign: -1 }, { axis: 'x', sign: 1 },
    { axis: 'z', sign: -1 }, { axis: 'z', sign: 1 },
  ];
  for (const e of edges) {
    const along = e.axis === 'x' ? blockD : blockW;
    const span = along - CFG.sidewalk * 2;     // facade run stays behind the pavement
    let t = -span / 2;
    while (t < span / 2 - 4) {
      let w = 8 + rnd() * 9;                   // facade width along the street
      if (t + w > span / 2) w = span / 2 - t;  // last unit is trimmed to the block edge
      if (w < 4.5) break;
      const d = 9 + rnd() * 8;                 // depth into the block
      const h = 10.5 + rnd() * 21;             // 3-8 floors
      const centre = t + w / 2;
      let x, z, rotY;
      if (e.axis === 'x') {
        x = b.cx + e.sign * (blockW / 2 - CFG.sidewalk - d / 2);
        z = b.cz + centre;
        rotY = Math.PI / 2;
      } else {
        z = b.cz + e.sign * (blockD / 2 - CFG.sidewalk - d / 2);
        x = b.cx + centre;
        rotY = 0;
      }
      const oX = e.axis === 'x' ? e.sign : 0, oZ = e.axis === 'z' ? e.sign : 0;
      if (Math.hypot(x, z) < CFG.radius + 40) pushBuilding(x, z, w, d, h, Math.floor(rnd() * facadeMats.length), rotY, oX, oZ);
      t += w + 0.9 + rnd() * 1.7;
    }
  }
}
// ---------- kerbside clutter: bins, fruit carts, kiosks (geometry only)
const clutterMat = () => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, metalness: 0.03 });
const binGeo = partsGeo([[0, 0.47, 0, 0.60, 0.94, 0.60], [0, 0.98, 0, 0.66, 0.07, 0.66], [0, 1.04, 0, 0.20, 0.05, 0.20]]);
const bins = new THREE.InstancedMesh(binGeo, clutterMat(), 520);
const cartGeo = partsGeo([
  [0, 0.62, 0, 1.55, 0.10, 0.85],      // bed
  [0, 0.95, -0.40, 1.55, 0.55, 0.06],  // back board
  [-0.76, 0.95, 0, 0.06, 0.55, 0.85],
  [0.76, 0.95, 0, 0.06, 0.55, 0.85],
  [0, 1.55, 0, 1.75, 0.07, 1.05],      // canopy
  [0, 0.30, 0, 1.30, 0.10, 0.10],      // axle
]);
const carts = new THREE.InstancedMesh(cartGeo, clutterMat(), 90);
const kioskGeo = partsGeo([
  [0, 1.15, 0, 2.20, 2.30, 1.90],
  [0, 2.36, 0, 2.50, 0.14, 2.20],      // roof slab
  [0, 1.05, 0.98, 1.70, 0.90, 0.10],   // counter front
]);
const kiosks = new THREE.InstancedMesh(kioskGeo, clutterMat(), 60);
for (const im of [bins, carts, kiosks]) {
  im.count = 0; im.castShadow = true; im.receiveShadow = true;
  im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(im.instanceMatrix.count * 3).fill(1), 3);
  world.add(im);
}
const CLUTTER_COLS = [0x3f5a46, 0x5a5f66, 0x8a4a32, 0xb9a06a, 0x2f4a6b, 0xc8c2b4, 0x7a3b2a];
for (const b of blockList) {
  for (const e of [{ axis: 'x', sign: -1 }, { axis: 'x', sign: 1 }, { axis: 'z', sign: -1 }, { axis: 'z', sign: 1 }]) {
    const along = e.axis === 'x' ? blockD : blockW;
    const half = (e.axis === 'x' ? blockW : blockD) / 2;
    const n = 2 + ((rnd() * 3) | 0);
    for (let k = 0; k < n; k++) {
      const u = (rnd() - 0.5) * (along - 8);
      const off = half - (1.0 + rnd() * 0.9);
      let x, z;
      if (e.axis === 'x') { x = b.cx + e.sign * off; z = b.cz + u; } else { z = b.cz + e.sign * off; x = b.cx + u; }
      if (Math.hypot(x, z) > CFG.radius + 30) continue;
      const pickT = rnd();
      const yaw = (e.axis === 'x' ? Math.PI / 2 : 0) + (rnd() - 0.5) * 0.5;
      let im;
      if (pickT < 0.58) im = bins; else if (pickT < 0.85) im = carts; else im = kiosks;
      if (im.count >= im.instanceMatrix.count) continue;
      vP.set(x, CURB_H, z); vS.set(1, 1, 1);
      m4.compose(vP, new THREE.Quaternion().setFromAxisAngle(yAxis, yaw), vS);
      im.setMatrixAt(im.count, m4);
      im.setColorAt(im.count, cTmp.setHex(CLUTTER_COLS[(rnd() * CLUTTER_COLS.length) | 0]));
      im.count++;
    }
  }
}
for (const im of [bins, carts, kiosks]) { im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; }

for (const arr of upper) for (const im of arr) { im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; }
for (const im of [balconies, shades, acUnits, dishes]) { im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; }
for (const im of lower) { im.count = im.count; im.instanceMatrix.needsUpdate = true; }
for (const im of fronts) { im.count = im.count; im.instanceMatrix.needsUpdate = true; }
roofs.instanceMatrix.needsUpdate = true;
bShadow.instanceMatrix.needsUpdate = true;

// ---------- street lamps ---------------------------------------------------
const lampMat = new THREE.MeshStandardMaterial({ color: 0x4a4d52, roughness: 0.6, metalness: 0.6 });
const lampGeo = new THREE.BoxGeometry(0.16, 7.2, 0.16);
const lamps = new THREE.InstancedMesh(lampGeo, lampMat, 900);
lamps.castShadow = true; lamps.count = 0; world.add(lamps);
const armGeo = new THREE.BoxGeometry(1.7, 0.12, 0.12);
const arms = new THREE.InstancedMesh(armGeo, lampMat, 900);
arms.count = 0; world.add(arms);

const lampHeadPos = [];
const headMat = new THREE.MeshBasicMaterial({ color: 0xffe0b0, transparent: true, opacity: 0 });
const heads = new THREE.InstancedMesh(new THREE.BoxGeometry(0.44, 0.15, 0.30), headMat, 900);
heads.count = 0; heads.frustumCulled = false; world.add(heads);
function lampGlowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,226,178,0.95)');
  gr.addColorStop(0.30, 'rgba(255,196,120,0.42)');
  gr.addColorStop(1, 'rgba(255,170,80,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
const haloGeo = new THREE.BufferGeometry();
const haloMat = new THREE.PointsMaterial({ map: lampGlowTexture(), size: 9.0, color: 0xffc98a,
  transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true });
const halos = new THREE.Points(haloGeo, haloMat); halos.frustumCulled = false; world.add(halos);
const nightFill = new THREE.AmbientLight(0x2f4470, 0); scene.add(nightFill);

for (let ix = -nBX; ix <= nBX; ix++) {
  const x = ix * CFG.blockX;
  for (let iz = -nBZ; iz <= nBZ; iz++) {
    const z = iz * CFG.blockZ;
    if (Math.hypot(x, z) > CFG.radius) continue;
    for (const s of [-1, 1]) {
      if (lamps.count >= 900) break;
      const lx = x + s * (HALF + 0.7), lz = z + CFG.blockZ * 0.5;
      vP.set(lx, CURB_H + 3.6, lz); vS.set(1, 1, 1); m4.compose(vP, q0, vS);
      lamps.setMatrixAt(lamps.count++, m4);
      addContactShadow(lx, lz, 1.5, 1.5, 0);
      vP.set(lx - s * 0.8, CURB_H + 7.1, lz); m4.compose(vP, q0, vS);
      arms.setMatrixAt(arms.count++, m4);
      vP.set(lx - s * 0.8, CURB_H + 7.0, lz); m4.compose(vP, q0, vS);
      heads.setMatrixAt(heads.count++, m4);
      lampHeadPos.push(lx - s * 0.8, CURB_H + 6.95, lz);
    }
  }
}
lamps.instanceMatrix.needsUpdate = true; arms.instanceMatrix.needsUpdate = true;
heads.instanceMatrix.needsUpdate = true;
haloGeo.setAttribute('position', new THREE.Float32BufferAttribute(lampHeadPos, 3));
haloGeo.computeBoundingSphere();

// warm street light at night: emissive heads + additive halos + a low fill light
const LAMPS = (() => {
  const api = { update(f) {
    const n = Math.min(1, Math.max(0, (1 - f) * 1.9));       // 0 by day, 1 well into the night
    headMat.opacity = n;
    haloMat.opacity = n * 0.85;
    nightFill.intensity = 0.42 * n;
    for (let i = 0; i < shopMats.length; i++) shopMats[i].emissiveIntensity = n * 0.85;
    return n;
  } };
  return api;
})();

// ---------- car ------------------------------------------------------------
const carRoot = new THREE.Group();
scene.add(carRoot);

const paintMat = new THREE.MeshPhysicalMaterial({ color: 0x9c1523, roughness: 0.24, metalness: 0.35, clearcoat: 1.0, clearcoatRoughness: 0.10, envMapIntensity: 1.05 });
const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x16222e, roughness: 0.06, metalness: 0.25, clearcoat: 1.0, clearcoatRoughness: 0.03, envMapIntensity: 1.6 });
const tyreMat  = new THREE.MeshStandardMaterial({ color: 0x121212, roughness: 0.96, metalness: 0.0 });
const rimMat   = new THREE.MeshStandardMaterial({ color: 0xb9bfc6, roughness: 0.24, metalness: 0.95, envMapIntensity: 1.1 });
const trimMat  = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.55, metalness: 0.35 });
const chromeMat = new THREE.MeshStandardMaterial({ color: 0xcfd6dc, roughness: 0.16, metalness: 1.0, envMapIntensity: 1.2 });
const lampMatF = new THREE.MeshPhysicalMaterial({ color: 0xe9eef2, roughness: 0.12, metalness: 0.0, clearcoat: 1.0, emissive: 0xfff4d6, emissiveIntensity: 0.25, envMapIntensity: 1.4 });
const lampMatR = new THREE.MeshPhysicalMaterial({ color: 0x7c0d12, roughness: 0.16, metalness: 0.0, clearcoat: 1.0, emissive: 0xd21520, emissiveIntensity: 0.55 });

const bodyGroup = new THREE.Group();
carRoot.add(bodyGroup);

// --- lofted body: rings of a tapered superellipse swept down the length
function ringPts(sec, seg) {
  const n = sec.n || 3.2;
  const cy = (sec.y0 + sec.y1) / 2, h = (sec.y1 - sec.y0) / 2;
  const taper = sec.taper || 0;
  const out = [];
  for (let i = 0; i < seg; i++) {
    const t = (i / seg) * Math.PI * 2;
    const ct = Math.cos(t), st = Math.sin(t);
    const k = Math.pow(Math.abs(ct), 2 / n), m = Math.pow(Math.abs(st), 2 / n);
    const y = cy + h * Math.sign(st) * m;
    const tuck = 1 - taper * (1 - (y - sec.y0) / Math.max(0.001, sec.y1 - sec.y0));
    out.push([sec.w * Math.sign(ct) * k * tuck, y, sec.z]);
  }
  return out;
}
function loftGeometry(sections, seg) {
  const rings = sections.map((s) => ringPts(s, seg));
  const pos = [], idx = [];
  for (const r of rings) for (const p of r) pos.push(p[0], p[1], p[2]);
  for (let s = 0; s < rings.length - 1; s++) {
    for (let i = 0; i < seg; i++) {
      const a = s * seg + i, b = s * seg + ((i + 1) % seg);
      const c = (s + 1) * seg + i, d = (s + 1) * seg + ((i + 1) % seg);
      idx.push(a, b, c, b, d, c);
    }
  }
  const first = sections[0], last = sections[sections.length - 1];
  const c0 = pos.length / 3; pos.push(0, (first.y0 + first.y1) / 2, first.z);
  const c1 = pos.length / 3; pos.push(0, (last.y0 + last.y1) / 2, last.z);
  for (let i = 0; i < seg; i++) {
    const a = i, b = (i + 1) % seg;
    idx.push(c0, b, a);
    const o = (rings.length - 1) * seg;
    idx.push(c1, o + a, o + b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const BODY_SECTIONS = [
  { z: -2.15, w: 0.74, y0: 0.36, y1: 0.86, taper: 0.18, n: 3.4 },
  { z: -1.98, w: 0.88, y0: 0.34, y1: 0.92, taper: 0.14, n: 3.4 },
  { z: -1.76, w: 0.92, y0: 0.34, y1: 0.95, taper: 0.11, n: 3.4 },
  { z: -1.66, w: 0.93, y0: 0.56, y1: 0.95, taper: 0.10 },
  { z: -1.36, w: 0.94, y0: 0.78, y1: 0.97, taper: 0.06 },
  { z: -1.06, w: 0.93, y0: 0.56, y1: 0.98, taper: 0.10 },
  { z: -0.92, w: 0.94, y0: 0.34, y1: 0.99, taper: 0.16 },
  { z: -0.30, w: 0.95, y0: 0.34, y1: 1.00, taper: 0.10, n: 3.4 },
  { z:  0.45, w: 0.95, y0: 0.34, y1: 1.00, taper: 0.10, n: 3.4 },
  { z:  0.95, w: 0.94, y0: 0.34, y1: 0.99, taper: 0.11, n: 3.4 },
  { z:  1.10, w: 0.93, y0: 0.56, y1: 0.96, taper: 0.10 },
  { z:  1.38, w: 0.94, y0: 0.78, y1: 0.93, taper: 0.06 },
  { z:  1.64, w: 0.92, y0: 0.56, y1: 0.90, taper: 0.10 },
  { z:  1.76, w: 0.90, y0: 0.34, y1: 0.92, taper: 0.11, n: 3.4 },
  { z:  1.98, w: 0.84, y0: 0.34, y1: 0.88, taper: 0.15, n: 3.4 },
  { z:  2.15, w: 0.72, y0: 0.34, y1: 0.82, taper: 0.20, n: 3.4 },
];
const CABIN_SECTIONS = [
  { z: -1.45, w: 0.57, y0: 1.00, y1: 1.10, taper: 0.05, n: 4.0 },
  { z: -1.20, w: 0.665, y0: 1.00, y1: 1.30, taper: 0.04, n: 4.0 },
  { z: -0.90, w: 0.705, y0: 1.00, y1: 1.415, taper: 0.03, n: 4.0 },
  { z: -0.10, w: 0.72, y0: 1.00, y1: 1.445, taper: 0.03, n: 4.0 },
  { z:  0.45, w: 0.70, y0: 1.00, y1: 1.410, taper: 0.03, n: 4.0 },
  { z:  0.80, w: 0.63, y0: 1.00, y1: 1.22, taper: 0.04, n: 4.0 },
  { z:  0.98, w: 0.55, y0: 1.00, y1: 1.06, taper: 0.05, n: 4.0 },
];
const ROOF_SECTIONS = [
  { z: -0.95, w: 0.694, y0: 1.386, y1: 1.444, taper: 0.06, n: 3.4 },
  { z: -0.70, w: 0.700, y0: 1.398, y1: 1.458, taper: 0.06, n: 3.4 },
  { z: -0.35, w: 0.706, y0: 1.407, y1: 1.472, taper: 0.06, n: 3.4 },
  { z: -0.10, w: 0.708, y0: 1.415, y1: 1.480, taper: 0.06, n: 3.4 },
  { z:  0.15, w: 0.700, y0: 1.397, y1: 1.462, taper: 0.06, n: 3.4 },
  { z:  0.45, w: 0.690, y0: 1.380, y1: 1.436, taper: 0.06, n: 3.4 },
];

function bodyAt(z) {
  const S = BODY_SECTIONS;
  for (let i = 0; i < S.length - 1; i++) {
    if (z >= S[i].z && z <= S[i + 1].z) {
      const t = (z - S[i].z) / (S[i + 1].z - S[i].z);
      return { w: S[i].w + (S[i + 1].w - S[i].w) * t, y1: S[i].y1 + (S[i + 1].y1 - S[i].y1) * t };
    }
  }
  return { w: S[0].w, y1: S[0].y1 };
}

const body = new THREE.Mesh(loftGeometry(BODY_SECTIONS, 20), paintMat);
body.castShadow = true; body.receiveShadow = true;
bodyGroup.add(body);

// glass split into three panes with painted frames between them
const GLASS_REAR = [
  { z: -1.45, w: 0.57, y0: 1.00, y1: 1.10, taper: 0.05, n: 4.0 },
  { z: -1.20, w: 0.665, y0: 1.00, y1: 1.30, taper: 0.04, n: 4.0 },
  { z: -0.94, w: 0.706, y0: 1.00, y1: 1.4155, taper: 0.03, n: 4.0 },
];
const GLASS_SIDE = [
  { z: -0.88, w: 0.7065, y0: 1.00, y1: 1.4128, taper: 0.03, n: 4.0 },
  { z: -0.10, w: 0.72,  y0: 1.00, y1: 1.445, taper: 0.03, n: 4.0 },
  { z:  0.41, w: 0.701, y0: 1.00, y1: 1.4137, taper: 0.03, n: 4.0 },
];
const GLASS_FRONT = [
  { z: 0.49, w: 0.695, y0: 1.00, y1: 1.393, taper: 0.03, n: 4.0 },
  { z: 0.80, w: 0.63,  y0: 1.00, y1: 1.22,  taper: 0.04, n: 4.0 },
  { z: 0.98, w: 0.55,  y0: 1.00, y1: 1.06,  taper: 0.05, n: 4.0 },
];
for (const GS of [GLASS_REAR, GLASS_SIDE, GLASS_FRONT]) {
  const pane = new THREE.Mesh(loftGeometry(GS, 12), glassMat);
  pane.castShadow = true;
  bodyGroup.add(pane);
}
// thin dark trim around the outer edges of the two openings
const TRIM_A = [
  { z: 0.41, w: 0.703, y0: 1.00, y1: 1.4145, taper: 0.03, n: 4.0 },
  { z: 0.42, w: 0.702, y0: 1.00, y1: 1.4138, taper: 0.03, n: 4.0 },
];
const TRIM_R = [
  { z: -1.46, w: 0.573, y0: 1.00, y1: 1.102, taper: 0.05, n: 4.0 },
  { z: -1.45, w: 0.572, y0: 1.00, y1: 1.101, taper: 0.05, n: 4.0 },
];
for (const TS of [TRIM_A, TRIM_R]) {
  const tr = new THREE.Mesh(loftGeometry(TS, 8), trimMat);
  bodyGroup.add(tr);
}

const roof = new THREE.Mesh(loftGeometry(ROOF_SECTIONS, 14), paintMat);
roof.castShadow = true;
bodyGroup.add(roof);
for (const sx of [-1, 1]) {
  const cPillar = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.455, 0.048), paintMat);
  cPillar.position.set(sx * 0.351, 1.212, -0.91);
  cPillar.rotation.x = 0.30;
  cPillar.castShadow = true;
  bodyGroup.add(cPillar);
  const aPillar = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.52, 0.05), paintMat);
  aPillar.position.set(sx * 0.336, 1.205, 0.475);
  aPillar.rotation.x = -0.55;
  aPillar.castShadow = true;
  bodyGroup.add(aPillar);
}

// bumpers, grille, lamps, mirrors, handles
const noseW = bodyAt(2.02).w * 2;
const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(noseW * 0.94, 0.13, 0.07), paintMat);
frontBumper.position.set(0, 0.455, 2.155);
const frontLip = new THREE.Mesh(new THREE.BoxGeometry(noseW * 0.86, 0.09, 0.06), trimMat);
frontLip.position.set(0, 0.375, 2.15);
const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(bodyAt(-2.02).w * 1.80, 0.15, 0.06), paintMat);
rearBumper.position.set(0, 0.46, -2.145);
const rearLip = new THREE.Mesh(new THREE.BoxGeometry(bodyAt(-2.02).w * 1.60, 0.07, 0.05), trimMat);
rearLip.position.set(0, 0.375, -2.135);
bodyGroup.add(frontBumper, frontLip, rearBumper, rearLip);

const grille = new THREE.Mesh(new THREE.BoxGeometry(noseW * 0.44, 0.15, 0.04), new THREE.MeshStandardMaterial({ color: 0x14171a, roughness: 0.85 }));
grille.position.set(0, 0.615, 2.16);
bodyGroup.add(grille);
for (let i = 0; i < 3; i++) {
  const slat = new THREE.Mesh(new THREE.BoxGeometry(noseW * 0.42, 0.016, 0.02), chromeMat);
  slat.position.set(0, 0.575 + i * 0.04, 2.178);
  bodyGroup.add(slat);
}

for (const sx of [-1, 1]) {
  const hlHousing = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.20, 0.07), trimMat);
  hlHousing.position.set(sx * 0.34, 0.735, 2.15);
  const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.165, 0.035), chromeMat);
  bezel.position.set(sx * 0.34, 0.735, 2.168);
  const lens = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.115, 0.022), lampMatF);
  lens.position.set(sx * 0.34, 0.735, 2.182);
  const tl = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.13, 0.04), lampMatR);
  tl.position.set(sx * 0.42, 0.62, -2.15);
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.045, 0.03), chromeMat);
  handle.position.set(sx * 0.905, 0.84, -0.05);
  const handle2 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.045, 0.03), chromeMat);
  handle2.position.set(sx * 0.905, 0.84, -0.92);
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.035, 0.035), trimMat);
  arm.position.set(sx * 0.80, 0.99, 0.62);
  const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.10, 0.12), trimMat);
  mirror.position.set(sx * 0.90, 0.99, 0.64);
  bodyGroup.add(hlHousing, bezel, lens, tl, handle, handle2, arm, mirror);
}
const bootLid = new THREE.Mesh(new THREE.BoxGeometry(1.34, 0.035, 0.62), paintMat);
bootLid.position.set(0, 0.925, -1.72);
bodyGroup.add(bootLid);
function plateTexture() {
  const [c, g] = cnv(256, 96);
  g.fillStyle = '#eee9dc'; g.fillRect(0, 0, 256, 96);
  g.strokeStyle = '#2a2a2a'; g.lineWidth = 5; g.strokeRect(4, 4, 248, 88);
  g.fillStyle = '#1b1b1b';
  g.font = 'bold 44px system-ui, "Segoe UI", Tahoma, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('ق ص ط', 74, 50);
  g.font = 'bold 52px system-ui, "Segoe UI", Tahoma, sans-serif';
  g.fillText('٤٨٢١', 180, 50);
  g.fillStyle = '#8a1c1c'; g.fillRect(214, 10, 34, 12);
  return c;
}
const plate = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.13, 0.02), new THREE.MeshStandardMaterial({ map: tex(plateTexture()), roughness: 0.7 }));
plate.position.set(0, 0.56, -2.20);
const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.12, 8), chromeMat);
exhaust.rotation.x = Math.PI / 2; exhaust.position.set(0.5, 0.36, -2.16);
bodyGroup.add(plate, exhaust);

// wheels sit inside the arches
const wheels = [];
function rimTexture() {
  const S = 256, C = S / 2;
  const [c, g] = cnv(S, S);
  g.fillStyle = '#0a0b0c'; g.fillRect(0, 0, S, S);
  g.translate(C, C);
  // brake disc sitting behind the spokes
  g.beginPath(); g.arc(0, 0, 96, 0, 7); g.fillStyle = '#3b3e41'; g.fill();
  g.beginPath(); g.arc(0, 0, 62, 0, 7); g.fillStyle = '#2a2d30'; g.fill();
  // rim barrel lip
  g.beginPath(); g.arc(0, 0, 118, 0, 7); g.lineWidth = 12; g.strokeStyle = '#9aa2aa'; g.stroke();
  // five tapered spokes
  for (let i = 0; i < 5; i++) {
    g.save(); g.rotate((Math.PI * 2) / 5 * i);
    g.beginPath();
    g.moveTo(-19, 26); g.lineTo(19, 26); g.lineTo(11, 112); g.lineTo(-11, 112); g.closePath();
    const grd = g.createLinearGradient(0, 26, 0, 112);
    grd.addColorStop(0, '#8f979f'); grd.addColorStop(0.55, '#b6bec5'); grd.addColorStop(1, '#d3d9de');
    g.fillStyle = grd; g.fill();
    g.restore();
  }
  // hub + lug nuts + centre cap
  g.beginPath(); g.arc(0, 0, 34, 0, 7); g.fillStyle = '#b9c1c8'; g.fill();
  for (let i = 0; i < 5; i++) {
    g.save(); g.rotate((Math.PI * 2) / 5 * i + 0.31);
    g.beginPath(); g.arc(0, -24, 4.5, 0, 7); g.fillStyle = '#5d646a'; g.fill(); g.restore();
  }
  g.beginPath(); g.arc(0, 0, 13, 0, 7); g.fillStyle = '#7d858c'; g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4; return t;
}
const wheelGeo = new THREE.CylinderGeometry(0.345, 0.345, 0.24, 20).rotateZ(Math.PI / 2);
const rimGeo = new THREE.CylinderGeometry(0.235, 0.235, 0.242, 20).rotateZ(Math.PI / 2);
const faceGeo = new THREE.CircleGeometry(0.235, 22);
const faceMat = new THREE.MeshStandardMaterial({ map: rimTexture(), roughness: 0.5, metalness: 0.35, emissive: 0x0b0c0d, emissiveIntensity: 0.2 });
for (const [wx, wz] of [[-0.71, 1.36], [0.71, 1.36], [-0.71, -1.36], [0.71, -1.36]]) {
  const w = new THREE.Mesh(wheelGeo, tyreMat);
  w.position.set(wx, 0.345, wz); w.castShadow = true;
  const rim = new THREE.Mesh(rimGeo, rimMat);
  const face = new THREE.Mesh(faceGeo, faceMat);
  face.position.x = (wx > 0 ? 1 : -1) * 0.126;
  face.rotation.y = (wx > 0 ? 1 : -1) * Math.PI / 2;
  w.add(rim, face);
  const lip = new THREE.Mesh(new THREE.TorusGeometry(0.395, 0.05, 6, 14, Math.PI), trimMat);
  lip.position.set((wx > 0 ? 1 : -1) * 0.935, 0.345, wz);
  lip.rotation.y = Math.PI / 2;
  carRoot.add(lip);
  carRoot.add(w); wheels.push(w);
}
// soft contact shadow
const shadowTex = (() => {
  const [c, g] = cnv(128, 128);
  const grd = g.createRadialGradient(64, 64, 6, 64, 64, 62);
  grd.addColorStop(0, 'rgba(0,0,0,0.55)');
  grd.addColorStop(0.55, 'rgba(0,0,0,0.28)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); return t;
})();
const contact = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 5.2),
  new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.9 }));
contact.rotation.x = -Math.PI / 2; contact.position.y = 0.02;
carRoot.add(contact);

const carBody = bodyGroup;

// ---------- cheap LOD car (parked + traffic): same silhouette, no trim ----------
const cheapBodyGeo = loftGeometry(BODY_SECTIONS, 8);
const cheapCabinGeo = loftGeometry(CABIN_SECTIONS, 6);
const cheapWheelGeo = new THREE.CylinderGeometry(0.345, 0.345, 0.24, 8).rotateZ(Math.PI / 2);
const cheapPaint = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0.15, clearcoat: 0.3, clearcoatRoughness: 0.4, envMapIntensity: 0.18 });

const PARK_MAX = 300;
const parkBodies = new THREE.InstancedMesh(cheapBodyGeo, cheapPaint, PARK_MAX);
const parkCabins = new THREE.InstancedMesh(cheapCabinGeo, glassMat, PARK_MAX);
const parkWheels = new THREE.InstancedMesh(cheapWheelGeo, tyreMat, PARK_MAX * 4);
parkBodies.castShadow = parkCabins.castShadow = parkWheels.castShadow = true;
parkBodies.count = parkCabins.count = parkWheels.count = 0;
world.add(parkBodies, parkCabins, parkWheels);
const PARK_COLS = [0xb3202f, 0x1d2733, 0xd8d3c8, 0x2f4f6b, 0x6b6f72, 0x8d7f5f, 0x3d5b3a, 0x9c5a2c];
const parkQ = new THREE.Quaternion();
const parkCol = new THREE.Color();
const wheelQ = new THREE.Quaternion();
const nearBlocks = blockList.filter((b) => Math.hypot(b.cx, b.cz) < 330);
for (const b of nearBlocks) {
  for (const e of [{ axis: 'x', sign: -1 }, { axis: 'x', sign: 1 }, { axis: 'z', sign: -1 }, { axis: 'z', sign: 1 }]) {
    if (parkBodies.count >= PARK_MAX) break;
    const along = (e.axis === 'x' ? blockD : blockW) / 2;
    const edge = (e.axis === 'x' ? blockW : blockD) / 2;
    const rotY = e.axis === 'z' ? (e.sign > 0 ? -Math.PI / 2 : Math.PI / 2) : (e.sign < 0 ? 0 : Math.PI);
    for (let t = -along + 5; t < along - 5; t += 11.5) {
      if (parkBodies.count >= PARK_MAX) break;
      if (rnd() > 0.42) continue;
      const px = e.axis === 'x' ? b.cx + e.sign * (edge + 1.25) : b.cx + t;
      const pz = e.axis === 'x' ? b.cz + t : b.cz + e.sign * (edge + 1.25);
      if (Math.hypot(px, pz) > CFG.radius) continue;
      parkQ.setFromAxisAngle(yAxis, rotY);
      vP.set(px, 0, pz); vS.set(1, 1, 1);
      m4.compose(vP, parkQ, vS);
      parkBodies.setMatrixAt(parkBodies.count, m4);
      parkCabins.setMatrixAt(parkCabins.count, m4);
      parkBodies.setColorAt(parkBodies.count, parkCol.setHex(PARK_COLS[Math.floor(rnd() * PARK_COLS.length)]));
      parkBodies.count++; parkCabins.count++;
      for (const [wx, wz] of [[-0.71, 1.36], [0.71, 1.36], [-0.71, -1.36], [0.71, -1.36]]) {
        const ox = wx * Math.cos(rotY) + wz * Math.sin(rotY);
        const oz = -wx * Math.sin(rotY) + wz * Math.cos(rotY);
        vP.set(px + ox, 0.345, pz + oz);
        wheelQ.setFromAxisAngle(yAxis, rotY);
        m4.compose(vP, wheelQ, vS);
        parkWheels.setMatrixAt(parkWheels.count++, m4);
      }
      const hx = Math.abs(Math.cos(rotY)) * 0.95 + Math.abs(Math.sin(rotY)) * 2.25;
      const hz = Math.abs(Math.sin(rotY)) * 0.95 + Math.abs(Math.cos(rotY)) * 2.25;
      colliders.push({ x: px, z: pz, hx, hz });
    }
  }
}
parkBodies.instanceMatrix.needsUpdate = true;
if (parkBodies.instanceColor) parkBodies.instanceColor.needsUpdate = true;
parkCabins.instanceMatrix.needsUpdate = true;
parkWheels.instanceMatrix.needsUpdate = true;

// ---------- headlights (night only) -----------------------------------------
const headLights = [];
for (const sx of [-0.62, 0.62]) {
  const sl = new THREE.SpotLight(0xfff2d8, 0, 52, 0.74, 0.5, 1.0);
  sl.position.set(sx, 0.72, 2.1);
  sl.target.position.set(sx * 1.6, 0.05, 26);
  carRoot.add(sl); carRoot.add(sl.target);
  headLights.push(sl);
}
function updateHeadlights() {
  const n = Math.min(1, Math.max(0, (1 - DAYNIGHT.f) * 2.2));
  for (const sl of headLights) sl.intensity = 250 * n;   // three.js physical units (candela)
}

// ---------- moving traffic ----------
const AI_MAX = TIER_CFG.cars;
const aiBodies = new THREE.InstancedMesh(cheapBodyGeo, cheapPaint, AI_MAX);
const aiCabins = new THREE.InstancedMesh(cheapCabinGeo, glassMat, AI_MAX);
aiBodies.castShadow = true; aiCabins.castShadow = true;
aiBodies.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
aiCabins.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
aiBodies.frustumCulled = false; aiCabins.frustumCulled = false;
world.add(aiBodies, aiCabins);
// AI headlights: two additive quads per car, one draw call for all of them
const aiLampMat = new THREE.MeshBasicMaterial({ color: 0xfff2cf, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
const aiLamps = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.44, 0.26), aiLampMat, AI_MAX * 2);
aiLamps.frustumCulled = false; world.add(aiLamps);
// contact shadow under every AI car
const aiShadows = new THREE.InstancedMesh(new THREE.PlaneGeometry(5.4, 2.6), blobMat, AI_MAX);
aiShadows.frustumCulled = false; world.add(aiShadows);

const aiCars = [];
function aiRespawn(a, px, pz) {
  const onZ = rnd() < 0.5;
  const line = onZ ? Math.round(px / CFG.blockX) * CFG.blockX : Math.round(pz / CFG.blockZ) * CFG.blockZ;
  a.axis = onZ ? 'z' : 'x';
  a.line = line;
  a.dir = rnd() < 0.5 ? 1 : -1;
  a.off = (onZ ? -a.dir : a.dir) * 1.65;
  a.speed = 8 + rnd() * 9;
  a.v = a.speed;
  const base = onZ ? pz : px;
  a.t = base + a.dir * (28 + rnd() * 130);
}
for (let i = 0; i < AI_MAX; i++) {
  const a = { axis: 'z', line: 0, dir: 1, off: -1.65, speed: 11, v: 11, t: 0 };
  aiRespawn(a, 0, 0);
  aiCars.push(a);
  aiBodies.setColorAt(i, parkCol.setHex(PARK_COLS[i % PARK_COLS.length]));
}
if (aiBodies.instanceColor) aiBodies.instanceColor.needsUpdate = true;
const aiQ = new THREE.Quaternion();
const aiQ2 = new THREE.Quaternion();
const aiV = new THREE.Vector3();
const aiS = new THREE.Vector3(1, 1, 1);
function updateTraffic(dt) {
  const px = car.pos.x, pz = car.pos.z;
  const st = TL.state();
  for (let i = 0; i < aiCars.length; i++) {
    const a = aiCars[i];
    const onZ = a.axis === 'z';
    const pitch = onZ ? CFG.blockZ : CFG.blockX;
    const cur = a.t;
    // stop line of the next intersection ahead
    const nextLine = a.dir > 0
      ? Math.ceil((cur + 0.001) / pitch) * pitch
      : Math.floor((cur - 0.001) / pitch) * pitch;
    const dLine = (nextLine - cur) * a.dir;
    let limit = 400;
    const light = onZ ? st.z : st.x;
    if ((light === 'r' || (light === 'y' && dLine < 16)) && dLine > 0.1) limit = Math.max(0, dLine - 1.4);
    // queue: hold behind the nearest car ahead in the same lane
    for (let j = 0; j < aiCars.length; j++) {
      if (j === i) continue;
      const b = aiCars[j];
      if (b.axis !== a.axis || b.line !== a.line || b.dir !== a.dir) continue;
      const gap = (b.t - a.t) * a.dir;
      if (gap > 0.2 && gap < 30) limit = Math.min(limit, gap - 7.2);
    }
    // and behind the player's car when it is in the lane ahead
    {
      const gap = (onZ ? (pz - a.t) : (px - a.t)) * a.dir;
      const lat = onZ ? Math.abs(px - (a.line + a.off)) : Math.abs(pz - (a.line + a.off));
      if (gap > 0.2 && gap < 16 && lat < 2.6) limit = Math.min(limit, gap - 6.6);
    }
    // brake to stop at `limit`, cruise otherwise
    const vmax = Math.sqrt(Math.max(0, limit) * 11);       // ~5.5 m/s^2 of braking
    const target = Math.min(a.speed, vmax);
    a.v += Math.max(-12 * dt, Math.min(3.4 * dt, target - a.v));
    if (a.v < 0) a.v = 0;
    a.t += a.dir * a.v * dt;
    const cx = onZ ? a.line + a.off : a.t;
    const cz = onZ ? a.t : a.line + a.off;
    const dx = cx - px, dz = cz - pz;
    if (dx * dx + dz * dz > 210 * 210) aiRespawn(a, px, pz);
    const x2 = onZ ? a.line + a.off : a.t, z2 = onZ ? a.t : a.line + a.off;
    const rotY = onZ ? (a.dir > 0 ? 0 : Math.PI) : (a.dir > 0 ? Math.PI / 2 : -Math.PI / 2);
    aiQ.setFromAxisAngle(yAxis, rotY);
    aiV.set(x2, 0, z2);
    m4.compose(aiV, aiQ, aiS);
    aiBodies.setMatrixAt(i, m4);
    aiCabins.setMatrixAt(i, m4);
    aiQ2.setFromAxisAngle(yAxis, rotY).multiply(qFlat);
    aiV.set(x2, 0.014, z2);
    m4.compose(aiV, aiQ2, aiS);
    aiShadows.setMatrixAt(i, m4);
    const fwdX = Math.sin(rotY), fwdZ = Math.cos(rotY);
    for (let k = 0; k < 2; k++) {
      const side = k === 0 ? -0.62 : 0.62;
      aiV.set(x2 + fwdX * 2.06 + Math.cos(rotY) * side, 0.72, z2 + fwdZ * 2.06 - Math.sin(rotY) * side);
      m4.compose(aiV, aiQ, aiS);
      aiLamps.setMatrixAt(i * 2 + k, m4);
    }
  }
  aiBodies.instanceMatrix.needsUpdate = true;
  aiCabins.instanceMatrix.needsUpdate = true;
  aiLamps.instanceMatrix.needsUpdate = true;
  aiShadows.instanceMatrix.needsUpdate = true;
  aiLampMat.opacity = Math.min(1, Math.max(0, (1 - DAYNIGHT.f) * 1.9)) * 0.9;
}

const car = {
  pos: new THREE.Vector3(0, 0, 0),
  heading: 0, speed: 0, steer: 0, brakeHold: 0,
};

// spawn on the right-hand lane of the nearest street, facing +Z
function placeCar() {
  const ix = 0, z0 = 0;
  car.pos.set(ix * CFG.blockX - CFG.laneW * 0.5, 0, z0 + 6);
  car.heading = 0;            // +Z ; right-hand lane is +X side of the centre line
  car.speed = 0;
}
placeCar();

// ---------- input ----------------------------------------------------------
const keys = Object.create(null);
addEventListener('keydown', (e) => { keys[e.key.toLowerCase()] = true; if (e.key.startsWith('Arrow') || e.key === ' ') e.preventDefault(); });
addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });

const touch = { gas: false, brake: false, left: false, right: false };
function bindPad(id, key) {
  const el = document.getElementById(id);
  if (!el) return;
  el.style.touchAction = 'none';
  const ids = new Set();
  const on = (e) => {
    if (e.cancelable) e.preventDefault();
    try { el.setPointerCapture(e.pointerId); } catch (_) {}
    ids.add(e.pointerId);
    touch[key] = true; el.classList.add('on');
  };
  const off = (e) => {
    ids.delete(e.pointerId);
    if (ids.size === 0) { touch[key] = false; el.classList.remove('on'); }
  };
  el.addEventListener('pointerdown', on, { passive: false });
  el.addEventListener('pointerup', off);
  el.addEventListener('pointercancel', off);
  el.addEventListener('lostpointercapture', off);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}
bindPad('btnGas', 'gas'); bindPad('btnBrake', 'brake');
bindPad('btnLeft', 'left'); bindPad('btnRight', 'right');

// ---------- steering: buttons / phone tilt / both (choice kept on the device)
const STEER = (() => {
  const KEY = 'cairoRush.s23.steer';
  const MODES = ['btn', 'tilt', 'both'];
  let mode = 'btn';
  try { const v = localStorage.getItem(KEY); if (MODES.indexOf(v) >= 0) mode = v; } catch (e) {}
  let raw = 0, val = 0, base = null, got = false, listening = false;
  const DEAD = 3, SPAN = 24;          // degrees of dead zone / degrees to full lock

  function onOrient(e) {
    const g = e.gamma;
    if (g === null || g === undefined || !isFinite(g)) return;
    got = true;
    if (base === null) base = g;
    const d = g - base;
    // re-centre very slowly so holding a tilt does not keep steering harder
    base += d * 0.0016;
    const a = Math.abs(d);
    raw = a < DEAD ? 0 : Math.sign(d) * Math.min(1, (a - DEAD) / SPAN);
  }

  function listen() {
    if (listening) return;
    listening = true;
    addEventListener('deviceorientation', onOrient, true);
  }

  // must be called from a user gesture: iOS asks for motion permission there
  async function arm() {
    if (mode === 'btn') return;
    let ok = true;
    try {
      const D = window.DeviceOrientationEvent;
      if (D && typeof D.requestPermission === 'function') ok = (await D.requestPermission()) === 'granted';
    } catch (e) { ok = false; }
    if (ok) listen();
    setTimeout(() => {
      if (!got) {
        const n = document.getElementById('steerNote');
        if (n) n.textContent = ok ? 'مفيش قراءة ميل من الجهاز ده — استخدم الأزرار' : 'الجهاز رفض صلاحية الميل — استخدم الأزرار';
      }
    }, 3000);
  }

  function sync() {
    const l = document.getElementById('btnLeft'), r = document.getElementById('btnRight');
    const hide = (mode === 'tilt');
    if (l) l.style.display = hide ? 'none' : '';
    if (r) r.style.display = hide ? 'none' : '';
    document.querySelectorAll('#steerPick button').forEach((b) => {
      b.classList.toggle('sel', b.getAttribute('data-mode') === mode);
    });
  }

  function set(m) {
    if (MODES.indexOf(m) < 0) return;
    mode = m;
    try { localStorage.setItem(KEY, m); } catch (e) {}
    sync();
    if (m !== 'btn') arm();
  }

  document.querySelectorAll('#steerPick button').forEach((b) => {
    b.addEventListener('click', () => set(b.getAttribute('data-mode')));
  });
  sync();

  return {
    set, arm, sync,
    get mode() { return mode; },
    get active() { return mode !== 'btn' && got; },
    // smoothed -1..1, already dead-zoned
    step(dt) { val += (raw - val) * Math.min(1, dt * 7); return val; },
  };
})();

// drag steering anywhere on the road
let dragId = null, dragX = 0;
canvas.addEventListener('pointerdown', (e) => {
  AUDIO.init();
  if (dragId !== null) return;
  dragId = e.pointerId; dragX = e.clientX;
  try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
});
canvas.addEventListener('pointermove', (e) => {
  if (dragId !== e.pointerId) return;
  const d = e.clientX - dragX;
  if (d < -14) { touch.left = true; touch.right = false; }
  else if (d > 14) { touch.right = true; touch.left = false; }
  else { touch.left = false; touch.right = false; }
});
const endDrag = (e) => { if (dragId !== e.pointerId) return; dragId = null; touch.left = touch.right = false; };
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

// ---------- driving --------------------------------------------------------
const MAX_SPEED = 42;       // m/s ≈ 150 km/h
const ACCEL = 4.6;       // with the falloff below this gives 0-100 km/h in ~8.2 s
const BRAKE = 9;         // ~43 m from 100 km/h, like a real sedan
const DRAG = 0.55;
const GEAR_TOP = [9, 15.5, 22, 29, 36, 42];   // m/s at the redline in each gear

function insideBuilding(x, z, pad = 0.9) {
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (Math.abs(x - c.x) < c.hx + pad && Math.abs(z - c.z) < c.hz + pad) return c;
  }
  return null;
}

function updateCar(dt) {
  const VMAX = MAX_SPEED * UPGR.mul('engine');
  const ACC = ACCEL * UPGR.mul('engine');
  const BRK = BRAKE * UPGR.mul('brakes');
  const GRIPM = UPGR.mul('tyres');
  const gas = touch.gas || keys['arrowup'] || keys['w'];
  const brake = touch.brake || keys['arrowdown'] || keys['s'] || keys[' '];
  const left = touch.left || keys['arrowleft'] || keys['a'];
  const right = touch.right || keys['arrowright'] || keys['d'];

  let steerTarget = (right ? 1 : 0) - (left ? 1 : 0);
  // tilt wins whenever the phone is actually tilted past the dead zone, so
  // "both" still lets the player grab the buttons in a tight turn
  const tv = STEER.active ? STEER.step(dt) : 0;
  if (Math.abs(tv) > 0.02) steerTarget = tv;
  car.steer += (steerTarget * 1 - car.steer) * Math.min(1, dt * 9);

  if (gas) {
    // pull tails off as speed climbs, so the car feels heavy instead of rocket-linear
    const a = ACC * (1 - 0.72 * Math.max(0, car.speed) / VMAX);
    car.speed += Math.max(0.9, a) * dt; car.brakeHold = 0;
  }
  else if (brake) {
    car.brakeHold = (car.brakeHold || 0) + dt;
    if (car.speed > 0.2) car.speed = Math.max(0, car.speed - BRK * dt);
    else if (car.brakeHold > 0.6) car.speed -= ACC * 0.5 * dt;   // hold the brake to back up
  } else {
    car.brakeHold = 0;
    // rolling resistance only ever pulls the car towards a stop
    if (Math.abs(car.speed) > 0.06) car.speed -= Math.sign(car.speed) * Math.min(Math.abs(car.speed), DRAG * 3 * dt);
    else car.speed = 0;
  }
  car.speed = Math.max(-6, Math.min(VMAX, car.speed));

  const sp = Math.abs(car.speed);
  const grip = 1 / (1 + sp * 0.055 / GRIPM);    // less steering lock as speed climbs
  const turnRate = 2.05 * Math.min(1, sp / 9) * grip * Math.sign(car.speed || 1);
  car.heading -= car.steer * turnRate * dt;

  const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
  const nx = car.pos.x + fx * car.speed * dt;
  const nz = car.pos.z + fz * car.speed * dt;

  if (!insideBuilding(nx, nz)) { car.pos.x = nx; car.pos.z = nz; }
  else { if (Math.abs(car.speed) > 3) AUDIO.crash(car.speed); car.speed *= 0.2; }

  carRoot.position.set(car.pos.x, 0, car.pos.z);
  carRoot.rotation.y = car.heading;
  car.acc = car.acc === undefined ? 0 : car.acc;
  const inst = (car.speed - (car.prevSpeed === undefined ? car.speed : car.prevSpeed)) / Math.max(dt, 1e-3);
  car.prevSpeed = car.speed;
  car.acc += (inst - car.acc) * Math.min(1, dt * 6);
  carBody.rotation.z = -car.steer * (0.022 + 0.040 * Math.min(1, Math.abs(car.speed) / 30));
  carBody.rotation.x = Math.max(-0.05, Math.min(0.05, -car.acc * 0.0038));
  const spin = car.speed * dt / 0.34;
  for (const w of wheels) w.rotation.x += spin;

  // camera chase
  const r = Math.min(1, Math.abs(car.speed) / 38);
  const camDist = 9.4 + 1.7 * r, camH = 3.8 + 0.55 * r;
  const cx = car.pos.x - fx * camDist - Math.cos(car.heading) * car.steer * 0.5;
  const cz = car.pos.z - fz * camDist + Math.sin(car.heading) * car.steer * 0.5;
  camera.position.lerp(new THREE.Vector3(cx, camH, cz), Math.min(1, dt * 5));
  camera.lookAt(car.pos.x + fx * (8 + 3 * r), 1.35, car.pos.z + fz * (8 + 3 * r));
  const fovT = 62 + 11 * r;
  if (Math.abs(camera.fov - fovT) > 0.05) { camera.fov += (fovT - camera.fov) * Math.min(1, dt * 4); camera.updateProjectionMatrix(); }

  // LOW afternoon sun. A light at 78 degrees drops every shadow under its own
  // building, which is why the asphalt read as flat. Rake it across the street
  // instead: fixed bearing, elevation driven by the day cycle.
  // bearing 58% across the street / 81% along it: the shadow edges have to land
  // ON the asphalt, not hide behind the buildings that cast them
  // 38-48 degrees with 45% of the bearing across the street: measured live, this
  // is where the shadow edge lands INSIDE the carriageway. Lower than ~35 and the
  // whole road sits in one flat shadow with no visible edge at all.
  const sunE = (38 + 10 * DAYNIGHT.f) * Math.PI / 180, sunR = 300;
  sun.position.set(car.pos.x - Math.cos(sunE) * sunR * 0.45,
                   Math.sin(sunE) * sunR,
                   car.pos.z + Math.cos(sunE) * sunR * 0.89);
  sun.target.position.set(car.pos.x, 0, car.pos.z);

  // gearbox: the engine note climbs through each gear and drops at the shift.
  // Acceleration is untouched - this only drives rpm (sound) and the HUD.
  const asp = Math.abs(car.speed);
  if (car.gear === undefined) { car.gear = 1; car.rpm = 820; }
  if (car.gear < GEAR_TOP.length && asp > GEAR_TOP[car.gear - 1] * 0.97) car.gear++;
  else if (car.gear > 1 && asp < GEAR_TOP[car.gear - 2] * 0.68) car.gear--;
  const gLo = car.gear === 1 ? 0 : GEAR_TOP[car.gear - 2] * 0.68;
  const gHi = GEAR_TOP[car.gear - 1];
  const gt = Math.max(0, Math.min(1, (asp - gLo) / Math.max(1, gHi - gLo)));
  let rpmT = 820 + gt * 5580;
  if (gas && asp < 1.2) rpmT = 820 + 1500 + Math.sin(performance.now() / 90) * 120;   // blip at a standstill
  car.rpm += (rpmT - car.rpm) * Math.min(1, dt * 9);
  car.braking = brake && car.speed > 0.5;

  const kmh = Math.max(0, Math.round(car.speed * 3.6));
  const sv = document.getElementById('speedVal');
  if (sv) sv.textContent = kmh;
  window.__carState = { x: car.pos.x, z: car.pos.z, heading: car.heading, speed: car.speed, kmh };
}

// ============ SAVE (money + upgrades survive a reload) ============
const SAVE_KEY = 'cairoRush.s23.save1';
function loadSave() { try { return JSON.parse(localStorage.getItem(SAVE_KEY) || '{}') || {}; } catch (e) { return {}; } }
function writeSave(patch) { try { const s = loadSave(); Object.assign(s, patch); localStorage.setItem(SAVE_KEY, JSON.stringify(s)); } catch (e) {} }

// ============ RIDES: pickup / dropoff / money (stage 4) ============
const MISSIONS = (() => {
  const GREEN = 0x35e0a0, AMBER = 0xffc046;
  const group = new THREE.Group(); scene.add(group);
  const ringMat = new THREE.MeshBasicMaterial({ color: GREEN, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(2.1, 2.7, 40), ringMat);
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.18; group.add(ring);
  // soft light shaft: fades out at both ends so it never reads as a flat green slab
  const beamTex = (() => {
    const [c, g] = cnv(8, 128);
    const gr = g.createLinearGradient(0, 0, 0, 128);
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(0.35, 'rgba(255,255,255,0.75)');
    gr.addColorStop(0.8, 'rgba(255,255,255,0.35)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 8, 128);
    return tex(c);
  })();
  const beamMat = new THREE.MeshBasicMaterial({
    color: GREEN, map: beamTex, transparent: true, opacity: 0.22, side: THREE.DoubleSide,
    depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.3, 7, 20, 1, true), beamMat);
  beam.position.y = 3.5; group.add(beam);
  // no floating arrow: the pickup reads from the ground ring plus a soft beam
  group.visible = false;

  // ---- HUD ----
  const hud = document.getElementById('hud');
  const moneyEl = document.createElement('div');
  moneyEl.id = 'moneyBox';
  moneyEl.style.cssText = 'position:fixed;top:44px;left:12px;background:rgba(8,12,20,.84);border:1px solid rgba(120,255,170,.28);border-radius:14px;padding:6px 12px;font-variant-numeric:tabular-nums;color:#c9ffe4';
  moneyEl.innerHTML = '<span id="moneyVal" style="font-size:24px;font-weight:700">0</span> <small style="opacity:.75;font-size:12px">جنيه</small>';
  if (hud) hud.appendChild(moneyEl);
  const banner = document.createElement('div');
  banner.id = 'navBanner';
  banner.style.cssText = 'position:fixed;top:64px;left:0;right:0;display:flex;justify-content:center;pointer-events:none;color:#eaf2ff;font:600 15px system-ui;text-shadow:0 2px 8px #000a';
  banner.innerHTML = '<div style="display:flex;align-items:center;gap:8px;background:rgba(8,12,20,.6);border:1px solid rgba(120,200,255,.22);border-radius:12px;padding:7px 14px"><span id="navArrow" style="display:inline-block;font-size:15px;color:#7ef0c0;transition:transform .12s linear">▲</span><span id="objective"></span></div>';
  document.body.appendChild(banner);
  const objEl = document.getElementById('objective');
  // shift goal + progress
  const goalWrap = document.createElement('div');
  goalWrap.id = 'goalWrap';
  goalWrap.style.cssText = 'position:fixed;top:104px;left:0;right:0;display:flex;justify-content:center;pointer-events:none;color:#dbe9ff;font:600 12px system-ui';
  goalWrap.innerHTML = '<div style="background:rgba(8,12,20,.55);border:1px solid rgba(120,200,255,.2);border-radius:10px;padding:5px 12px;min-width:190px;text-align:center"><div id="goalTxt"></div><div style="height:4px;border-radius:3px;background:rgba(255,255,255,.16);margin-top:5px;overflow:hidden"><div id="goalBar" style="height:100%;width:0%;background:linear-gradient(90deg,#35e0a0,#7ef0c0)"></div></div></div>';
  document.body.appendChild(goalWrap);

  const st = { state: 'pickup', money: 0, trips: 0, shift: 1, goal: 500, target: new THREE.Vector3(), fare: 0, dist: 0, cool: 0, toast: 0 };
  {
    const sv = loadSave();
    if (typeof sv.money === 'number') st.money = Math.max(0, Math.round(sv.money));
    if (typeof sv.trips === 'number') st.trips = Math.max(0, Math.round(sv.trips));
    if (typeof sv.shift === 'number') st.shift = Math.max(1, Math.round(sv.shift));
    if (typeof sv.goal === 'number') st.goal = Math.max(50, Math.round(sv.goal));
  }
  let lastTxt = '';

  function placeAhead(minD, maxD) {
    const d = minD + Math.random() * (maxD - minD);
    const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
    let px = car.pos.x + fx * d, pz = car.pos.z + fz * d;
    const sx = Math.round(px / CFG.blockX) * CFG.blockX;
    const sz = Math.round(pz / CFG.blockZ) * CFG.blockZ;
    const side = Math.random() < 0.5 ? -1 : 1;
    if (Math.abs(px - sx) < Math.abs(pz - sz)) px = sx + side * (HALF + 1.4);
    else pz = sz + side * (HALF + 1.4);
    return new THREE.Vector3(px, 0, pz);
  }

  function newTarget(state) {
    const t = placeAhead(state === 'pickup' ? 55 : 110, state === 'pickup' ? 110 : 210);
    st.target.copy(t);
    st.dist = Math.hypot(t.x - car.pos.x, t.z - car.pos.z);
    st.fare = Math.round(12 + st.dist * 0.28);
    group.position.set(t.x, 0, t.z);
    group.visible = true;
    const col = state === 'pickup' ? GREEN : AMBER;
    ringMat.color.setHex(col); beamMat.color.setHex(col);
    st.state = state;
  }

  function hud_text() {
    if (st.state === 'pickup') return 'راكب مستني — ' + Math.round(st.dist) + ' م';
    if (st.state === 'dropoff') return 'وصّل الراكب — ' + Math.round(st.dist) + ' م · ' + st.fare + ' جنيه';
    return 'خلصت';
  }

  function update(dt, t) {
    const mv = document.getElementById('moneyVal');
    if (mv) mv.textContent = String(st.money);
    const gt = document.getElementById('goalTxt'), gb = document.getElementById('goalBar');
    if (gt) gt.textContent = 'الوردية ' + st.shift + ' · ' + st.money + ' / ' + st.goal + ' جنيه';
    if (gb) gb.style.width = Math.min(100, (st.money / st.goal) * 100).toFixed(1) + '%';
    if (st.state === 'done') return;
    if (!group.visible) newTarget('pickup');
    const dx = st.target.x - car.pos.x, dz = st.target.z - car.pos.z;
    st.dist = Math.hypot(dx, dz);
    group.rotation.y += dt * 0.6;
    const pulse = 1 + Math.sin(t * 3.1) * 0.06;
    ring.scale.set(pulse, pulse, pulse);
    const na = document.getElementById('navArrow');
    if (na) {
      let rel = Math.atan2(dx, dz) - car.heading;            // 0 = straight ahead
      while (rel > Math.PI) rel -= Math.PI * 2;
      while (rel < -Math.PI) rel += Math.PI * 2;
      na.style.transform = 'rotate(' + (rel * 180 / Math.PI).toFixed(0) + 'deg)';
    }

    if (st.toast > 0) { st.toast -= dt; if (st.toast <= 0 && objEl) objEl.style.color = '#eaf2ff'; }

    if (st.dist < 5.0 && Math.abs(car.speed) < 14) {
      if (st.state === 'pickup') {
        st.trips++;
        newTarget('dropoff');
        if (objEl) { objEl.textContent = 'الراكب ركب ✓'; objEl.style.color = '#8effc4'; st.toast = 1.6; }
        return;
      } else {
        st.money += st.fare;
        const earned = st.fare;
        writeSave({ money: st.money, trips: st.trips, shift: st.shift, goal: st.goal });
        if (objEl) { objEl.textContent = '+' + earned + ' جنيه'; objEl.style.color = '#8effc4'; st.toast = 1.8; }
        if (st.money >= st.goal) {
          st.shift++; st.goal = Math.round(st.goal * 1.8);
          if (objEl) { objEl.textContent = 'خلصت الوردية ' + (st.shift - 1) + ' 🎉'; objEl.style.color = '#ffe9a8'; st.toast = 3.0; }
        }
        newTarget('pickup');
        return;
      }
    }
    const txt = hud_text();
    if (txt !== lastTxt) { lastTxt = txt; if (objEl && st.toast <= 0) objEl.textContent = txt; }
    else if (st.toast <= 0 && objEl && objEl.textContent !== txt) objEl.textContent = txt;
  }

  function spend(n) { if (st.money < n) return false; st.money -= n; return true; }
  return { update, spend, get money() { return st.money; }, get trips() { return st.trips; }, st };
})();

// ============ UPGRADES (stage 4) ============
const UPGR = (() => {
  const items = {
    engine: { name: 'موتور', desc: 'سرعة وتسارع', lvl: 1, cost: 140, max: 5 },
    brakes: { name: 'فرامل', desc: 'مسافة وقوف أقصر', lvl: 1, cost: 110, max: 5 },
    tyres:  { name: 'كاوتش', desc: 'ثبات في الملفات', lvl: 1, cost: 90, max: 5 }
  };
  const keys = ['engine', 'brakes', 'tyres'];
  {
    const sv = loadSave(), u = sv.upgr || {};
    for (const k of keys) {
      const it = items[k], got = u[k];
      if (!got) continue;
      if (typeof got.lvl === 'number') it.lvl = Math.min(it.max, Math.max(1, Math.round(got.lvl)));
      if (typeof got.cost === 'number') it.cost = Math.max(10, Math.round(got.cost));
    }
  }
  const saveUpgr = () => { const u = {}; for (const k of keys) u[k] = { lvl: items[k].lvl, cost: items[k].cost }; writeSave({ upgr: u }); };
  const mul = (k) => 1 + (items[k].lvl - 1) * 0.12;

  const btn = document.createElement('button');
  btn.id = 'upgBtn';
  btn.textContent = 'ترقيات';
  btn.style.cssText = 'position:fixed;top:92px;left:12px;z-index:9;border:1px solid rgba(120,200,255,.35);background:rgba(10,16,26,.62);color:#dff;border-radius:12px;padding:7px 12px;font:600 13px system-ui';
  document.body.appendChild(btn);

  const panel = document.createElement('div');
  panel.style.cssText = 'position:fixed;inset:0;display:none;align-items:center;justify-content:center;background:rgba(4,8,14,.6);z-index:15;padding:16px';
  const card = document.createElement('div');
  card.style.cssText = 'width:100%;max-width:360px;background:#0e1724;border:1px solid rgba(120,200,255,.28);border-radius:16px;padding:14px;color:#eaf2ff;font:14px system-ui';
  card.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><b>الترقيات</b><span id="upgMoney" style="opacity:.8;font-size:13px"></span></div>';
  const list = document.createElement('div');
  card.appendChild(list);
  const close = document.createElement('button');
  close.textContent = 'قفل';
  close.style.cssText = 'width:100%;margin-top:10px;padding:10px;border-radius:12px;border:1px solid rgba(120,200,255,.3);background:rgba(20,30,45,.9);color:#dff;font:600 14px system-ui';
  card.appendChild(close);
  panel.appendChild(card);
  document.body.appendChild(panel);

  const rows = {};
  for (const k of keys) {
    const it = items[k];
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 0;border-top:1px solid rgba(255,255,255,.07)';
    row.innerHTML = '<div><div style="font-weight:600">' + it.name + '</div><div style="opacity:.6;font-size:12px">' + it.desc + '</div></div>' +
      '<div style="display:flex;align-items:center;gap:8px"><span class="dots" style="letter-spacing:2px;color:#7ef0c0"></span><button class="buy" style="border:0;border-radius:10px;padding:8px 12px;font:700 13px system-ui;background:#35e0a0;color:#04121f"></button></div>';
    list.appendChild(row);
    rows[k] = { row, dots: row.querySelector('.dots'), buy: row.querySelector('.buy') };
    rows[k].buy.addEventListener('click', () => {
      const cost = items[k].cost;
      if (items[k].lvl >= items[k].max) return;
      if (!MISSIONS.spend(cost)) return;
      items[k].lvl++;
      items[k].cost = Math.round(items[k].cost * 1.7);
      saveUpgr(); writeSave({ money: MISSIONS.money });
      refresh();
    });
  }

  function refresh() {
    const money = MISSIONS.money;
    const mEl = document.getElementById('upgMoney');
    if (mEl) mEl.textContent = money + ' جنيه';
    for (const k of keys) {
      const it = items[k], r = rows[k];
      r.dots.textContent = '●'.repeat(it.lvl) + '○'.repeat(it.max - it.lvl);
      if (it.lvl >= it.max) { r.buy.textContent = 'تمام'; r.buy.style.background = '#2a3a4e'; r.buy.style.color = '#9fb6cc'; }
      else {
        r.buy.textContent = it.cost + ' جنيه';
        const ok = money >= it.cost;
        r.buy.style.background = ok ? '#35e0a0' : '#2a3a4e';
        r.buy.style.color = ok ? '#04121f' : '#9fb6cc';
      }
    }
  }
  btn.addEventListener('click', () => { refresh(); panel.style.display = 'flex'; });
  close.addEventListener('click', () => { panel.style.display = 'none'; });
  panel.addEventListener('click', (e) => { if (e.target === panel) panel.style.display = 'none'; });

  return { mul, items, refresh, get open() { return panel.style.display === 'flex'; } };
})();

// ---------- narrow-screen layout (A13: 360x800 CSS px) ----------------------
(() => {
  const st = document.createElement('style');
  st.textContent = `
    @media (max-width: 480px) {
      /* speed box to the far right, money chip to the far left, nothing overlaps */
      #hud { justify-content: flex-start !important; padding: 0 10px !important; }
      #moneyBox { top: 4px !important; left: 6px !important; padding: 4px 9px !important; }
      #moneyVal { font-size: 19px !important; }
      #upgBtn  { top: 40px !important; left: 6px !important; padding: 5px 9px !important; font-size: 12px !important; }
      #muteBtn { top: 40px !important; left: 84px !important; padding: 5px 9px !important; font-size: 12px !important; }
      #navBanner { top: 80px !important; font-size: 15px !important; }
      #goalWrap { top: 126px !important; }
      #fps { top: auto !important; bottom: 122px !important; left: 10px !important; right: auto !important; font-size: 10px !important; opacity: .55 !important; }
    }`;
  document.head.appendChild(st);
})();

// ---------- loop -----------------------------------------------------------
let last = performance.now();
let acc = 0, frames = 0, fps = 0;
let qLevel = TIER.level, qTimer = 0, qForced = false;
// ?shadows=1 freezes the ladder (test only); ?q=N pins a specific level.
const SHADOW_TEST = (() => { try { return new URLSearchParams(location.search).get('shadows') === '1'; } catch (e) { return false; } })();
const Q_FORCE = (() => {
  try { const v = new URLSearchParams(location.search).get('q'); return v === null ? null : Math.max(0, Math.min(3, parseInt(v, 10) || 0)); }
  catch (e) { return null; }
})();
// The shadow gets CHEAPER on a weak phone, it never switches itself off: a
// player who cannot tell why the street went flat is worse than a softer shadow.
// 2048 over 236 m -> 1024 over 236 m -> 1024 over 104 m -> 512 over 104 m.
function applyShadowStep(n) {
  n = Math.max(0, Math.min(SHADOW_STEPS.length - 1, n));
  if (n === shadowStep) return;
  shadowStep = n;
  const st = SHADOW_STEPS[n];
  sun.shadow.mapSize.set(st.size, st.size);
  if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  const c = sun.shadow.camera;
  c.left = -st.sh; c.right = st.sh; c.top = st.sh; c.bottom = -st.sh;
  c.updateProjectionMatrix();
}
function adaptQuality(dt, f) {
  if (SHADOW_TEST) return;
  if (Q_FORCE !== null) { if (!qForced) { qForced = true; qLevel = Q_FORCE; renderer.setPixelRatio(Math.min(devicePixelRatio || 1, Q_FORCE >= 2 ? 1 : TIER_CFG.pr)); applyShadowStep(Q_FORCE >= 2 ? 2 : Q_FORCE); } return; }
  qTimer += dt;
  if (qTimer < 1.6 || qLevel >= 3) return;
  qTimer = 0;
  if (f >= 30) return;
  qLevel++;
  if (qLevel === 1) renderer.setPixelRatio(1);
  else if (qLevel === 2) applyShadowStep(1);
  else applyShadowStep(2);
}

// ---------- working traffic lights (instanced: 5 draw calls total)
const TL = (() => {
  const R = 235;
  const xs = [], zs = [];
  for (let ix = -Math.ceil(R / CFG.blockX); ix <= Math.ceil(R / CFG.blockX); ix++) {
    const x = ix * CFG.blockX; if (Math.abs(x) <= R) xs.push(x);
  }
  for (let iz = -Math.ceil(R / CFG.blockZ); iz <= Math.ceil(R / CFG.blockZ); iz++) {
    const z = iz * CFG.blockZ; if (Math.abs(z) <= R) zs.push(z);
  }
  const spots = [];
  for (const x of xs) for (const z of zs) {
    if (x === 0 && z === 0) continue;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) spots.push({ x: x + sx * (HALF + 1.5), z: z + sz * (HALF + 1.5), sx, sz });
  }
  const n = spots.length;
  const poleG = new THREE.CylinderGeometry(0.075, 0.09, 3.1, 6);
  const poleM = new THREE.MeshStandardMaterial({ color: 0x2b2f33, roughness: 0.8, metalness: 0.2 });
  const poles = new THREE.InstancedMesh(poleG, poleM, n);
  const headG = new THREE.BoxGeometry(0.34, 0.92, 0.26);
  const headM = new THREE.MeshStandardMaterial({ color: 0x14181b, roughness: 0.9 });
  const heads = new THREE.InstancedMesh(headG, headM, n);
  const lampG = new THREE.BoxGeometry(0.20, 0.20, 0.05);
  const lampM = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const lamps = new THREE.InstancedMesh(lampG, lampM, n * 3);
  lamps.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3 * 3), 3);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  spots.forEach((sp, i) => {
    v.set(sp.x, 1.55, sp.z); q.identity(); m.compose(v, q, one); poles.setMatrixAt(i, m);
    const face = Math.atan2(-sp.sx, -sp.sz);
    v.set(sp.x, 3.05, sp.z); q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), face); m.compose(v, q, one); heads.setMatrixAt(i, m);
    for (let k = 0; k < 3; k++) {
      const ly = 3.05 + 0.30 - k * 0.30;
      const off = new THREE.Vector3(0, 0, 0.145).applyQuaternion(q);
      v.set(sp.x + off.x, ly, sp.z + off.z); m.compose(v, q, one); lamps.setMatrixAt(i * 3 + k, m);
    }
    sp.axis = (sp.sx * sp.sz > 0) ? 0 : 1;   // 0 = controls x traffic
  });
  poles.instanceMatrix.needsUpdate = true; heads.instanceMatrix.needsUpdate = true; lamps.instanceMatrix.needsUpdate = true;
  scene.add(poles, heads, lamps);
  const DARK = { r: new THREE.Color(0x3a0d0d), y: new THREE.Color(0x3a300d), g: new THREE.Color(0x0d3a1a) };
  const LIT = { r: new THREE.Color(0xff2a1a), y: new THREE.Color(0xffc21a), g: new THREE.Color(0x22e04a) };
  let t = 0;
  const ph = { x: 'g', z: 'r' };
  return {
    state() { return ph; },
    update(dt) {
      t = (t + dt) % 26;
      const xGreen = t < 10, xYellow = t >= 10 && t < 12;
      const zGreen = t >= 13 && t < 23, zYellow = t >= 23;
      ph.x = xGreen ? 'g' : (xYellow ? 'y' : 'r');
      ph.z = zGreen ? 'g' : (zYellow ? 'y' : 'r');
      spots.forEach((sp, i) => {
        const green = sp.axis === 0 ? xGreen : zGreen;
        const yellow = sp.axis === 0 ? xYellow : zYellow;
        const red = !green && !yellow;
        const c0 = red ? LIT.r : DARK.r, c1 = yellow ? LIT.y : DARK.y, c2 = green ? LIT.g : DARK.g;
        lamps.setColorAt(i * 3 + 0, c0);
        lamps.setColorAt(i * 3 + 1, c1);
        lamps.setColorAt(i * 3 + 2, c2);
      });
      lamps.instanceColor.needsUpdate = true;
    },
  };
})();


// ---------- pedestrians: low-poly humans, 2 LODs, walking the pavements
const PEDS = (() => {
  const N = 0;   // pedestrians stay off until they read as people at arm's length
  const SKIN = [0xc99a72, 0xb07b52, 0x8a5a38, 0xd9b08c, 0xa8703f, 0xe0bb96];
  const SHIRT = [0x2f4a6b, 0x6b2f3a, 0x454b55, 0x8a7a5a, 0x1f5c4a, 0x7a4a8a, 0xd8d2c4, 0x33383f,
    0xa8562f, 0x30506b, 0xb8c4d0, 0x5b6b7a, 0xe2e6ea, 0x7d3b2f, 0x2b3f2f, 0x9aa7b4];
  const TROUSER = [0x2a2f38, 0x3a3f47, 0x4a4438, 0x22262c, 0x55504a, 0x2d3a4a];

  // build one flat-shaded geometry out of tapered boxes: [cx,cy,cz,w,h,d,taperTop]
  function boxesGeo(list) {
    const pos = [], nor = [];
    const tri = (a, b, c, cx, cy, cz) => {
      let ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      let vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      const mx = (a[0] + b[0] + c[0]) / 3 - cx, my = (a[1] + b[1] + c[1]) / 3 - cy, mz = (a[2] + b[2] + c[2]) / 3 - cz;
      if (nx * mx + ny * my + nz * mz < 0) { const t = b; b = c; c = t; nx = -nx; ny = -ny; nz = -nz; }
      for (const q of [a, b, c]) { pos.push(q[0], q[1], q[2]); nor.push(nx, ny, nz); }
    };
    for (const bx of list) {
      const cx = bx[0], cy = bx[1], cz = bx[2], w = bx[3], h = bx[4], d = bx[5];
      const k = bx[6] === undefined ? 1 : bx[6];
      const hw = w / 2, hh = h / 2, hd = d / 2, tw = hw * k, td = hd * k;
      const b = [[cx - hw, cy - hh, cz - hd], [cx + hw, cy - hh, cz - hd], [cx + hw, cy - hh, cz + hd], [cx - hw, cy - hh, cz + hd]];
      const t = [[cx - tw, cy + hh, cz - td], [cx + tw, cy + hh, cz - td], [cx + tw, cy + hh, cz + td], [cx - tw, cy + hh, cz + td]];
      tri(b[0], b[1], t[1], cx, cy, cz); tri(b[0], t[1], t[0], cx, cy, cz);
      tri(b[1], b[2], t[2], cx, cy, cz); tri(b[1], t[2], t[1], cx, cy, cz);
      tri(b[2], b[3], t[3], cx, cy, cz); tri(b[2], t[3], t[2], cx, cy, cz);
      tri(b[3], b[0], t[0], cx, cy, cz); tri(b[3], t[0], t[3], cx, cy, cz);
      tri(t[0], t[1], t[2], cx, cy, cz); tri(t[0], t[2], t[3], cx, cy, cz);
      tri(b[3], b[2], b[1], cx, cy, cz); tri(b[3], b[1], b[0], cx, cy, cz);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.computeBoundingSphere();
    return g;
  }

  // stylised silhouette that still reads as a person at 40 m:
  // small head on a narrow neck, chest that tapers to the waist, two separate legs
  const bodyGeo = boxesGeo([
    [0, 0.86, 0, 0.29, 0.14, 0.20],          // hips
    [0, 1.13, 0, 0.28, 0.44, 0.215, 1.55],   // chest: 0.28 at the waist -> 0.43 at the shoulders
    [0, 1.36, 0, 0.43, 0.05, 0.23],          // shoulder line
  ]);
  const headGeo = boxesGeo([                  // neck + head, both skin
    [0, 1.45, 0, 0.072, 0.16, 0.072],
    [0, 1.63, 0, 0.20, 0.22, 0.195, 0.9],
  ]);
  const armGeo = boxesGeo([                   // origin at the shoulder
    [0, -0.23, 0, 0.062, 0.46, 0.09],
    [0, -0.48, 0.01, 0.058, 0.09, 0.10],
  ]);
  const legGeo = boxesGeo([                   // origin at the hip
    [0, -0.40, 0, 0.125, 0.80, 0.14],
    [0, -0.775, 0.045, 0.12, 0.08, 0.24],
  ]);
  const farGeo = boxesGeo([                   // one piece past 40 m
    [0, 0.40, 0, 0.30, 0.80, 0.15],
    [0, 1.12, 0, 0.30, 0.50, 0.22, 1.4],
    [0, 1.45, 0, 0.075, 0.16, 0.075],
    [0, 1.63, 0, 0.20, 0.22, 0.195, 0.9],
  ]);

  const mat = (o) => new THREE.MeshStandardMaterial(Object.assign({ roughness: 0.82, metalness: 0.0 }, o));
  const bodies = new THREE.InstancedMesh(bodyGeo, mat({}), N);
  const heads = new THREE.InstancedMesh(headGeo, mat({ roughness: 0.7 }), N);
  const arms = new THREE.InstancedMesh(armGeo, mat({ roughness: 0.7 }), N * 2);
  const legs = new THREE.InstancedMesh(legGeo, mat({ roughness: 0.85 }), N * 2);
  const far = new THREE.InstancedMesh(farGeo, mat({}), N);
  for (const mm of [bodies, heads, arms, legs, far]) {
    mm.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(mm.count * 3), 3);
    mm.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mm.frustumCulled = false;
  }
  bodies.castShadow = true; bodies.receiveShadow = true;
  heads.castShadow = false; arms.castShadow = false; legs.castShadow = false; far.castShadow = false;
  scene.add(bodies, heads, arms, legs, far);

  const peds = [];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), qs = new THREE.Quaternion(), ql = new THREE.Quaternion();
  const v = new THREE.Vector3(), sc = new THREE.Vector3();
  const yA = new THREE.Vector3(0, 1, 0), xA = new THREE.Vector3(1, 0, 0);
  const c = new THREE.Color();
  const pick = (arr) => arr[(rnd() * arr.length) | 0];

  function respawn(pd, px, pz, buddy) {
    if (buddy) {
      pd.onZ = buddy.onZ; pd.line = buddy.line; pd.side = buddy.side; pd.dir = buddy.dir;
      pd.t = buddy.t + (rnd() - 0.5) * 2.4;
    } else {
      const onZ = rnd() < 0.45;
      const pitch = onZ ? CFG.blockX : CFG.blockZ;
      const near = onZ ? px : pz;
      const alongP = onZ ? pz : px;
      const line = Math.round((near + (rnd() - 0.5) * 320) / pitch) * pitch;
      pd.onZ = onZ; pd.line = line; pd.side = rnd() < 0.5 ? 1 : -1;
      pd.dir = rnd() < 0.5 ? 1 : -1;
      pd.t = alongP + (rnd() - 0.5) * 170;
    }
    // never stand in the roadway: keep clear of the junctions
    const cp = pd.onZ ? CFG.blockZ : CFG.blockX;
    const j = Math.round(pd.t / cp) * cp;
    if (Math.abs(pd.t - j) < 7) pd.t = j + (pd.t >= j ? 7 : -7) + (rnd() - 0.5) * 4;
    pd.wait = rnd() < 0.12;
    pd.speed = pd.wait ? 0 : 0.85 + rnd() * 0.85;
    pd.phase = rnd() * 6.28;
    pd.sy = 0.90 + rnd() * 0.20;               // height
    pd.sx = 0.88 + rnd() * 0.26;               // build
    pd.shirt = new THREE.Color(pick(SHIRT));
    pd.skin = new THREE.Color(pick(SKIN));
    pd.trouser = new THREE.Color(pick(TROUSER));
  }
  for (let i = 0; i < N; i++) {
    const pd = {};
    respawn(pd, 0, 0);
    peds.push(pd);
  }
  // a third of the crowd moves in pairs and small groups
  for (let i = 0; i < N; i++) if (rnd() < 0.34) respawn(peds[i], 0, 0, peds[(rnd() * N) | 0]);

  const setCol = (mesh, idx, col) => { mesh.instanceColor.setXYZ(idx, col.r, col.g, col.b); };

  return {
    peds,
    update(dt, px, pz) {
      const L = TL.state();
      let nNear = 0, nFar = 0;
      for (let i = 0; i < N; i++) {
        const pd = peds[i];
        const cp = pd.onZ ? CFG.blockZ : CFG.blockX;
        const nextC = pd.dir > 0
          ? Math.ceil((pd.t + 0.001) / cp) * cp
          : Math.floor((pd.t - 0.001) / cp) * cp;
        const dC = (nextC - pd.t) * pd.dir;
        const crossLight = pd.onZ ? L.x : L.z;
        const hold = dC > 0 && dC < 2.4 && crossLight !== 'r';
        if (!pd.wait && !hold) pd.t += pd.dir * pd.speed * dt;
        const off = pd.side * (HALF + 0.85);
        const x = pd.onZ ? pd.line + off : pd.t;
        const z = pd.onZ ? pd.t : pd.line + off;
        const dx = x - px, dz = z - pz;
        const d2 = dx * dx + dz * dz;
        if (d2 > 190 * 190) { respawn(pd, px, pz); continue; }
        const still = pd.wait || hold;
        const bob = still ? 0 : Math.abs(Math.sin((pd.t * 3.4) + pd.phase)) * 0.028;
        const rotY = still
          ? (pd.onZ ? (pd.side > 0 ? -Math.PI / 2 : Math.PI / 2) : (pd.side > 0 ? Math.PI : 0))
          : (pd.onZ ? (pd.dir > 0 ? 0 : Math.PI) : (pd.dir > 0 ? Math.PI / 2 : -Math.PI / 2));
        q.setFromAxisAngle(yA, rotY);
        const sy = pd.sy, sx = pd.sx;
        const sw = still ? 0 : Math.sin((pd.t * 3.6) + pd.phase);
        if (d2 < 1600) {                      // full detail inside 40 m
          sc.set(sx, sy, sx);
          v.set(x, CURB_H + bob, z); m.compose(v, q, sc);
          bodies.setMatrixAt(nNear, m); setCol(bodies, nNear, pd.shirt);
          heads.setMatrixAt(nNear, m); setCol(heads, nNear, pd.skin);
          const hipY = CURB_H + 0.80 * sy + bob, shY = CURB_H + 1.34 * sy + bob;
          for (let k = 0; k < 2; k++) {
            const sd = k ? 1 : -1;
            // legs swing from the hip
            qs.setFromAxisAngle(xA, sw * 0.55 * sd);
            ql.copy(q).multiply(qs);
            v.set(x + Math.cos(rotY) * 0.085 * sx * sd, hipY, z - Math.sin(rotY) * 0.085 * sx * sd);
            m.compose(v, ql, sc); legs.setMatrixAt(nNear * 2 + k, m); setCol(legs, nNear * 2 + k, pd.trouser);
            // arms swing opposite the legs
            qs.setFromAxisAngle(xA, -sw * 0.42 * sd);
            ql.copy(q).multiply(qs);
            v.set(x + Math.cos(rotY) * 0.205 * sx * sd, shY, z - Math.sin(rotY) * 0.205 * sx * sd);
            m.compose(v, ql, sc); arms.setMatrixAt(nNear * 2 + k, m); setCol(arms, nNear * 2 + k, pd.shirt);
          }
          nNear++;
        } else {                              // silhouette only past 40 m
          sc.set(sx, sy, sx);
          v.set(x, CURB_H + bob, z); m.compose(v, q, sc);
          far.setMatrixAt(nFar, m); setCol(far, nFar, pd.shirt);
          nFar++;
        }
      }
      bodies.count = nNear; heads.count = nNear; arms.count = nNear * 2; legs.count = nNear * 2; far.count = nFar;
      bodies.instanceMatrix.needsUpdate = true; heads.instanceMatrix.needsUpdate = true;
      arms.instanceMatrix.needsUpdate = true; legs.instanceMatrix.needsUpdate = true;
      far.instanceMatrix.needsUpdate = true;
      bodies.instanceColor.needsUpdate = true; heads.instanceColor.needsUpdate = true;
      arms.instanceColor.needsUpdate = true; legs.instanceColor.needsUpdate = true;
      far.instanceColor.needsUpdate = true;
    },
  };
})();


// ---------- slow day/night cycle (8 min); starts exactly on the approved daytime look
const DAYNIGHT = (() => {
  const CYCLE = 480;
  let t = 0;
  const dayTop = new THREE.Color(0x3f7fbf), dayBot = new THREE.Color(0xf0cfa8), dayFog = new THREE.Color(0xdcc0a4);
  const duskTop = new THREE.Color(0x2a3d63), duskBot = new THREE.Color(0xe08a4a), duskFog = new THREE.Color(0xc08a68);
  const nightTop = new THREE.Color(0x050a18), nightBot = new THREE.Color(0x14203a), nightFog = new THREE.Color(0x0e1626);
  const daySun = new THREE.Color(0xffe8c8), duskSun = new THREE.Color(0xff9a55), nightSun = new THREE.Color(0x3a4f7a);
  const c1 = new THREE.Color(), c2 = new THREE.Color();
  const api = { elev: 1, side: 1, f: 1 };
  api.update = (dt) => {
    t = (t + dt) % CYCLE;
    const f = 0.5 + 0.5 * Math.cos((t / CYCLE) * Math.PI * 2);
    const dusk = Math.max(0, 1 - Math.abs(f - 0.45) * 3.2);
    api.f = f; api.elev = 0.35 + 0.65 * f; api.side = 0.5 + 0.5 * f;
    sun.intensity = 0.22 + 1.88 * f;
    c1.copy(nightSun).lerp(daySun, f);
    sun.color.copy(c1).lerp(duskSun, dusk * 0.75);
    hemi.intensity = 0.22 + 1.63 * f;
    c1.copy(nightTop).lerp(dayTop, f); skyMat.uniforms.top.value.copy(c1).lerp(duskTop, dusk * 0.6);
    c1.copy(nightFog).lerp(dayFog, f); scene.fog.color.copy(c1).lerp(duskFog, dusk * 0.7);
    // the sky meets the ground at exactly the fog colour, so no seam at the horizon
    skyMat.uniforms.bot.value.copy(scene.fog.color);
    skylineMat.color.copy(scene.fog.color).multiplyScalar(0.90);
    skyMat.uniforms.sunDir.value.copy(sun.position).normalize();
    skyMat.uniforms.sunCol.value.copy(sun.color);
    skyMat.uniforms.sunAmt.value = 0.25 + 0.75 * f;
  };
  return api;
})();

function tick(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  updateCar(dt);
  lodUpdate(dt, car.pos.x, car.pos.z);
  updateTraffic(dt);
  TL.update(dt);
  PEDS.update(dt, car.pos.x, car.pos.z);
  DAYNIGHT.update(dt);
  LAMPS.update(DAYNIGHT.f);
  updateHeadlights();
  AUDIO.update(dt, car.speed, car.rpm, car.braking, 0);
  MISSIONS.update(dt, now / 1000);
  renderer.render(scene, camera);
  acc += dt; frames++;
  if (acc > 0.5) { fps = frames / acc; acc = 0; frames = 0; const f = document.getElementById('fps'); if (f) f.textContent = Math.round(fps) + ' fps'; adaptQuality(0.5, fps); }
  requestAnimationFrame(tick);
}

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ============ AUDIO (WebAudio, unlocked on the first tap) ============
const AUDIO = (() => {
  // recorded CC0 material only: no oscillators, no synthesised tones.
  //   s23-a-engine.mp3  "Engine idle loop 1" by RichieMcMullen, CC0 1.0 (sample.cloud)
  //   s23-a-rev.mp3     "Car motor revving", CC0 1.0 (sample.cloud)
  //   s23-a-brake.mp3   "Braking Car", CC0 1.0 (sample.cloud)
  //   s23-a-crash.mp3   "Car Crash EXT", CC0 1.0 (sample.cloud)
  let ctx = null, master = null, started = false, muted = false;
  try { muted = localStorage.getItem('cairoRush.s23.mute') === '1'; } catch (e) {}
  const VOL = 0.55;
  const FILES = { engine: 's23-a-engine.mp3', rev: 's23-a-rev.mp3', brake: 's23-a-brake.mp3', crash: 's23-a-crash.mp3' };
  const bufs = {}, loops = {};
  let gEngine = null, gRev = null, gBrake = null, brakeFilt = null, lastCrash = -9, loaded = 0;

  function init() {
    if (started) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    started = true;
    ctx = new AC();
    if (ctx.state === 'suspended') ctx.resume();
    master = ctx.createGain(); master.gain.value = muted ? 0 : VOL; master.connect(ctx.destination);
    load();
  }

  // start/end offsets with the leading and trailing silence cut, so the loop
  // point sits on real audio and the seam is inaudible
  function edges(b) {
    const d = b.getChannelData(0), n = d.length, TH = 0.006;
    let a = 0, z = n - 1;
    while (a < n && Math.abs(d[a]) < TH) a++;
    while (z > a && Math.abs(d[z]) < TH) z--;
    return { a: Math.max(0, a - 40), z: Math.min(n - 1, z + 40) };
  }

  async function load() {
    await Promise.all(Object.keys(FILES).map(async (k) => {
      try {
        const r = await fetch(FILES[k], { cache: 'force-cache' });
        if (!r.ok) return;
        const b = await ctx.decodeAudioData(await r.arrayBuffer());
        bufs[k] = b; bufs[k]._e = edges(b); loaded++;
      } catch (e) { /* a missing file must never stop the game */ }
    }));
    buildGraph();
  }

  function loopSource(k, rate) {
    const b = bufs[k]; if (!b) return null;
    const s = ctx.createBufferSource();
    s.buffer = b; s.loop = true;
    s.loopStart = b._e.a / b.sampleRate;
    s.loopEnd = b._e.z / b.sampleRate;
    s.playbackRate.value = rate;
    s.start(0, s.loopStart);
    return s;
  }

  function buildGraph() {
    if (!ctx || !bufs.engine) return;
    gEngine = ctx.createGain(); gEngine.gain.value = 0.0; gEngine.connect(master);
    gRev = ctx.createGain(); gRev.gain.value = 0.0; gRev.connect(master);
    loops.engine = loopSource('engine', 1);
    if (loops.engine) loops.engine.connect(gEngine);
    if (bufs.rev) { loops.rev = loopSource('rev', 1); if (loops.rev) loops.rev.connect(gRev); }
    if (bufs.brake) {
      brakeFilt = ctx.createBiquadFilter(); brakeFilt.type = 'lowpass'; brakeFilt.frequency.value = 5200;
      gBrake = ctx.createGain(); gBrake.gain.value = 0;
      brakeFilt.connect(gBrake); gBrake.connect(master);
      loops.brake = loopSource('brake', 1);
      if (loops.brake) loops.brake.connect(brakeFilt);
    }
  }

  function crash(v) {
    if (!ctx || !bufs.crash) return;
    const t = ctx.currentTime;
    if (t - lastCrash < 0.45) return;
    lastCrash = t;
    const s = ctx.createBufferSource(); s.buffer = bufs.crash;
    s.playbackRate.value = 0.92 + Math.min(0.3, Math.abs(v) / 90);
    const g = ctx.createGain(); g.gain.value = Math.min(0.85, 0.30 + Math.abs(v) * 0.022);
    s.connect(g); g.connect(master); s.start(t);
  }

  function update(dt, speed, rpm, braking, slip) {
    if (!ctx || !loops.engine) return;
    const t = ctx.currentTime;
    const rn = Math.max(0, Math.min(1.15, (rpm - 820) / 5580));   // 0 at idle, 1 at the redline
    const engRate = 0.80 + rn * 0.78;
    loops.engine.playbackRate.setTargetAtTime(engRate, t, 0.05);
    gEngine.gain.setTargetAtTime(0.16 + 0.20 * rn, t, 0.06);
    if (loops.rev) {
      loops.rev.playbackRate.setTargetAtTime(0.88 + rn * 0.42, t, 0.06);
      gRev.gain.setTargetAtTime(Math.max(0, rn - 0.35) * 0.85, t, 0.08);
    }
    if (loops.brake) {
      const bs = braking ? Math.min(1, Math.abs(speed) / 22) : 0;
      loops.brake.playbackRate.setTargetAtTime(0.9 + Math.min(0.35, Math.abs(speed) / 60), t, 0.08);
      gBrake.gain.setTargetAtTime(bs * 0.55, t, 0.07);
    }
  }

  function setMuted(m) {
    muted = !!m;
    try { localStorage.setItem('cairoRush.s23.mute', muted ? '1' : '0'); } catch (e) {}
    if (master) master.gain.value = muted ? 0 : VOL;
    if (muteBtn) { muteBtn.textContent = muted ? '🔇 مكتوم' : '🔊 الصوت'; muteBtn.style.opacity = muted ? '.75' : '1'; }
  }

  const muteBtn = document.createElement('button');
  muteBtn.id = 'muteBtn';
  muteBtn.textContent = muted ? '🔇 مكتوم' : '🔊 الصوت';
  muteBtn.style.cssText = 'position:fixed;top:132px;left:12px;z-index:9;border:1px solid rgba(120,200,255,.35);background:rgba(10,16,26,.62);color:#dff;border-radius:12px;padding:7px 12px;font:600 13px system-ui';
  muteBtn.addEventListener('click', () => { init(); setMuted(!muted); });
  document.body.appendChild(muteBtn);

  return {
    init, update, crash, setMuted,
    get muted() { return muted; },
    get ready() { return !!ctx && !!loops.engine; },
    get loaded() { return loaded; },
  };
})();

// Mobile browsers keep the audio context locked until a real gesture. The pad
// buttons are a gesture too, so a player who opens the game and just drives off
// still gets sound on the first touch (init() is idempotent).
['pointerdown', 'touchstart', 'keydown'].forEach((ev) => {
  addEventListener(ev, () => AUDIO.init(), { passive: true });
});

// start button
const startEl = document.getElementById('start');
if (startEl) {
  const go = document.getElementById('go');
  if (go) go.addEventListener('click', () => { startEl.style.display = 'none'; AUDIO.init(); STEER.arm(); });
}


// ---------- PBR asset upgrade (Poly Haven CC0) ----------------------------
const PH = 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/';
const loader = new THREE.TextureLoader();
loader.setCrossOrigin('anonymous');
function loadTex(url, srgb, maxSize) {
  return new Promise((res) => {
    loader.load(url, (t) => {
      if (maxSize && t.image && t.image.width > maxSize) {
        const d = document.createElement('canvas'); d.width = d.height = maxSize;
        const g = d.getContext('2d'); g.imageSmoothingQuality = 'high';
        g.drawImage(t.image, 0, 0, maxSize, maxSize);
        t.image = d;
        t.needsUpdate = true;
      }
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = renderer.capabilities.getMaxAnisotropy();
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      res(t);
    }, undefined, () => res(null));
  });
}
function loadImg(url) {
  return new Promise((res) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => res(im);
    im.onerror = () => res(null);
    im.src = url;
  });
}

async function upgradeAssets() {
  // road: asphalt colour + normal + roughness
  const [aD, aN, aR] = await Promise.all([
    loadTex(PH + 'asphalt_01/asphalt_01_diff_1k.jpg', true, TIER.level >= 2 ? 512 : 1024),
    loadTex(PH + 'asphalt_01/asphalt_01_nor_gl_1k.jpg', false, TIER.level >= 2 ? 512 : 1024),
    TIER.level >= 2 ? Promise.resolve(null) : loadTex(PH + 'asphalt_01/asphalt_01_rough_1k.jpg', false),
  ]);
  if (aD) {
    aD.repeat.set(CFG.radius * 2.6 / 7, CFG.radius * 2.6 / 7);
    groundMat.map = aD;
    groundMat.color.setHex(0xb4b1ad);
    groundMat.roughness = 0.97;
    if (aN) { aN.repeat.copy(aD.repeat); groundMat.normalMap = aN; groundMat.normalScale.set(0.55, 0.55); }
    if (aR) { aR.repeat.copy(aD.repeat); groundMat.roughnessMap = aR; }
    groundMat.needsUpdate = true;
  }

  // walls: photo base + painted windows
  const walls = await Promise.all([
    loadImg(PH + 'factory_brick/factory_brick_diff_1k.jpg'),
    loadImg(PH + 'concrete_wall_008/concrete_wall_008_diff_1k.jpg'),
    loadImg(PH + 'damaged_plaster/damaged_plaster_diff_1k.jpg'),
  ]);
  const baseCols = ['#cdbfa6', '#b9ac93', '#d8cbb2', '#a89b86', '#c6b49b', '#b0a48f'];
  for (let i = 0; i < facadeMats.length; i++) {
    if (FACADE_COLS[i] === '#glass') continue;   // curtain wall keeps its own texture
    const img = walls[i % walls.length];
    if (!img) continue;
    const [c, g] = cnv(512, 512);
    // the photo walls carry a green/blue cast: pull the colour out, keep the grain
    g.filter = 'saturate(0.35) brightness(1.04)';
    g.drawImage(img, 0, 0, 512, 512);
    g.filter = 'none';
    g.globalAlpha = 0.55; g.fillStyle = baseCols[i]; g.fillRect(0, 0, 512, 512); g.globalAlpha = 1;
    paintWindows(g);
    const t = tex(c);
    facadeMats[i].map = t;
    facadeMats[i].needsUpdate = true;
  }

  // environment map for metal / glass
  try {
    // environment built from the game's own sky + ground, so paint and glass reflect what is actually there
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    const envSky = new THREE.Mesh(new THREE.SphereGeometry(60, 20, 12), skyMat.clone());
    envSky.material.side = THREE.BackSide;
    envScene.add(envSky);
    const envGround = new THREE.Mesh(new THREE.CircleGeometry(60, 24),
      new THREE.MeshBasicMaterial({ color: 0x2a2724, side: THREE.DoubleSide }));
    envGround.rotation.x = -Math.PI / 2; envGround.position.y = -1.5;
    envScene.add(envGround);
    const env = pmrem.fromScene(envScene, 0.04);
    scene.environment = env.texture;
    scene.environmentIntensity = 0.6;
  } catch (e) { /* optional */ }
}

// ---------- distance LOD: static instanced meshes keep only what is near ----------
// The chase camera never sees past the fog (70 m), so instances beyond LOD_R are
// dropped every LOD_STEP seconds. Matrices and instance colours are compacted
// together, from a pristine copy, so nothing drifts.
const LOD_R = 145, LOD_STEP = 0.45;
const LOD = [];
function lodReg(mesh, r) {
  if (!mesh || !mesh.isInstancedMesh || !mesh.count) return;
  const n = mesh.count;
  LOD.push({
    m: mesh, n, r2: (r || LOD_R) * (r || LOD_R),
    src: Float32Array.from(mesh.instanceMatrix.array.subarray(0, n * 16)),
    col: mesh.instanceColor ? Float32Array.from(mesh.instanceColor.array.subarray(0, n * 3)) : null,
  });
}
// building bodies, roofs, pavements and shopfronts run out to the fog line:
// dropping them at 145 m was what made the city stop dead after ~200 m
const FAR_LOD = 780;
upper.forEach((arr) => arr.forEach((m) => lodReg(m, FAR_LOD)));
lower.forEach((m) => lodReg(m, FAR_LOD));
fronts.forEach((m) => lodReg(m, FAR_LOD));
[platforms, roofs].forEach((m) => lodReg(m, FAR_LOD));
// small props stay on the tight ring: they are invisible past the fog anyway
[tanks, bulkheads, parapets, roofAC, dryLines, dryCloth, bollards, planters,
 leaves, bShadow, balconies, shades, acUnits, dishes, bins, carts, kiosks,
 lamps, arms, heads, parkBodies, parkCabins, parkWheels].forEach((m) => lodReg(m));
awnings.forEach((m) => lodReg(m));

let lodAcc = 0;
function lodUpdate(dt, x, z) {
  lodAcc += dt;
  if (lodAcc < LOD_STEP) return;
  lodAcc = 0;
  for (let e = 0; e < LOD.length; e++) {
    const m = LOD[e].m, src = LOD[e].src, r2 = LOD[e].r2;
    const out = m.instanceMatrix.array;
    const oc = e.col && m.instanceColor ? m.instanceColor.array : null;
    const col = LOD[e].col;
    let k = 0;
    for (let i = 0; i < LOD[e].n; i++) {
      const dx = src[i * 16 + 12] - x, dz = src[i * 16 + 14] - z;
      if (dx * dx + dz * dz > r2) continue;
      out.set(src.subarray(i * 16, i * 16 + 16), k * 16);
      if (oc && col) { oc[k * 3] = col[i * 3]; oc[k * 3 + 1] = col[i * 3 + 1]; oc[k * 3 + 2] = col[i * 3 + 2]; }
      k++;
    }
    m.count = k;
    m.instanceMatrix.needsUpdate = true;
    if (oc) m.instanceColor.needsUpdate = true;
    if (m.computeBoundingSphere) m.computeBoundingSphere();
  }
}

window.__perfStats = () => {
  const r = renderer;
  let texBytes = 0, texCount = 0;
  const seen = new Set();
  scene.traverse((o) => {
    if (!o.material) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      for (const k in m) {
        const v = m[k];
        if (v && v.isTexture && !seen.has(v.uuid)) {
          seen.add(v.uuid); texCount++;
          const im = v.image;
          if (im && im.width) texBytes += im.width * im.height * 4;
        }
      }
    }
  });
  return {
    tier: TIER.level, gpu: TIER.gpu, mem: TIER.mem, cores: TIER.cores,
    calls: r.info.render.calls, tris: r.info.render.triangles,
    programs: r.info.programs ? r.info.programs.length : -1,
    gpuTextures: r.info.memory.textures, geometries: r.info.memory.geometries,
    texCount, texMB: +(texBytes / 1048576).toFixed(1),
    pr: r.getPixelRatio(), shadowStep, fogFar: CFG.fogFar, aiCars: aiCars.length,
    heapMB: (performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null),
  };
};

window.__game = { scene, camera, renderer, car, colliders, CFG, TL, updateTraffic, updateCar, keys, aiCars, PEDS, aiBodies, DAYNIGHT, LAMPS, AUDIO, MISSIONS, UPGR, halos, heads, lodUpdate, LOD };
upgradeAssets();
window.__info = () => ({
  calls: renderer.info.render.calls,
  tris: renderer.info.render.triangles,
  meshes: renderer.info.memory.geometries,
  buildings: upper.reduce((a, arr) => a + arr.reduce((b, m) => b + m.count, 0), 0),
});
requestAnimationFrame(tick);
