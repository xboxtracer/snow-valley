// src/sim/campfires.js — КОСТРЫ (цели). Чистая логика: где стоят, зажжён ли, засыпан ли.
//
// Всаднику достаточно проскакать рядом с фонарём — костёр вспыхивает.
// Костёр, до которого дошла лавина, засыпан: если он не горел, он потерян.

import { makeRandom } from './random.js';

export function createCampfires(opts = {}) {
  const { seed = 202, terrain, count = 8, zFrom = 50, zTo = 290 } = opts;
  const rnd = makeRandom(seed);
  const list = [];
  const step = (zTo - zFrom) / Math.max(1, count - 1);
  for (let i = 0; i < count; i++) {
    // Змейка по долине: то влево, то вправо — приходится вертеть головой.
    const side = i % 2 === 0 ? 1 : -1;
    const z = zFrom + step * i + rnd.range(-6, 6);
    const x = side * rnd.range(8, 22);
    list.push({
      id: i,
      x,
      z,
      y: terrain ? terrain.heightAt(x, z) : 0,
      lit: false,
      buried: false,
      order: i + 1,
      litAt: null,
    });
  }
  return list;
}

// Возвращает события: какие костры зажглись этим шагом и какие засыпало.
export function updateCampfires(fires, ride, opts = {}) {
  const { igniteRadius = 7, avalancheZ = -Infinity } = opts;
  const events = { lit: [], buried: [] };
  for (const f of fires) {
    if (!f.buried && avalancheZ >= f.z) {
      f.buried = true;
      events.buried.push(f);
      continue;
    }
    if (!f.lit && !f.buried && Math.hypot(ride.x - f.x, ride.z - f.z) <= igniteRadius) {
      f.lit = true;
      f.litAt = opts.now ?? null;
      events.lit.push(f);
    }
  }
  return events;
}

export const countLit = (fires) => fires.reduce((n, f) => n + (f.lit ? 1 : 0), 0);

// Ближайший костёр, до которого ещё есть смысл скакать.
export function findTarget(fires, ride) {
  let best = null;
  for (const f of fires) {
    if (f.lit || f.buried) continue;
    const d = Math.hypot(ride.x - f.x, ride.z - f.z);
    if (!best || d < best.distance) best = { fire: f, index: f.id, distance: d, x: f.x, z: f.z };
  }
  return best;
}
