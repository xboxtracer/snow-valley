// src/sim/forest.js — ЛЕС. Посадка деревьев «диском Пуассона» (переменный радиус).
//
// У каждого дерева свой круг, в который не может встать другое дерево. Круги разные:
// у старой ели ~6 м, у молодой ~2 м. Порядок посадки — от больших к маленьким: большие
// занимают места первыми, молодняк набивается в промежутки. На дороге, на крутых склонах
// и на скалах деревьев нет; на опушке (у дороги) реже, в глубине гуще.
//
// Чистый код: ни three.js, ни DOM. Только математика рельефа и ПСЧ — значит, лес
// можно проверить в tests.html, не поднимая ни одного пикселя.
//
// На выходе — список препятствий { type, x, z, y, radius, height, yaw, size }:
//   • type: 'tree' (ель) или 'rock' (валун);
//   • radius — круг: и место для соседей, и кромка кроны, и объезд для коня;
//   • height — высота (для отрисовки).

import { makeRandom, smoothstep } from './random.js';

export const FOREST = {
  // Сколько деревьев хотим на настоящем рельефе и предел для процедурного
  // (там места меньше — сажаем, пока не кончится, но не больше предела).
  target: 50000,
  targetSmall: 2600,

  // Где сажать нельзя/реже.
  maxSlope: 1.25, // тангенс уклона: круче — деревьев нет (≈51°)
  treeline: 0.6, // к предельному уклону лес редеет (мягкая граница леса)
  minSnow: 0.3, // ниже по снегу — голая скала, деревьев нет
  roadClear: 2.5, // отступ от кромки дороги
  plainLaneHalf: 16, // на процедурном рельефе дороги нет — держим ровную полосу 32 м
  edgeRamp: 55, // на сколько метров от дороги лес набирает полную густоту
  edgeSpacing: 1.5, // на опушке деревья стоят реже: зазор растёт до +150% круга

  spawnClear: 20, // не сажаем на старт
  fireClear: 9, // и не на костёр

  rockCount: 26, // валуны у дороги — препятствия для езды

  // Ядро отрисовки кроны: радиус -> высота.
  heightRatio: 3.4,

  // Размеры. radius — круг в метрах, weight — какая доля всех деревьев такой величины.
  // Идём по списку сверху вниз: сначала самые большие.
  sizes: [
    { name: 'old', radius: 6.0, weight: 0.04 },
    { name: 'big', radius: 4.5, weight: 0.1 },
    { name: 'mid', radius: 3.0, weight: 0.2 },
    { name: 'young', radius: 2.0, weight: 0.66 },
  ],

  jitter: 0.15, // разброс радиуса вокруг номинала (±15%)

  // Область посадки на настоящем рельефе (по миру, метры). По x — ширина долины
  // с бортами, по z — от края кадра за спиной до края кадра впереди.
  domain: { xMin: -700, xMax: 700, zMin: -900, zMax: 2100 },
};

export const treeHeightFor = (radius) => radius * FOREST.heightRatio;

// ---------------------------------------------------------------------------
// Решётка для быстрого поиска соседей (чтобы не перебирать всё на каждое дерево).
class PointGrid {
  constructor(cell, maxRadius) {
    this.cell = Math.max(1, cell);
    this.maxRadius = maxRadius;
    this.map = new Map();
  }
  key(cx, cz) {
    return (cx + 4096) * 8192 + (cz + 4096);
  }
  insert(x, z, idx) {
    const k = this.key(Math.floor(x / this.cell), Math.floor(z / this.cell));
    const b = this.map.get(k);
    if (b) b.push(idx);
    else this.map.set(k, [idx]);
  }
  // Есть ли уже посаженное дерево ближе, чем searchR + радиус соседа.
  // searchR — радиус нового дерева, раздутый на опушке (там деревья стоят реже).
  blocked(x, z, searchR, items) {
    const c = this.cell;
    const span = searchR + this.maxRadius;
    for (let cz = Math.floor((z - span) / c); cz <= Math.floor((z + span) / c); cz++) {
      for (let cx = Math.floor((x - span) / c); cx <= Math.floor((x + span) / c); cx++) {
        const b = this.map.get(this.key(cx, cz));
        if (!b) continue;
        for (let i = 0; i < b.length; i++) {
          const o = items[b[i]];
          const dx = x - o.x;
          const dz = z - o.z;
          const r = searchR + o.radius;
          if (dx * dx + dz * dz < r * r) return true;
        }
      }
    }
    return false;
  }
}

