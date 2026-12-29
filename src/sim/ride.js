// src/sim/ride.js — ЕЗДА. Чистая физика коня, без графики.
//
// Модель простая и предсказуемая:
//   • газ (throttle) задаёт ЖЕЛАЕМЫЙ аллюр: стоит -> шаг -> рысь -> галоп.
//   • скорость подтягивается к желаемой с ограниченным ускорением.
//   • поворот: turn(аллюр) * steer, на месте конь разворачивается (осаживание/пивот).
//   • уклон в гору тормозит, с горы немного разгоняет.
//   • препятствия (елка, камень) не «стена», а отталкивание: конь плавно отворачивает,
//     а если упёрся — выбирает сторону и обходит её до конца.
//
// Всё, что делает stepRide, детерминировано: одинаковые входы => одинаковый результат.

import { clamp, wrapAngle, angleDiff, moveTowards } from './random.js';

export const GAITS = [
  { id: 'stand', name: 'стоит', speed: 0, turn: 2.0, accel: 9, decel: 7, stride: 0 },
  { id: 'walk', name: 'шаг', speed: 3.2, turn: 1.8, accel: 4.5, decel: 6, stride: 0.55 },
  { id: 'trot', name: 'рысь', speed: 7.4, turn: 1.35, accel: 5.5, decel: 6, stride: 0.85 },
  { id: 'gallop', name: 'галоп', speed: 13.0, turn: 1.0, accel: 6.5, decel: 5.5, stride: 1.25 },
];
export const BACK_GAIT = { id: 'back', name: 'пятится', speed: -2.6, turn: 1.6, accel: 5, decel: 7, stride: 0.5 };
export const GAIT_BY_ID = Object.fromEntries([...GAITS, BACK_GAIT].map((g) => [g.id, g]));

export const THROTTLE_TIERS = [
  { upTo: 0.1, gait: 'stand' },
  { upTo: 0.45, gait: 'walk' },
  { upTo: 0.8, gait: 'trot' },
  { upTo: Infinity, gait: 'gallop' },
];

export const DEFAULT_RIDE = {
  x: 0,
  z: 0,
  heading: 0, // 0 => смотрим в +Z; вперёд = (sin h, cos h)
  speed: 0,
  maxSpeed: 13,
  lookAhead: 9,
  coneDeg: 62,
  avoidGain: 0.95,
  pushGain: 1.0,
  turnCost: 0.35, // потеря скорости на крутом повороте
  slopeGain: 0.95,
  minSlopeFactor: 0.55,
  maxSlopeFactor: 1.12,
};

// Какой аллюр просит газ. Без 'gaits' (ступень 0) газ идёт напрямую в скорость.
export function gaitFromThrottle(throttle, useGaits = true, maxSpeed = 13) {
  if (throttle <= -0.12) return BACK_GAIT;
  if (!useGaits) {
    const m = clamp(throttle, 0, 1);
    if (m <= 0.02) return GAITS[0];
    return { id: 'gallop', name: 'ход', speed: m * maxSpeed, turn: 1.5, accel: 6, decel: 6, stride: 1 };
  }
  const m = clamp(throttle, 0, 1);
  for (const tier of THROTTLE_TIERS) if (m < tier.upTo) return GAIT_BY_ID[tier.gait];
  return GAIT_BY_ID.gallop;
}

export function createRideState(opts = {}) {
  const o = { ...DEFAULT_RIDE, ...opts };
  const terrain = o.terrain;
  const x = o.x ?? 0;
  const z = o.z ?? 0;
  return {
    x,
    z,
    y: terrain ? terrain.heightAt(x, z) : 0,
    heading: o.heading ?? 0,
    speed: o.speed ?? 0,
    gait: 'stand',
    gaitName: 'стоит',
    targetSpeed: 0,
    turnRate: 0,
    stride: 0,
    distance: 0,
    pitch: 0,
    roll: 0,
    lean: 0,
    bump: 0,
    // объезд препятствия
    avoiding: false,
    avoidSide: 1,
    avoidTimer: 0,
    blocked: false,
    // настройки (можно менять по ступеням)
    cfg: { ...o },
    terrain,
  };
}

// Ищем ближайшее препятствие внутри конуса перед конём.
export function findBlockingObstacle(state, obstacles, lookAhead = 9, coneDeg = 62) {
  const fx = Math.sin(state.heading);
  const fz = Math.cos(state.heading);
  const cosCone = Math.cos((coneDeg * Math.PI) / 180);
  let best = null;
  for (let i = 0; i < obstacles.length; i++) {
    const o = obstacles[i];
    const ox = o.x - state.x;
    const oz = o.z - state.z;
    const dist = Math.hypot(ox, oz) - (o.radius || 1);
    if (dist > lookAhead) continue;
    const along = ox * fx + oz * fz;
    if (along < -0.5) continue; // позади — не мешает
    const norm = Math.hypot(ox, oz) || 1e-6;
    if (along / norm < cosCone) continue; // мимо конуса
    if (!best || dist < best.dist) best = { obstacle: o, dist, lateral: ox * fz - oz * fx, along, index: i };
  }
  return best;
}

