// src/view/forest-mesh.js — отрисовка ЛЕСА: ёлки-спрайты и валуны.
//
// Симуляция (src/sim/forest.js) даёт только точки, радиусы и высоты. Здесь мы:
//   • один раз «печатаем» ель с ВОСЬМИ сторон в атлас (8 кадров в ряд);
//   • рисуем каждую ёлку плоским спрайтом, повёрнутым к камере по вертикальной оси;
//   • выбираем кадр по азимуту камеры — поэтому затенение ели меняется, когда
//     всадник объезжает её, совсем как у настоящего объёма.
//
// Весь лес — один InstancedBufferGeometry, то есть один вызов отрисовки, сколько
// бы ёлок ни насадили. Спрайты печём тем же светом, что и сцену (src/view/scene.js),
// чтобы ёлки не выбивались из картинки.

import * as THREE from 'three';

const VIEWS = 8;
// Кадр спрайта: ширина/высота ≈ 2r / 3.4r — как у настоящей ели, чтобы не мялась.
const TILE_W = 128;
const TILE_H = 216;
const TILE_ASPECT = TILE_W / TILE_H;
const VIEW_H = 1.0; // ель в «единицу» высоты, дальше масштабируем спрайтом
const CAM_DIST = 3.2;
const ATLAS_W = TILE_W * VIEWS;
const ATLAS_H = TILE_H;

// ---------------------------------------------------------------------------
// Модель ели высотой 1 (низ в y=0, верх в y=1). Печётся в атлас и больше не нужна.
function buildSpruce() {
  const spruce = new THREE.Group();
  const trunkMat = new THREE.MeshLambertMaterial({ color: 0x4a3826 });
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.032, 0.14, 6), trunkMat);
  trunk.position.y = 0.07;
  spruce.add(trunk);

  const greens = [0x1b4d33, 0x225a3c, 0x2a6746, 0x347450, 0x3f825b, 0x4c8f66];
  const snowMat = new THREE.MeshLambertMaterial({ color: 0xe9f3f2 });
  // Ярусы лап: [низ, высота, радиус]. Верх последнего — ровно 1.
  const tiers = [
    [0.08, 0.26, 0.27],
    [0.24, 0.26, 0.235],
    [0.39, 0.25, 0.195],
    [0.53, 0.24, 0.15],
    [0.66, 0.23, 0.105],
    [0.8, 0.2, 0.06],
  ];
  tiers.forEach(([y0, h, r], i) => {
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(r, h, 9),
      new THREE.MeshLambertMaterial({ color: greens[i % greens.length] }),
    );
    cone.position.y = y0 + h / 2;
    spruce.add(cone);
    // Снег на верхней половине каждой лапы.
    const cap = new THREE.Mesh(new THREE.ConeGeometry(r * 0.74, h * 0.5, 9), snowMat);
    cap.position.y = y0 + h * 0.66;
    spruce.add(cap);
  });
  return spruce;
}

