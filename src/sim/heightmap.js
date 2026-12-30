// src/sim/heightmap.js — РЕЛЬЕФ, вырезанный водой.
//
// Карту считает отдельная программа (tools/erode.py) и кладёт в data/:
// terrain.json (описание), terrain_height.bin (высоты, uint16) и terrain_snow.bin
// (где лежит снег). Здесь мы её читаем и отдаём игре тем же набором функций, что и
// процедурный рельеф: heightAt, gradientAt, slopeAlong, clampToBounds, bounds, mesh.
//
// Чистый код: ни three.js, ни DOM. fetch передаётся снаружи, чтобы это можно было
// проверить в тестах.

import { clamp } from './random.js';

export const MAP_BASE = 'data/';

// Читаем карту в браузере. Возвращает { meta, n, cell, height, snow }.
export async function loadMap(base = MAP_BASE, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') throw new Error('нет fetch — карту не загрузить');
  const metaUrl = base + 'terrain.json';
  const metaRes = await fetchImpl(metaUrl);
  if (!metaRes.ok) throw new Error(`карта не найдена: ${metaUrl} (${metaRes.status})`);
  const meta = await metaRes.json();

  const n = meta.size | 0;
  if (!n) throw new Error('в terrain.json нет size');

  const get = async (name, bytes) => {
    const res = await fetchImpl(base + name);
    if (!res.ok) throw new Error(`нет файла ${name} (${res.status})`);
    const buf = await res.arrayBuffer();
    if (buf.byteLength < bytes) throw new Error(`${name} короче ожидаемого`);
    return buf;
  };
  const [hb, sb] = await Promise.all([get('terrain_height.bin', n * n * 2), get('terrain_snow.bin', n * n)]);

  const u16 = new Uint16Array(hb);
  const lo = Number(meta.heightMin) || 0;
  const span = (Number(meta.heightMax) || 0) - lo || 1;
  const height = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) height[i] = lo + (u16[i] / 65535) * span;

  const snow8 = new Uint8Array(sb);
  const snow = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) snow[i] = snow8[i] / 255;

  return { meta, n, cell: Number(meta.cell) || 10, height, snow, min: lo, max: lo + span };
}