export function stepRide(state, input, dt, ctx = {}) {
  const cfg = { ...state.cfg, ...ctx };
  const terrain = cfg.terrain || state.terrain;
  const obstacles = cfg.obstacles || [];
  const useGaits = cfg.useGaits !== false;
  const useAvoidance = cfg.useAvoidance === true && obstacles.length > 0;

  const throttle = clamp(input.throttle ?? 0, -1, 1);
  const inputSteer = clamp(input.steer ?? 0, -1, 1);

  // 1. Желаемый аллюр и скорость.
  const gait = gaitFromThrottle(throttle, useGaits, cfg.maxSpeed);
  const slope = terrain ? terrain.slopeAlong(state.x, state.z, state.heading) : 0;
  // 2. Уклон: в гору тяжелее, с горы легче.
  const slopeFactor = clamp(1 - slope * cfg.slopeGain, cfg.minSlopeFactor, cfg.maxSlopeFactor);
  let targetSpeed = gait.speed * slopeFactor;
  if (input.brake) targetSpeed *= 0.4;

  // 3. Объезд препятствий — добавляем «своё» руление к рулю игрока.
  let avoidSteer = 0;
  let obstacleAhead = null;
  if (useAvoidance) {
    obstacleAhead = findBlockingObstacle(state, obstacles, cfg.lookAhead, cfg.coneDeg);
    if (state.avoiding) {
      state.avoidTimer -= dt;
      const stillThere = findBlockingObstacle(state, obstacles, 3.2, 80);
      if (!stillThere || state.avoidTimer <= 0) {
        state.avoiding = false;
        state.avoidTimer = 0;
      } else {
        // Держим выбранную сторону, пока не объедем — без метаний из стороны в сторону.
        avoidSteer = state.avoidSide * cfg.avoidGain * 0.9;
      }
    }
    if (!state.avoiding && obstacleAhead) {
      const o = obstacleAhead.obstacle;
      const close = obstacleAhead.dist < (o.radius || 1) + 1.8;
      let side = Math.abs(obstacleAhead.lateral) < 0.05 ? 1 : Math.sign(obstacleAhead.lateral);
      if (close) {
        state.avoiding = true;
        state.avoidSide = side;
        state.avoidTimer = 1.4;
        avoidSteer = side * cfg.avoidGain * 0.9;
      } else {
        const urgency = clamp(1 - obstacleAhead.dist / cfg.lookAhead, 0, 1);
        avoidSteer = side * cfg.avoidGain * urgency * 0.85;
      }
      state.blocked = close;
    } else if (!state.avoiding) {
      state.blocked = false;
    }
  }

  // 4. Поворот.
  const steer = clamp(inputSteer + avoidSteer, -1, 1);
  const speedRatio = clamp(Math.abs(state.speed) / 13, 0, 1);
  const turnAllow = Math.abs(state.speed) < 0.4 ? gait.turn * 0.85 : gait.turn * (1 - 0.25 * speedRatio);
  state.turnRate = -steer * turnAllow; // steer>0 (вправо) => heading уменьшается
  state.heading = wrapAngle(state.heading + state.turnRate * dt);

  // 5. Скорость с ограниченным ускорением/торможением.
  const dv = targetSpeed - state.speed;
  const rate = Math.abs(targetSpeed) < Math.abs(state.speed) ? gait.decel : gait.accel;
  state.speed = moveTowards(state.speed, targetSpeed, rate * dt);
  // Крутой поворот на ходу немного съедает скорость — конь «закладывает дугу».
  if (Math.abs(state.speed) > 2 && Math.abs(steer) > 0.35) {
    state.speed *= 1 - cfg.turnCost * Math.abs(steer) * dt;
  }
  state.speed = clamp(state.speed, -Math.abs(BACK_GAIT.speed), cfg.maxSpeed);

  // 6. Движение по земле.
  const fx = Math.sin(state.heading);
  const fz = Math.cos(state.heading);
  const dx = fx * state.speed * dt;
  const dz = fz * state.speed * dt;
  let nx = state.x + dx;
  let nz = state.z + dz;

  const b = terrain ? terrain.clampToBounds(nx, nz) : { x: nx, z: nz, clamped: false };
  if (b.clamped) {
    state.speed *= 0.75;
    state.bump = 1;
  } else if (state.bump > 0) {
    state.bump = Math.max(0, state.bump - dt * 2);
  }
  nx = b.x;
  nz = b.z;

  // 7. Мягкое выталкивание из ствола: конь не входит в дерево, а скользит вдоль.
  if (useAvoidance) {
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      const ox = nx - o.x;
      const oz = nz - o.z;
      const d = Math.hypot(ox, oz);
      const minD = (o.radius || 1) + 0.55;
      if (d < minD && d > 1e-5) {
        const push = minD - d;
        nx += (ox / d) * push * cfg.pushGain;
        nz += (oz / d) * push * cfg.pushGain;
        state.speed *= 0.9;
      }
    }
  }

  state.x = nx;
  state.z = nz;
  const travelled = Math.hypot(dx, dz);
  state.distance += travelled;
  state.stride += travelled * gait.stride * 2.4;

  if (terrain) {
    state.y = terrain.heightAt(state.x, state.z);
    const g = terrain.gradientAt(state.x, state.z);
    const slopeAhead = g.dx * Math.sin(state.heading) + g.dz * Math.cos(state.heading);
    const rightX = -Math.cos(state.heading);
    const rightZ = Math.sin(state.heading);
    const slopeRight = g.dx * rightX + g.dz * rightZ;
    // Наклон корпуса: нос в гору поднимается, на косогоре — крен (только вид).
    state.pitchTarget = -Math.atan(slopeAhead);
    state.rollTarget = Math.atan(slopeRight) * 0.8;
  } else {
    state.pitchTarget = 0;
    state.rollTarget = 0;
  }

  state.gait = gait.id;
  state.gaitName = gait.name;
  state.targetSpeed = targetSpeed;
  state.throttle = throttle;
  state.inputSteer = inputSteer;
  state.avoidSteer = avoidSteer;
  state.blocked = state.blocked || (obstacleAhead ? obstacleAhead.dist < (obstacleAhead.obstacle.radius || 1) + 1.8 : false);
  return state;
}