// Печём атлас: 8 видов ели в ряд, свет — как в сцене. Возвращаем текстуру.
// Рендерим в RenderTarget мимо основного кадра; состояние рендерера чиним обратно.
export function bakeSpruceAtlas(renderer) {
  const rt = new THREE.WebGLRenderTarget(ATLAS_W, ATLAS_H, {
    depthBuffer: true,
    stencilBuffer: false,
    generateMipmaps: false,
  });
  rt.texture.minFilter = THREE.LinearFilter;
  rt.texture.magFilter = THREE.LinearFilter;
  rt.texture.wrapS = THREE.ClampToEdgeWrapping;
  rt.texture.wrapT = THREE.ClampToEdgeWrapping;

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xe8f4ff, 0x93a4bd, 1.15));
  const sun = new THREE.DirectionalLight(0xfff6e8, 1.25);
  sun.position.set(70, 130, 45);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xbcd4ff, 0.35);
  fill.position.set(-60, 40, -80);
  scene.add(fill);
  scene.add(buildSpruce());

  const cam = new THREE.OrthographicCamera(
    -(VIEW_H * TILE_ASPECT) / 2,
    (VIEW_H * TILE_ASPECT) / 2,
    0.5,
    -0.5,
    0.1,
    20,
  );

  const prevRT = renderer.getRenderTarget();
  const prevAutoClear = renderer.autoClear;
  const prevAlpha = renderer.getClearAlpha();
  const prevColor = renderer.getClearColor(new THREE.Color());
  const prevScissor = renderer.getScissorTest();
  const size = renderer.getSize(new THREE.Vector2());

  renderer.autoClear = false;
  renderer.setRenderTarget(rt);
  renderer.setClearColor(0x000000, 0);
  renderer.clear(true, true, true);
  renderer.setScissorTest(true);
  for (let k = 0; k < VIEWS; k++) {
    const th = (k / VIEWS) * Math.PI * 2;
    cam.position.set(Math.sin(th) * CAM_DIST, 0.5, Math.cos(th) * CAM_DIST);
    cam.lookAt(0, 0.5, 0);
    renderer.setViewport(k * TILE_W, 0, TILE_W, TILE_H);
    renderer.setScissor(k * TILE_W, 0, TILE_W, TILE_H);
    renderer.clear(true, true, true);
    renderer.render(scene, cam);
  }

  // Возвращаем рендерер как было.
  renderer.setScissorTest(prevScissor);
  renderer.setViewport(0, 0, size.x, size.y);
  renderer.setRenderTarget(prevRT);
  renderer.setClearColor(prevColor, prevAlpha);
  renderer.autoClear = prevAutoClear;

  return rt.texture;
}

// ---------------------------------------------------------------------------
const BILLBOARD_VERT = /* glsl */ `
  attribute vec3 iPos;
  attribute vec2 iSize;
  attribute float iYaw;
  varying vec2 vUv;
  varying float vTile;
  varying float vFog;
  void main() {
    vec3 toCam = cameraPosition - iPos;
    float len = max(length(toCam.xz), 1e-4);
    vec2 dir = toCam.xz / len;             // от дерева к камере (в плоскости)
    vec3 right = vec3(dir.y, 0.0, -dir.x); // «вправо» в мире, перпендикулярно взгляду
    vec3 world = iPos + right * (position.x * iSize.x) + vec3(0.0, position.y * iSize.y, 0.0);
    vec4 mv = viewMatrix * vec4(world, 1.0);
    vFog = -mv.z;
    gl_Position = projectionMatrix * mv;
    vUv = uv;
    // Азимут камеры вокруг дерева -> номер кадра. Своя «проческа» (iYaw) — для разнообразия.
    float az = atan(toCam.x, toCam.z) + iYaw;
    vTile = floor(fract(az / 6.28318530718) * 8.0);
  }
`;

const BILLBOARD_FRAG = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  varying vec2 vUv;
  varying float vTile;
  varying float vFog;
  vec3 linearToSRGB(vec3 c) {
    c = max(c, vec3(0.0));
    return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
  }
  void main() {
    float tileW = 1.0 / 8.0;
    // Небольшой отступ от краёв кадра, чтобы соседние кадры не «мазались».
    float epsU = 0.5 / 128.0;
    float epsV = 0.5 / 216.0;
    vec2 uv = vec2(
      (vTile + clamp(vUv.x, epsU, 1.0 - epsU)) * tileW,
      clamp(vUv.y, epsV, 1.0 - epsV)
    );
    vec4 tex = texture2D(uAtlas, uv);
    if (tex.a < 0.5) discard;
    // Атлас хранит линейный цвет (печём в линейный RenderTarget) -> переводим в sRGB.
    float fog = smoothstep(uFogNear, uFogFar, vFog);
    vec3 col = linearToSRGB(mix(tex.rgb, uFogColor, fog));
    gl_FragColor = vec4(col, 1.0);
  }
