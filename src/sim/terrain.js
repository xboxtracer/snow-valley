// src/sim/terrain.js — РЕЛЬЕФ долины. Чистая математика, без three.js и DOM.
//
// Долина вытянута вдоль +Z: впереди подъём в гору, по бортам — стены.
// Пока ступень < 1, рельеф плоский (mountains: false) — ступень 0 работает всегда.
//
// Наружу: createTerrain({...}) -> { heightAt, slopeAt, gradientAt, clampToBounds, mesh }
// mesh — простые массивы вершин/индексов, чтобы отрисовка была отдельно от рельефа.

import { fbm2, clamp, smoothstep } from './random.js';
import { createMapTerrain } from './heightmap.js';

export const DEFAULTS = {
  seed: 1337,
  halfX: 190, // половина ширины долины по X
  zMin: -150,
  zMax: 380,
  cell: 6, // шаг сетки для меша
  mountains: false, // включается со ступени 1
  mountainHeight: 105,
  riseUp: 52, // насколько дальний конец долины выше ближнего
  bumpAmp: 14,
  rideMargin: 0.62, // какая доля ширины доступна для езды
  map: null, // готовая карта из tools/erode.py (если есть)
};

export function createTerrain(options = {}) {
  const o = { ...DEFAULTS, ...options };

  // Если готова вырезанная водой карта (tools/erode.py) — берём настоящий рельеф.
  // Иначе всё как прежде: до ступени 1 земля плоская, и ступень 0 работает всегда.
  if (o.map && o.mountains) return createMapTerrain(o.map, { seed: o.seed });

  const seed = o.seed | 0;

  function heightAt(x, z) {
    if (!o.mountains) return 0; // плоская ступень: 0..8
    const side = Math.min(1, Math.abs(x) / o.halfX);
    // Борта долины. Середина (до ~55% ширины) остаётся проходимой.
    const wall = o.mountainHeight * Math.pow(smoothstep(0.55, 1.0, side), 1.35);
    // Общий подъём долины к дальнему концу.
    const along = clamp((z - o.zMin) / (o.zMax - o.zMin), 0, 1);
    const rise = o.riseUp * along * along;
    // Крупные бугры и гряды, сильнее у бортов.
    const n = fbm2(x * 0.011, z * 0.011, seed, 3) - 0.5;
    const bumps = n * o.bumpAmp * (0.45 + 1.6 * side);
    // Мелкая рябь, чтобы плоскость не выглядела натянутой.
    const ripple = (fbm2(x * 0.055, z * 0.055, seed + 91, 2) - 0.5) * 1.6;
    return wall + rise + bumps + ripple;
  }

  function gradientAt(x, z, d = 2) {
    const hx = (heightAt(x + d, z) - heightAt(x - d, z)) / (2 * d);
    const hz = (heightAt(x, z + d) - heightAt(x, z - d)) / (2 * d);
    return { dx: hx, dz: hz };
  }

  const rideHalfX = o.halfX * o.rideMargin;
  const rideZMin = o.zMin + 25;
  const rideZMax = o.zMax - 35;

  const terrain = {
    options: o,
    seed,
    halfX: o.halfX,
    zMin: o.zMin,
    zMax: o.zMax,
    cell: o.cell,
    mountains: o.mountains,
    bounds: { minX: -rideHalfX, maxX: rideHalfX, minZ: rideZMin, maxZ: rideZMax },
    heightAt,
    gradientAt,
    // Уклон вдоль направления движения (положительный = в гору).
    slopeAlong(x, z, heading) {
      const g = gradientAt(x, z);
      return g.dx * Math.sin(heading) + g.dz * Math.cos(heading);
    },
    // Насколько близко к стенке борта: 0 — центр, 1 — упёрлись.
    proximityToWall(x) {
      return clamp(Math.abs(x) / rideHalfX, 0, 1);
    },
    clampToBounds(x, z) {
      return {
        x: clamp(x, -rideHalfX, rideHalfX),
        z: clamp(z, rideZMin, rideZMax),
        clamped: x !== clamp(x, -rideHalfX, rideHalfX) || z !== clamp(z, rideZMin, rideZMax),
      };
    },
  };

  terrain.mesh = buildMeshData(terrain);
  return terrain;
}

// Простые массивы для отрисовки: позиции (x,y,z) и индексы треугольников.
export function buildMeshData(terrain) {
  const { halfX, zMin, zMax, cell, heightAt } = terrain;
  const cols = Math.floor((halfX * 2) / cell) + 1;
  const rows = Math.floor((zMax - zMin) / cell) + 1;
  const positions = new Float32Array(cols * rows * 3);
  const indices = new Uint32Array((cols - 1) * (rows - 1) * 6);
  let p = 0;
  for (let r = 0; r < rows; r++) {
    const z = zMin + r * cell;
    for (let c = 0; c < cols; c++) {
      const x = -halfX + c * cell;
      positions[p++] = x;
      positions[p++] = heightAt(x, z);
      positions[p++] = z;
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
  return { positions, indices, cols, rows, vertexCount: cols * rows };
}
