// src/sim/deer.js — ОЛЕНИ. Чистая логика: пасутся, бродят, убегают от всадника.

import { makeRandom, clamp, wrapAngle } from './random.js';

export function createDeer(opts = {}) {
  const { seed = 505, terrain, count = 6 } = opts;
  const rnd = makeRandom(seed);
  const bounds = terrain ? terrain.bounds : { minX: -110, maxX: 110, minZ: -110, maxZ: 330 };
  const herd = { terrain, bounds, list: [], rnd };
  for (let i = 0; i < count; i++) {
    const x = rnd.range(bounds.minX + 10, bounds.maxX - 10);
    const z = rnd.range(20, bounds.maxZ - 10);
    herd.list.push({
      x,
      z,
      y: terrain ? terrain.heightAt(x, z) : 0,
      heading: rnd.range(-Math.PI, Math.PI),
      speed: 0,
      state: 'graze',
      timer: rnd.range(1, 4),
      bob: 0,
      scale: rnd.range(0.85, 1.15),
    });
  }
  return herd;
}

export function stepDeer(herd, dt, ctx = {}) {
  const horse = ctx.horse;
  const fleeRadius = ctx.fleeRadius ?? 26;
  const rnd = herd.rnd;

  for (const d of herd.list) {
    const dx = d.x - horse.x;
    const dz = d.z - horse.z;
    const dist = Math.hypot(dx, dz);

    if (dist < fleeRadius) {
      // Убегаем: разворот от всадника и рысь/галоп.
      d.state = 'flee';
      d.timer = 2.2;
      const away = Math.atan2(-dx, -dz);
      const diff = wrapAngle(away - d.heading);
      d.heading = wrapAngle(d.heading + clamp(diff, -3 * dt, 3 * dt));
      d.speed = clamp(dist < 12 ? 14 : 9, 0, 14);
    } else {
      d.timer -= dt;
      if (d.timer <= 0) {
        if (d.state === 'flee') d.state = 'graze';
        d.state = rnd() < 0.45 ? 'walk' : 'graze';
        d.timer = rnd.range(1.5, 5);
        if (rnd() < 0.6) d.heading = rnd.range(-Math.PI, Math.PI);
      }
      d.speed = d.state === 'walk' ? 1.6 : 0;
    }

    d.x += Math.sin(d.heading) * d.speed * dt;
    d.z += Math.cos(d.heading) * d.speed * dt;
    d.bob += d.speed * dt * 2.2;
    if (herd.terrain) d.y = herd.terrain.heightAt(d.x, d.z);

    // Не выбегаем за долину.
    const b = herd.bounds;
    if (d.x < b.minX || d.x > b.maxX || d.z < b.minZ || d.z > b.maxZ) {
      d.heading = wrapAngle(d.heading + Math.PI + rnd.range(-0.4, 0.4));
      d.x = clamp(d.x, b.minX, b.maxX);
      d.z = clamp(d.z, b.minZ, b.maxZ);
    }
  }
  return herd;
}
