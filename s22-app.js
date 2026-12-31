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
  fogNear: 90,
  fogFar: 470,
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
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const SKY_TOP = new THREE.Color(0x2a5f9e);
const SKY_BOT = new THREE.Color(0xe8b98a);
scene.background = SKY_BOT.clone().lerp(SKY_TOP, 0.55);
scene.fog = new THREE.Fog(scene.background.clone(), CFG.fogNear, CFG.fogFar);

const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.3, 900);

// ---------- lights: late afternoon, warm sun, cool sky fill
const hemi = new THREE.HemisphereLight(0xbcd6ff, 0x6b5a44, 0.85);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffd9a8, 2.1);
sun.position.set(-90, 120, 60);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 400;
const SH = 55;
sun.shadow.camera.left = -SH; sun.shadow.camera.right = SH;
sun.shadow.camera.top = SH; sun.shadow.camera.bottom = -SH;
sun.shadow.bias = -0.0006;
scene.add(sun);
scene.add(sun.target);

// ---------- procedural textures -------------------------------------------
function cnv(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}
function tex(c, repeat = 1) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  t.repeat.set(repeat, repeat);
  return t;
}

// asphalt: dark grey with grain and tar seams
function asphaltTexture() {
  const [c, g] = cnv(512, 512);
  g.fillStyle = '#3b3b39'; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 26000; i++) {
    const v = 40 + Math.random() * 70;
    g.fillStyle = `rgba(${v},${v},${v - 3},${0.10 + Math.random() * 0.20})`;
    g.fillRect(Math.random() * 512, Math.random() * 512, 1 + Math.random() * 2.4, 1 + Math.random() * 2.4);
  }
  for (let i = 0; i < 26; i++) {          // patch blotches
    const x = Math.random() * 512, y = Math.random() * 512, r = 18 + Math.random() * 60;
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, 'rgba(30,30,30,0.20)'); rg.addColorStop(1, 'rgba(30,30,30,0)');
    g.fillStyle = rg; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
  }
  for (let i = 0; i < 7; i++) {           // cracks
    g.strokeStyle = 'rgba(22,22,22,0.5)'; g.lineWidth = 1 + Math.random();
    g.beginPath();
    let x = Math.random() * 512, y = Math.random() * 512;
    g.moveTo(x, y);
    for (let k = 0; k < 12; k++) { x += (Math.random() - 0.5) * 46; y += (Math.random() - 0.5) * 46; g.lineTo(x, y); }
    g.stroke();
  }
  return c;
}

// pavement slabs
function pavementTexture() {
  const [c, g] = cnv(512, 512);
  g.fillStyle = '#a89d8c'; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 16000; i++) {
    const v = 150 + Math.random() * 60;
    g.fillStyle = `rgba(${v},${v - 6},${v - 18},${0.05 + Math.random() * 0.14})`;
    g.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
  }
  g.strokeStyle = 'rgba(90,84,74,0.55)'; g.lineWidth = 3;
  for (let i = 0; i <= 4; i++) {
    g.beginPath(); g.moveTo(i * 128, 0); g.lineTo(i * 128, 512); g.stroke();
    g.beginPath(); g.moveTo(0, i * 128); g.lineTo(512, i * 128); g.stroke();
  }
  return c;
}