`;

function makeBillboards(trees, { renderer, fog }) {
  const n = trees.length;
  const geo = new THREE.InstancedBufferGeometry();
  geo.instanceCount = n;

  const corners = new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]);
  const uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
  geo.setAttribute('position', new THREE.BufferAttribute(corners, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);

  const iPos = new Float32Array(n * 3);
  const iSize = new Float32Array(n * 2);
  const iYaw = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = trees[i];
    iPos[i * 3] = o.x;
    iPos[i * 3 + 1] = o.y;
    iPos[i * 3 + 2] = o.z;
    iSize[i * 2] = o.radius;
    iSize[i * 2 + 1] = o.height;
    iYaw[i] = o.yaw || 0;
  }
  geo.setAttribute('iPos', new THREE.InstancedBufferAttribute(iPos, 3));
  geo.setAttribute('iSize', new THREE.InstancedBufferAttribute(iSize, 2));
  geo.setAttribute('iYaw', new THREE.InstancedBufferAttribute(iYaw, 1));

  const tex = bakeSpruceAtlas(renderer);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uAtlas: { value: tex },
      uFogColor: { value: (fog?.color || new THREE.Color(0xcfe4f7)).clone() },
      uFogNear: { value: fog?.near ?? 150 },
      uFogFar: { value: fog?.far ?? 1400 },
    },
    vertexShader: BILLBOARD_VERT,
    fragmentShader: BILLBOARD_FRAG,
    side: THREE.DoubleSide,
    transparent: false,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'trees';
  mesh.frustumCulled = false; // один вызов на весь лес, пусть рисуется всегда
  return mesh;
}

// Валуны — те же простые кубики, что были: их немного, дешёвые.
const ROCK_MATS = {
  rock: new THREE.MeshLambertMaterial({ color: 0x9aa7b4 }),
  snow: new THREE.MeshLambertMaterial({ color: 0xffffff }),
};
const sharedBox = new THREE.BoxGeometry(1, 1, 1);

function box(mat, sx, sy, sz, px, py, pz, ry = 0) {
  const m = new THREE.Mesh(sharedBox, mat);
  m.scale.set(sx, sy, sz);
  m.position.set(px, py, pz);
  m.rotation.y = ry;
  return m;
}

function makeRocks(rocks) {
  const group = new THREE.Group();
  group.name = 'rocks';
  for (const o of rocks) {
    const s = 1.6;
    const item = new THREE.Group();
    item.add(box(ROCK_MATS.rock, 1.7 * s, 1.1 * s, 1.5 * s, 0, 0.5 * s, 0, o.yaw));
    item.add(box(ROCK_MATS.rock, 1.1 * s, 0.7 * s, 1.0 * s, 0.4 * s, 1.1 * s, -0.2 * s, o.yaw + 0.5));
    item.add(box(ROCK_MATS.snow, 1.5 * s, 0.22 * s, 1.3 * s, 0.1 * s, 1.18 * s, 0, o.yaw));
    item.position.set(o.x, o.y, o.z);
    group.add(item);
  }
  return group;
}

export function createForestMesh(forest, opts = {}) {
  const group = new THREE.Group();
  group.name = 'forest';
  const trees = [];
  const rocks = [];
  for (const o of forest) (o.type === 'rock' ? rocks : trees).push(o);
  if (trees.length && opts.renderer) group.add(makeBillboards(trees, opts));
  if (rocks.length) group.add(makeRocks(rocks));
  return group;
}

// ---------------------------------------------------------------------------
// Отладочный вид: круги деревьев сверху. Круги не должны пересекаться — это и
// проверяем глазами. Возвращаем группу плоских колец.
export function createForestCircles(forest) {
  const trees = forest.filter((o) => o.type === 'tree');
  const geo = new THREE.RingGeometry(0.9, 1.0, 20);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    color: 0x14e0a0,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, trees.length);
  mesh.frustumCulled = false;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  for (let i = 0; i < trees.length; i++) {
    const o = trees[i];
    m.compose(
      new THREE.Vector3(o.x, o.y + 0.35, o.z),
      q,
      new THREE.Vector3(o.radius, 1, o.radius),
    );
    mesh.setMatrixAt(i, m);
  }
  mesh.instanceMatrix.needsUpdate = true;
  const group = new THREE.Group();
  group.name = 'forest-circles';
  group.add(mesh);
  return group;
}
