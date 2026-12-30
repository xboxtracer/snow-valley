// src/sim/world.js — ЕЗДА + ЦЕЛЬ (мир целиком, без картинки).
//
// Это единственное место, где сходятся рельеф, лес, костры, лавина и олени.
// Отрисовка (src/view/*) только читает это состояние — значит, всю игру можно
// проверить в tests/tests.html, не поднимая ни одного пикселя.

import { makeRandom } from './random.js';
import { createTerrain } from './terrain.js';
import { generateForest, blockingSubset } from './forest.js';
import { createRideState, stepRide, GAIT_BY_ID } from './ride.js';
import { createCampfires, updateCampfires, countLit, findTarget } from './campfires.js';
import { createAvalanche, stepAvalanche, gapToHorse } from './avalanche.js';
import { createDeer, stepDeer } from './deer.js';
import { getStage } from '../stage.js';
import { stepInput, createInput } from './controls.js';

export const RULES = {
  timeLimit: 75,
  firesTotal: 8,
  igniteRadius: 8,
  spawn: { x: 0, z: 0 },
  bestKey: 'snow-valley.best',
};

export function createWorld({ stage = 0, seed = 20261229, storage = null, map = null } = {}) {
  const world = {
    stage: getStage(stage),
    seed,
    storage,
    map,
    rules: { ...RULES },
    input: createInput(),
    events: [],
    best: readBest(storage),
  };
  resetWorld(world);
  return world;
}

export function resetWorld(world) {
  const st = world.stage;
  const terrain = createTerrain({
    seed: world.seed,
    mountains: st.has('mountains'),
    map: world.map,
  });
  world.terrain = terrain;

  world.campfires = st.has('campfires')
    ? createCampfires({ seed: world.seed + 21, terrain, count: world.rules.firesTotal })
    : [];

  // Лес: сажаем весь (десятки тысяч ёлок — их рисует один вызов), но для езды и
  // камеры держим только ближнюю к проходу полосу — иначе каждый шаг перебирает всё.
  world.trees = st.has('obstacles')
    ? generateForest({
        seed: world.seed + 7,
        terrain,
        campfires: world.campfires,
        spawn: { ...world.rules.spawn, radius: 20 },
      })
    : [];
  world.obstacles = blockingSubset(world.trees, terrain);

  world.ride = createRideState({
    terrain,
    x: world.rules.spawn.x,
    z: world.rules.spawn.z,
    heading: 0,
  });

  world.avalanche = st.has('avalanche') ? createAvalanche({ z: -45 }) : null;
  world.deer = st.has('deer') ? createDeer({ seed: world.seed + 33, terrain, count: 6 }) : null;

  world.status = 'ready'; // ready | running | win | lose
  world.reason = null;
  world.elapsed = 0;
  world.timeLeft = world.rules.timeLimit;
  world.lit = 0;
  world.buried = 0;
  world.target = null;
  world.events.length = 0;

  refreshDerived(world);
  return world;
}

// Ближайший костёр, дистанция до лавины и прочее, что нужно интерфейсу.
export function refreshDerived(world) {
  world.lit = countLit(world.campfires);
  world.target = world.campfires.length ? findTarget(world.campfires, world.ride) : null;
  world.avalancheGap = world.avalanche ? Math.max(0, gapToHorse(world.avalanche, world.ride.z)) : null;
  return world;
}