// upper facade: plaster + window grid (world-mapped, 3.2 m floor pitch)
const FACADE_COLS = ['#cdbfa6', '#b9ac93', '#d8cbb2', '#a89b86', '#c6b49b', '#b0a48f'];
function facadeTexture(wall) {
  const [c, g] = cnv(512, 512);
  g.fillStyle = wall; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 9000; i++) {          // grain + damp streaks
    g.fillStyle = `rgba(60,52,42,${Math.random() * 0.05})`;
    g.fillRect(Math.random() * 512, Math.random() * 512, 3 + Math.random() * 16, 3 + Math.random() * 16);
  }
  // one floor per texture tile: 2 windows side by side, 3.2 m pitch
  const cols = 2, rows = 1;
  for (let cx = 0; cx < cols; cx++) for (let cy = 0; cy < rows; cy++) {
    const cw = 512 / cols, chh = 512 / rows;
    const w = cw * 0.40, h = chh * 0.50;
    const x = cx * cw + cw * 0.30, y = cy * chh + chh * 0.26;
    g.fillStyle = 'rgba(40,34,28,0.55)'; g.fillRect(x - 6, y - 6, w + 12, h + 14);
    const gr = g.createLinearGradient(x, y, x, y + h);
    gr.addColorStop(0, 'rgba(96,112,128,0.95)');
    gr.addColorStop(0.55, 'rgba(40,52,64,0.95)');
    gr.addColorStop(1, 'rgba(26,32,40,0.97)');
    g.fillStyle = gr; g.fillRect(x, y, w, h);
    g.fillStyle = 'rgba(222,214,198,0.95)'; g.fillRect(x - 7, y + h + 1, w + 14, 6);  // sill
    g.fillStyle = 'rgba(200,192,176,0.55)'; g.fillRect(x + w / 2 - 1.5, y, 3, h);      // mullion
    if (Math.random() < 0.28) {                                                       // AC box
      g.fillStyle = 'rgba(168,166,158,0.95)'; g.fillRect(x + w - 22, y + h - 20, 20, 15);
      g.fillStyle = 'rgba(110,110,104,0.9)'; g.fillRect(x + w - 21, y + h - 19, 18, 4);
    }
    g.fillStyle = 'rgba(52,44,36,0.12)'; g.fillRect(x - 10, y + h + 6, w + 20, 10);     // dirt under sill
  }
  return c;
}