// Из карты делаем рельеф в «мировых» координатах игры.
//
// Мир игры: x — поперёк долины (0 — середина прохода), z — вдоль, от 0 и вперёд.
// Мы привязываем мировой x=0 к осевой линии прохода, поэтому долина всегда
// оказывается прямо под конём, как бы эта линия ни виляла на карте.
export function createMapTerrain(map, options = {}) {
  const meta = map.meta || {};
  const { n, cell, height, snow } = map;

  const path = Array.isArray(meta.corridorPath) ? meta.corridorPath : [];
  const pathStep = Number(meta.corridorStep) || cell;
  const pathZ0 = path.length ? path[0][0] : 0;

  const play = meta.play || { startZ: 0, length: 900 };
  const startZ = options.startZ ?? play.startZ;
  const zLen = options.length ?? play.length ?? 900;

  // Насколько сжать долину ПОПЕРЁК. На карте дно долины широкое (стены в
  // ~500 м), и в игре горы уходили бы за горизонт. Сжимаем ось x — стены
  // подходят вплотную, а длина заезда (z) остаётся прежней.
  const stretchX = clamp(Number(options.stretchX ?? 0.55), 0.15, 1.0);

  function alongPath(zMap, idx) {
    if (!path.length) return idx === 2 ? 30 : 0;
    const t = (zMap - pathZ0) / pathStep;
    const i = Math.max(0, Math.min(path.length - 2, Math.floor(t)));
    const f = clamp(t - i, 0, 1);
    return path[i][idx] + (path[i + 1][idx] - path[i][idx]) * f;
  }
  const corridorCenter = (zMap) => alongPath(zMap, 1);
  const corridorHalf = (zMap) => alongPath(zMap, 2);

  function sampleField(field, mx, mz) {
    const fx = clamp(mx / cell, 0, n - 1.0001);
    const fz = clamp(mz / cell, 0, n - 1.0001);
    const x0 = fx | 0;
    const z0 = fz | 0;
    const tx = fx - x0;
    const tz = fz - z0;
    const i = z0 * n + x0;
    const a = field[i];
    const b = field[i + 1];
    const c = field[i + n];
    const d = field[i + n + 1];
    return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
  }

  function toMap(x, z) {
    const zMap = startZ + z;
    return { mx: corridorCenter(zMap) + x / stretchX, mz: zMap };
  }

  // Старт держим на нуле высоты, чтобы «пол» заезда был привычным.
  const baseY = (() => {
    const p = toMap(0, 0);
    return sampleField(height, p.mx, p.mz);
  })();

  function heightAt(x, z) {
    const p = toMap(x, z);
    return sampleField(height, p.mx, p.mz) - baseY;
  }
  function snowAt(x, z) {
    const p = toMap(x, z);
    return sampleField(snow, p.mx, p.mz);
  }
  function gradientAt(x, z, d = 2) {
    const hx = (heightAt(x + d, z) - heightAt(x - d, z)) / (2 * d);
    const hz = (heightAt(x, z + d) - heightAt(x, z - d)) / (2 * d);
    return { dx: hx, dz: hz };
  }

  // Границы езды: ширина прохода плюс немного плеч, чтобы было где разойтись.
  // corridorHalf — в метрах карты, поэтому переводим в мировые через stretchX.
  let maxHalf = 0;
  for (let z = 0; z <= zLen; z += 6) maxHalf = Math.max(maxHalf, corridorHalf(startZ + z));
  const rideHalfX = clamp(Math.round(maxHalf * stretchX) + 13, 16, 60);

  const zMin = 0;
  const zMax = zLen;
  const bounds = { minX: -rideHalfX, maxX: rideHalfX, minZ: -20, maxZ: zLen - 6 };

  const terrain = {
    kind: 'map',
    options: { ...options },
    seed: options.seed ?? 0,
    stretchX,
    halfX: rideHalfX,
    zMin,
    zMax,
    startZ,
    zLen,
    cell,
    mountains: true,
    bounds,
    corridorHalf,
    corridorCenter,
    // Полуширина прохода (дороги) в МИРОВЫХ метрах на данном z. Мир сжат
    // поперёк в stretchX раз, поэтому карту переводим обратно тем же множителем.
    // По этой полосе врезан ровный проход — по нему скачет конь, деревьев там нет.
    corridorHalfWorld(z) {
      return corridorHalf(startZ + z) * stretchX;
    },
    heightAt,
    snowAt,
    gradientAt,
    slopeAlong(x, z, heading) {
      const g = gradientAt(x, z);
      return g.dx * Math.sin(heading) + g.dz * Math.cos(heading);
    },
    proximityToWall(x) {
      return clamp(Math.abs(x) / rideHalfX, 0, 1);
    },
    clampToBounds(x, z) {
      const cx = clamp(x, bounds.minX, bounds.maxX);
      const cz = clamp(z, bounds.minZ, bounds.maxZ);
      return { x: cx, z: cz, clamped: cx !== x || cz !== z };
    },
  };

  terrain.mesh = buildMapMesh(terrain, options.mesh);
  return terrain;
}

// Меш далеко вокруг заезда: и долина, и горы по бортам.
// Цвет каждой вершины: где снег — белый, где круча — серый камень.
export function buildMapMesh(terrain, view = {}) {
  const xHalf = view.halfX ?? 1300;
  const zFrom = view.zFrom ?? terrain.zMin - 900;
  const zTo = view.zTo ?? terrain.zMax + 1200;
  const cell = view.cell ?? 8;

  const cols = Math.floor((xHalf * 2) / cell) + 1;
  const rows = Math.floor((zTo - zFrom) / cell) + 1;
  const positions = new Float32Array(cols * rows * 3);
  const colors = new Float32Array(cols * rows * 3);
  const indices = new Uint32Array((cols - 1) * (rows - 1) * 6);

  const rock = [0.55, 0.55, 0.58];
  const snowC = [0.95, 0.975, 1.0];
  let p = 0;
  for (let r = 0; r < rows; r++) {
    const z = zFrom + r * cell;
    for (let c = 0; c < cols; c++) {
      const x = -xHalf + c * cell;
      positions[p] = x;
      positions[p + 1] = terrain.heightAt(x, z);
      positions[p + 2] = z;
      const s = clamp(terrain.snowAt(x, z) * 1.25, 0, 1);
      colors[p] = rock[0] + (snowC[0] - rock[0]) * s;
      colors[p + 1] = rock[1] + (snowC[1] - rock[1]) * s;
      colors[p + 2] = rock[2] + (snowC[2] - rock[2]) * s;
      p += 3;
    }
  }
  let i = 0;
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      const b = a + 1;
      const d = a + cols;
      const e = d + 1;
      indices[i++] = a;
      indices[i++] = d;
      indices[i++] = b;
      indices[i++] = b;
      indices[i++] = d;
      indices[i++] = e;
    }
  }
  return { positions, colors, indices, cols, rows, vertexCount: cols * rows };
}
