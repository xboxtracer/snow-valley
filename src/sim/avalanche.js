// src/sim/avalanche.js — ЛАВИНА. Чистая логика фронта.
//
// Фронт идёт вдоль долины (+Z). Скорость = разгон по времени + догоняющая поправка:
//   сильно оторвался  -> прибавляет;
//   совсем рядом      -> чуть сбавляет (даёт шанс вырваться).
// Кострам, оставшимся позади фронта, конец.

export const DEFAULT_AVALANCHE = {
  z: -45,
  speed0: 3.0, // начальная скорость, м/с
  ramp: 0.13, // прибавка скорости за секунду
  maxSpeed: 22,
  veryFarGap: 85, // совсем оторвался — догоняет всерьёз
  veryFarBoost: 1.6,
  farGap: 48, // оторвался заметно
  farBoost: 1.25,
  nearGap: 11, // подошла вплотную — сбавляет, даёт вырваться
  nearEase: 0.88,
  minSpeed: 2.0,
};

export function createAvalanche(opts = {}) {
  const cfg = { ...DEFAULT_AVALANCHE, ...opts };
  return {
    cfg,
    z: cfg.z,
    speed: cfg.speed0,
    elapsed: 0,
    caught: false,
    booster: 1,
  };
}

// ctx: { horse: {z}, targetGapHint }
export function stepAvalanche(av, dt, ctx = {}) {
  const c = av.cfg;
  av.elapsed += dt;

  const horseZ = ctx.horseZ ?? av.z;
  const gap = horseZ - av.z;

  let speed = c.speed0 + c.ramp * av.elapsed;
  speed = Math.min(speed, c.maxSpeed);

  let booster = 1;
  if (gap > c.veryFarGap) booster = c.veryFarBoost;
  else if (gap > c.farGap) booster = c.farBoost;
  else if (gap < c.nearGap) booster = c.nearEase;
  av.booster = booster;

  speed = Math.max(c.minSpeed, speed * booster);
  av.speed = speed;
  av.z += speed * dt;

  if (av.z >= horseZ) av.caught = true;
  return { gap, speed, caught: av.caught, booster };
}

export const gapToHorse = (av, horseZ) => horseZ - av.z;