// Один шаг симуляции. input — { throttle, steer } (можно и без него: мир возьмёт свой).
export function stepWorld(world, input = null, dt = 1 / 60) {
  const st = world.stage;
  world.events.length = 0;
  if (world.status === 'win' || world.status === 'lose') return world.events;

  let cmd = input;
  if (!cmd) {
    stepInput(world.input, dt);
    cmd = world.input;
  }
  const pressing = Math.abs(cmd.throttle ?? 0) > 0.02 || Math.abs(cmd.steer ?? 0) > 0.02;

  // Заезд стартует с первым нажатием — вместе с ним идёт лавина.
  if (world.status === 'ready') {
    const waitsForPlayer = st.has('avalanche') || st.has('campfires');
    if (!waitsForPlayer || pressing) {
      world.status = 'running';
      world.events.push({ type: 'start' });
    }
  }

  if (world.status === 'running') {
    world.elapsed += dt;
    if (st.has('hud') || st.has('avalanche') || st.has('campfires')) {
      world.timeLeft = Math.max(0, world.rules.timeLimit - world.elapsed);
    }
  }

  // 1. Конь.
  stepRide(world.ride, cmd, dt, {
    terrain: world.terrain,
    obstacles: world.obstacles,
    useGaits: st.has('gaits'),
    useAvoidance: st.has('obstacles'),
    maxSpeed: 13,
  });

  // 2. Олени.
  if (world.deer) stepDeer(world.deer, dt, { horse: world.ride, fleeRadius: 26 });

  // 3. Лавина.
  let avalancheZ = -Infinity;
  if (world.avalanche && world.status !== 'ready') {
    const res = stepAvalanche(world.avalanche, dt, { horseZ: world.ride.z });
    avalancheZ = world.avalanche.z;
    if (res.caught) {
      world.status = world.lit >= world.rules.firesTotal ? 'win' : 'lose';
      world.reason = world.status === 'lose' ? 'caught' : world.reason;
      world.events.push({ type: 'caught', gap: 0 });
    }
  }

  // 4. Костры: зажигание и «засыпано».
  if (world.campfires.length) {
    const ev = updateCampfires(world.campfires, world.ride, {
      igniteRadius: world.rules.igniteRadius,
      avalancheZ,
      now: world.elapsed,
    });
    for (const f of ev.lit) world.events.push({ type: 'lit', fire: f, lit: countLit(world.campfires) });
    for (const f of ev.buried) world.events.push({ type: 'buried', fire: f });
    world.lit = countLit(world.campfires);
    world.buried = world.campfires.reduce((n, f) => n + (f.buried ? 1 : 0), 0);
  }

  // 5. Итоги заезда.
  if (world.status === 'running') {
    if (world.campfires.length && world.lit >= world.rules.firesTotal) {
      world.status = 'win';
      world.events.push({ type: 'win', time: world.elapsed });
    } else if (world.timeLeft <= 0 && world.campfires.length) {
      world.status = 'lose';
      world.reason = 'time';
      world.events.push({ type: 'lose', reason: 'time' });
    }
  }

  if (world.status === 'win' || world.status === 'lose') saveBest(world);
  refreshDerived(world);
  return world.events;
}

// --- Лучший заезд -----------------------------------------------------------

export function readBest(storage) {
  const empty = { lit: 0, time: null, win: false, runs: 0 };
  if (!storage) return empty;
  try {
    const raw = storage.getItem(RULES.bestKey);
    return raw ? { ...empty, ...JSON.parse(raw) } : empty;
  } catch {
    return empty;
  }
}

export function saveBest(world) {
  const best = world.best || (world.best = readBest(world.storage));
  best.runs = (best.runs || 0) + 1;
  const finished = world.status === 'win' || world.status === 'lose';
  if (!finished) return best;
  if (world.lit > best.lit) best.lit = world.lit;
  if (world.status === 'win' && (!best.win || best.time == null || world.elapsed < best.time)) {
    best.win = true;
    best.time = Number(world.elapsed.toFixed(2));
  }
  if (world.storage) {
    try {
      world.storage.setItem(RULES.bestKey, JSON.stringify(best));
    } catch {
      /* не сохранилось — не критично */
    }
  }
  return best;
}

// Удобно для тестов: прогнать N секунд с постоянным газом.
export function simulate(world, seconds, cmd, dt = 1 / 60) {
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i++) stepWorld(world, cmd, dt);
  return world;
}

export { GAIT_BY_ID };
