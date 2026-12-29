// src/sim/forest.js — ЛЕС. Расстановка ёлок и камней, без графики.
//
// На выходе — список препятствий { x, z, y, radius, height, scale, type }.
// Этого достаточно и для столкновений (езда), и для отрисовки кубиками.

import { makeRandom } from './random.js';

export function generateForest(opts = {}) {
  const {
    seed = 101,
    terrain,
    count = 220,
    rocks = 0.18, // доля камней
    minGap = 7, // минимальный просвет между стволами
    campfires = [], // не ставим лес на костёр
    spawn = { x: 0, z: 0, radius: 18 }, // и не на старт
  } = opts;

  const rnd = makeRandom(seed);
  const bounds = terrain ? terrain.bounds : { minX: -115, maxX: 115, minZ: -120, maxZ: 340 };
  const list = [];
  const maxTries = count * 25;
  let tries = 0;

  while (list.length < count && tries < maxTries) {
    tries++;
    // Держимся подальше от бортов: там горы.
    const x = rnd.range(bounds.minX + 8, bounds.maxX - 8);
    const z = rnd.range(bounds.minZ - 20, bounds.maxZ + 20);

    if (Math.hypot(x - spawn.x, z - spawn.z) < spawn.radius) continue;
    if (campfires.some((c) => Math.hypot(x - c.x, z - c.z) < 9)) continue;

    let ok = true;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (Math.hypot(x - o.x, z - o.z) < minGap) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;

    const isRock = rnd() < rocks;
    if (isRock) {
      const s = rnd.range(1.1, 2.6);
      list.push({
        type: 'rock',
        x,
        z,
        y: terrain ? terrain.heightAt(x, z) : 0,
        radius: s * 0.75,
        height: s * 0.8,
        scale: s,
        yaw: rnd.range(0, Math.PI),
      });
    } else {
      const s = rnd.range(0.85, 1.5);
      list.push({
        type: 'tree',
        x,
        z,
        y: terrain ? terrain.heightAt(x, z) : 0,
        radius: 1.15 * s, // ствол + лапы: объезжать надо чуть заранее
        height: 9 * s,
        scale: s,
        yaw: rnd.range(0, Math.PI),
      });
    }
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