// ---------------------------------------------------------------------------
export function generateForest(opts = {}) {
  const {
    seed = 101,
    terrain,
    count,
    campfires = [],
    spawn = { x: 0, z: 0, radius: FOREST.spawnClear },
    rocks = FOREST.rockCount,
    domain: domainOpt = null,
  } = opts;

  const F = FOREST;
  const isMap = !!terrain && terrain.kind === 'map';
  const rnd = makeRandom(seed);
  const list = [];

  const maxRadius = F.sizes[0].radius * (1 + F.jitter);
  const maxSearch = maxRadius * (1 + F.edgeSpacing) + maxRadius; // худший случай: круг + зазор + сосед
  const grid = new PointGrid(maxSearch, maxRadius);

  const bounds = terrain ? terrain.bounds : { minX: -115, maxX: 115, minZ: -120, maxZ: 340 };
  const domain = domainOpt
    ? domainOpt
    : isMap
      ? F.domain
      : { xMin: bounds.minX, xMax: bounds.maxX, zMin: bounds.minZ, zMax: bounds.maxZ };

  const slopeAt = (x, z) => {
    if (!terrain || !terrain.gradientAt) return 0;
    const g = terrain.gradientAt(x, z);
    return Math.hypot(g.dx, g.dz);
  };

  // Полуширина свободной от леса полосы вокруг осевой линии: у настоящего
  // рельефа это дорога, у процедурного — просто ровная просека.
  const laneHalf = (z) => (isMap ? terrain.corridorHalfWorld(z) : F.plainLaneHalf);

  // Годится ли место: не старт, не костёр, не дорога (если ёлка), не круча и не скала.
  function evalSpot(x, z, onRoad = false) {
    if (Math.hypot(x - spawn.x, z - spawn.z) < spawn.radius) return null;
    for (let i = 0; i < campfires.length; i++) {
      const c = campfires[i];
      if (Math.hypot(x - c.x, z - c.z) < F.fireClear) return null;
    }
    if (!onRoad && Math.abs(x) < laneHalf(z) + F.roadClear) return null;
    const slope = slopeAt(x, z);
    if (slope > F.maxSlope) return null;
    if (terrain && terrain.snowAt && terrain.snowAt(x, z) < F.minSnow) return null;
    return slope;
  }

  // Насколько реже сажать в этом месте. 1 — вплотную (круги касаются), больше —
  // с зазором. На опушке (у дороги) зазор растёт, у границы леса по склону — тоже.
  function spacing(x, z, slope) {
    let s = 1;
    const d = Math.abs(x) - (laneHalf(z) + F.roadClear);
    s += F.edgeSpacing * (1 - smoothstep(0, F.edgeRamp, d));
    s += 0.5 * smoothstep(F.maxSlope * F.treeline, F.maxSlope, slope);
    return s;
  }

  // Маска годных мест по крупной сетке: в каждой клетке — уклон (или -1, если
  // сажать нельзя). Отбор кандидатов сводится к одному чтению массива, без рельефа.
  const maskCell = 6;
  const mx0 = Math.floor(domain.xMin / maskCell);
  const mz0 = Math.floor(domain.zMin / maskCell);
  const mw = Math.floor(domain.xMax / maskCell) - mx0 + 1;
  const mh = Math.floor(domain.zMax / maskCell) - mz0 + 1;
  const mask = new Float32Array(mw * mh).fill(-1);
  for (let j = 0; j < mh; j++) {
    for (let i = 0; i < mw; i++) {
      const s = evalSpot((mx0 + i + 0.5) * maskCell, (mz0 + j + 0.5) * maskCell);
      if (s !== null) mask[j * mw + i] = s;
    }
  }

  const target = Number.isFinite(count) ? Math.max(0, Math.round(count)) : isMap ? F.target : F.targetSmall;

  // Сажаем проходами: от больших к молодым. Большие занимают места первыми,
  // молодняк набивается в промежутки — пока есть куда.
  for (const size of F.sizes) {
    const cap = Math.round(target * size.weight);
    if (cap <= 0) continue;
    const maxTries = cap * 60 + 8000;
    const stall = cap * 30 + 20000; // если столько бросков кряду мимо — места кончились
    let made = 0;
    let waste = 0;
    for (let t = 0; t < maxTries && made < cap && waste < stall; t++) {
      const x = rnd.range(domain.xMin, domain.xMax);
      const z = rnd.range(domain.zMin, domain.zMax);
      const i = Math.floor(x / maskCell) - mx0;
      const j = Math.floor(z / maskCell) - mz0;
      if (i < 0 || j < 0 || i >= mw || j >= mh) {
        waste++;
        continue;
      }
      const slope = mask[j * mw + i];
      if (slope < 0) {
        waste++;
        continue;
      }
      const radius = size.radius * (1 + rnd.range(-F.jitter, F.jitter));
      const searchR = radius * spacing(x, z, slope);
      if (grid.blocked(x, z, searchR, list)) {
        waste++;
        continue;
      }
      if (evalSpot(x, z) === null) {
        waste++;
        continue;
      }
      list.push({
        type: 'tree',
        size: size.name,
        x,
        z,
        y: terrain ? terrain.heightAt(x, z) : 0,
        radius,
        height: treeHeightFor(radius),
        yaw: rnd.range(0, Math.PI * 2),
      });
      grid.insert(x, z, list.length - 1);
      made++;
      waste = 0;
    }
  }

  // Валуны — препятствия у дороги (там, где ёлок нет, чтобы не спорить за место).
  const rockRnd = makeRandom(seed + 991);
  for (let made = 0, t = 0; made < rocks && t < rocks * 120; t++) {
    const x = rockRnd.range(bounds.minX + 4, bounds.maxX - 4);
    const z = rockRnd.range(bounds.minZ + 4, bounds.maxZ - 4);
    if (evalSpot(x, z, true) === null) continue;
    if (isMap && Math.abs(x) > terrain.corridorHalfWorld(z) + 14) continue;
    const radius = rockRnd.range(1.1, 2.6) * 0.75;
    if (grid.blocked(x, z, radius, list)) continue;
    list.push({
      type: 'rock',
      size: 'rock',
      x,
      z,
      y: terrain ? terrain.heightAt(x, z) : 0,
      radius,
      height: radius * 1.5,
      yaw: rockRnd.range(0, Math.PI),
    });
    grid.insert(x, z, list.length - 1);
    made++;
  }

  return list;
}

// Куда смотрит ближайшее препятствие — для отладки и для проверок.
export function nearestObstacle(list, x, z) {
  let best = null;
  for (const o of list) {
    const d = Math.hypot(o.x - x, o.z - z) - o.radius;
    if (!best || d < best.d) best = { o, d };
  }
  return best;
}

// Пересекаются ли круги двух деревьев (для проверок диска Пуассона).
export function circlesOverlap(a, b) {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  const r = a.radius + b.radius;
  return dx * dx + dz * dz < r * r - 1e-6;
}

// Препятствия для езды и камеры: только та полоса, до которой конь и камера
// реально могут дотянуться. Лес целиком (десятки тысяч ёлок) рисуем, но каждый
// шаг по нему не перебираем — иначе объезд и камера тонут в переборе.
export function blockingSubset(list, terrain, opts = {}) {
  if (!terrain || !terrain.bounds) return list;
  const b = terrain.bounds;
  const m = opts.margin ?? 8;
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    if (o.x < b.minX - m || o.x > b.maxX + m) continue;
    if (o.z < b.minZ - m || o.z > b.maxZ + m) continue;
    out.push(o);
  }
  return out;
}