// ground-floor shopfront band (3.4 m tall): glass, shutter, coloured sign
const SHOP_SIGNS = [
  ['#1b3a5c', '#f3e6c8'], ['#6b2418', '#f7e7c4'], ['#0f5132', '#eafaf1'],
  ['#3d2b1f', '#f5deb3'], ['#5a1e3c', '#ffe9d6'], ['#1c1c22', '#d8e6ff'],
];
const SHOP_NAMES = ['كافيه النيل', 'مخبز الأمل', 'صيدلية النور', 'بقالة السوق', 'مطعم الشرق', 'حلاق الأسمر'];
function shopTexture(i) {
  const [c, g] = cnv(512, 512);
  const [bg, fg] = SHOP_SIGNS[i % SHOP_SIGNS.length];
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
  g.fillStyle = bg; g.fillRect(0, 150, 512, 100);
  g.strokeStyle = 'rgba(0,0,0,0.45)'; g.lineWidth = 4; g.strokeRect(3, 153, 506, 94);
  g.fillStyle = fg; g.font = 'bold 58px system-ui, "Segoe UI", Tahoma, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(SHOP_NAMES[i % SHOP_NAMES.length], 256, 202);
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
       float ux = abs(wn.x) > abs(wn.z) ? wp.z : wp.x;
       vMapUv = vec2(ux / ${tileX.toFixed(2)}, wp.y / ${tileY.toFixed(2)});`
    );
  };
  mat.customProgramCacheKey = () => `wm${tileX}_${tileY}`;
  return mat;
}

// ---------- ground + roads ------------------------------------------------
const world = new THREE.Group();
scene.add(world);

const groundMat = new THREE.MeshStandardMaterial({
  map: texAsphalt, color: 0x9a9a96, roughness: 0.95, metalness: 0.0,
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

const platformGeo = new THREE.BoxGeometry(blockW, CURB_H, blockD);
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
    const cx = ix * CFG.blockX, cz = iz * CFG.blockZ;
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
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const mesh = new THREE.Mesh(g, m);
  mesh.receiveShadow = true;
  world.add(mesh);
  return mesh;
}
marks(markWhite, 0xd8d3c4);
marks(markYellow, 0xd8a83a);

// ---------- buildings ------------------------------------------------------
const facadeMats = FACADE_COLS.map((col) => {
  const t = tex(facadeTexture(col));
  return worldMapped(new THREE.MeshStandardMaterial({ map: t, roughness: 0.94, metalness: 0.0 }), 3.6, 3.2);
});
const shopMats = SHOP_SIGNS.map((_, i) => {
  const t = tex(shopTexture(i));
  return worldMapped(new THREE.MeshStandardMaterial({ map: t, roughness: 0.82, metalness: 0.05 }), 6.0, 3.4);
});
const roofMat = new THREE.MeshStandardMaterial({ color: 0x8a8377, roughness: 0.95 });

const CAP = 900;
const upper = facadeMats.map((m) => {
  const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), m, CAP);
  im.castShadow = true; im.receiveShadow = true; im.count = 0; world.add(im); return im;
});
const lower = shopMats.map((m) => {
  const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), m, CAP);
  im.castShadow = true; im.receiveShadow = true; im.count = 0; world.add(im); return im;
});
const ROOFCAP = CAP * 4;
const roofs = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), roofMat, ROOFCAP);
roofs.castShadow = true; roofs.count = 0; world.add(roofs);

const colliders = [];   // AABB list for the car

function pushBuilding(cx, cz, w, d, h, variant, rotY) {
  const ui = variant % upper.length;
  const u = upper[ui], l = lower[ui];
  if (u.count >= CAP || l.count >= CAP) return;
  const groundY = CURB_H;
  const lowerH = 3.4;
  // shopfront band
  vP.set(cx, groundY + lowerH / 2, cz); vS.set(w, lowerH, d);
  m4.compose(vP, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY), vS);
  l.setMatrixAt(l.count++, m4);
  // upper block
  const upH = h - lowerH;
  vP.set(cx, groundY + lowerH + upH / 2, cz); vS.set(w, upH, d);
  m4.compose(vP, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY), vS);
  u.setMatrixAt(u.count++, m4);
  // roof slab + parapet
  if (roofs.count < ROOFCAP) {
    vP.set(cx, groundY + h + 0.12, cz); vS.set(w + 0.5, 0.24, d + 0.5);
    m4.compose(vP, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY), vS);
    roofs.setMatrixAt(roofs.count++, m4);
  }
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
    const span = along - CFG.sidewalk * 2 - 2;
    let t = -span / 2;
    while (t < span / 2 - 3) {
      const w = 8 + rnd() * 9;                 // facade width along the street
      const d = 9 + rnd() * 8;                 // depth into the block
      const h = 11 + rnd() * 15;               // 4-8 floors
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
      if (Math.hypot(x, z) < CFG.radius + 40) pushBuilding(x, z, w, d, h, Math.floor(rnd() * 6), rotY);
      t += w + 1.2 + rnd() * 2.2;
    }
  }
}
for (const im of upper) { im.count = im.count; im.instanceMatrix.needsUpdate = true; }
for (const im of lower) { im.count = im.count; im.instanceMatrix.needsUpdate = true; }
roofs.count = roofs.count; roofs.instanceMatrix.needsUpdate = true;

// ---------- street lamps ---------------------------------------------------
const lampMat = new THREE.MeshStandardMaterial({ color: 0x4a4d52, roughness: 0.6, metalness: 0.6 });
const lampGeo = new THREE.BoxGeometry(0.16, 7.2, 0.16);
const lamps = new THREE.InstancedMesh(lampGeo, lampMat, 900);
lamps.castShadow = true; lamps.count = 0; world.add(lamps);
const armGeo = new THREE.BoxGeometry(1.7, 0.12, 0.12);
const arms = new THREE.InstancedMesh(armGeo, lampMat, 900);
arms.count = 0; world.add(arms);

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
      vP.set(lx - s * 0.8, CURB_H + 7.1, lz); m4.compose(vP, q0, vS);
      arms.setMatrixAt(arms.count++, m4);
    }
  }
}
lamps.instanceMatrix.needsUpdate = true; arms.instanceMatrix.needsUpdate = true;

// ---------- car ------------------------------------------------------------
const carRoot = new THREE.Group();
scene.add(carRoot);
const bodyMat = new THREE.MeshStandardMaterial({ color: 0xc41f3a, roughness: 0.32, metalness: 0.55 });
const glassMat = new THREE.MeshStandardMaterial({ color: 0x0d141c, roughness: 0.08, metalness: 0.9 });
const tyreMat = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.95 });
const rimMat = new THREE.MeshStandardMaterial({ color: 0xb9bec4, roughness: 0.3, metalness: 0.9 });

const carBody = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.72, 4.4), bodyMat);
carBody.position.y = 0.72; carBody.castShadow = true;
const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.62, 2.2), glassMat);
cabin.position.set(0, 1.32, -0.12); cabin.castShadow = true;
carRoot.add(carBody, cabin);
const wheels = [];
for (const [wx, wz] of [[-0.92, 1.45], [0.92, 1.45], [-0.92, -1.45], [0.92, -1.45]]) {
  const w = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.24, 16), tyreMat);
  w.rotation.z = Math.PI / 2; w.position.set(wx, 0.34, wz); w.castShadow = true;
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.26, 12), rimMat);
  rim.rotation.z = Math.PI / 2; w.add(rim);
  carRoot.add(w); wheels.push(w);
}

const car = {
  pos: new THREE.Vector3(0, 0, 0),
  heading: 0, speed: 0, steer: 0,
};

// spawn on the right-hand lane of the nearest street, facing +Z
function placeCar() {
  const ix = 0, z0 = 0;
  car.pos.set(ix * CFG.blockX + CFG.laneW * 1.0, 0, z0 + 6);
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

// drag steering anywhere on the road
let dragId = null, dragX = 0;
canvas.addEventListener('pointerdown', (e) => {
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
const ACCEL = 11;
const BRAKE = 22;
const DRAG = 0.55;

function insideBuilding(x, z, pad = 0.9) {
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (Math.abs(x - c.x) < c.hx + pad && Math.abs(z - c.z) < c.hz + pad) return c;
  }
  return null;
}

function updateCar(dt) {
  const gas = touch.gas || keys['arrowup'] || keys['w'];
  const brake = touch.brake || keys['arrowdown'] || keys['s'] || keys[' '];
  const left = touch.left || keys['arrowleft'] || keys['a'];
  const right = touch.right || keys['arrowright'] || keys['d'];

  const steerTarget = (right ? 1 : 0) - (left ? 1 : 0);
  car.steer += (steerTarget * 1 - car.steer) * Math.min(1, dt * 9);

  if (gas) car.speed += ACCEL * dt;
  else if (brake) car.speed -= BRAKE * dt;
  else car.speed -= DRAG * dt * 3;
  car.speed = Math.max(-8, Math.min(MAX_SPEED, car.speed));

  const turnRate = 1.9 * Math.min(1, Math.abs(car.speed) / 12) * Math.sign(car.speed || 1);
  car.heading -= car.steer * turnRate * dt;

  const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
  const nx = car.pos.x + fx * car.speed * dt;
  const nz = car.pos.z + fz * car.speed * dt;

  if (!insideBuilding(nx, nz)) { car.pos.x = nx; car.pos.z = nz; }
  else car.speed *= 0.2;

  carRoot.position.set(car.pos.x, 0, car.pos.z);
  carRoot.rotation.y = car.heading;
  carBody.rotation.z = -car.steer * 0.035;
  const spin = car.speed * dt / 0.34;
  for (const w of wheels) w.rotation.x += spin;

  // camera chase
  const camDist = 7.2, camH = 3.05;
  const cx = car.pos.x - fx * camDist, cz = car.pos.z - fz * camDist;
  camera.position.lerp(new THREE.Vector3(cx, camH, cz), Math.min(1, dt * 6));
  camera.lookAt(car.pos.x + fx * 6, 1.25, car.pos.z + fz * 6);

  sun.position.set(car.pos.x - 90, 120, car.pos.z + 60);
  sun.target.position.set(car.pos.x, 0, car.pos.z);

  const kmh = Math.max(0, Math.round(car.speed * 3.6));
  const sv = document.getElementById('speedVal');
  if (sv) sv.textContent = kmh;
  window.__carState = { x: car.pos.x, z: car.pos.z, heading: car.heading, speed: car.speed, kmh };
}

// ---------- loop -----------------------------------------------------------
let last = performance.now();
let acc = 0, frames = 0, fps = 0;
function tick(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  updateCar(dt);
  renderer.render(scene, camera);
  acc += dt; frames++;
  if (acc > 0.5) { fps = frames / acc; acc = 0; frames = 0; const f = document.getElementById('fps'); if (f) f.textContent = Math.round(fps) + ' fps'; }
  requestAnimationFrame(tick);
}

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// start button
const startEl = document.getElementById('start');
if (startEl) {
  const go = document.getElementById('go');
  if (go) go.addEventListener('click', () => { startEl.style.display = 'none'; });
}

window.__game = { scene, camera, renderer, car, colliders, CFG };
window.__info = () => ({
  calls: renderer.info.render.calls,
  tris: renderer.info.render.triangles,
  meshes: renderer.info.memory.geometries,
  buildings: upper.reduce((a, m) => a + m.count, 0),
});
requestAnimationFrame(tick);
