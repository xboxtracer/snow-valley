// tests/tests.js — ПРОВЕРКИ ЕЗДЫ И ПРАВИЛ БЕЗ КАРТИНКИ.
//
// Ни одного обращения к three.js или DOM: только src/sim/* и src/stage.js.
// Открывается как tests.html (нужен локальный сервер, см. serve.py).

import { createTerrain } from '../src/sim/terrain.js';
import { generateForest, circlesOverlap, blockingSubset, FOREST } from '../src/sim/forest.js';
import { createWorld, stepWorld, simulate, resetWorld } from '../src/sim/world.js';
import { createRideState, stepRide, gaitFromThrottle, findBlockingObstacle } from '../src/sim/ride.js';
import { createCampfires, updateCampfires, findTarget } from '../src/sim/campfires.js';
import { createAvalanche, stepAvalanche } from '../src/sim/avalanche.js';
import { createInput, setKeys, setStick, stepInput, stickToInput } from '../src/sim/controls.js';
import {
  createGaitState,
  stepGait,
  gaitWeights,
  dominantGait,
  legPose,
  bodyPose,
  riderPost,
  GAIT_FOOTFALL,
  LEGS,
} from '../src/sim/gait.js';
import { createMapTerrain, loadMap } from '../src/sim/heightmap.js';
import { getStage } from '../src/stage.js';

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'условие не выполнено');
}
const near = (a, b, tol, msg) => assert(Math.abs(a - b) <= tol, `${msg || 'значение'}: ${a} вместо ${b} (±${tol})`);

const FLAT = () => createTerrain({ seed: 1 });
const HILLS = () => createTerrain({ seed: 1, mountains: true });

// ---------------------------------------------------------------- рельеф

test('Рельеф: ступень 0 — ровная земля', () => {
  const t = FLAT();
  assert(t.heightAt(0, 0) === 0, 'в центре не 0');
  assert(t.heightAt(80, 200) === 0, 'на краю не 0');
});

test('Рельеф: с горами борта выше середины долины', () => {
  const t = HILLS();
  const middle = t.heightAt(0, 50);
  const wall = t.heightAt(185, 50);
  assert(wall > middle + 40, `борт ${wall} должен быть заметно выше середины ${middle}`);
});

test('Рельеф: дальний конец долины выше ближнего', () => {
  const t = HILLS();
  assert(t.heightAt(0, 300) > t.heightAt(0, 0) + 15, 'нет подъёма в гору');
});

test('Рельеф: границы езды зажимают всадника в долине', () => {
  const t = FLAT();
  const b = t.clampToBounds(99999, -99999);
  assert(b.clamped === true, 'не отметил зажим');
  assert(b.x <= t.bounds.maxX && b.z >= t.bounds.minZ, 'вышел за границы');
});

// ------------------------------------------------- рельеф, вырезанный водой

// Собираем искусственную карту: ровный проход по центру, борта по краям.
function fakeMap(n = 64, cell = 10) {
  const centerM = 320;
  const heights = new Uint16Array(n * n);
  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      const d = Math.abs(x * cell - centerM);
      const h = d < 30 ? 100 : 100 + (d - 30) * 0.6;
      heights[z * n + x] = Math.round((h / 1000) * 65535);
    }
  }
  const snow = new Uint8Array(n * n).fill(200);
  const meta = {
    size: n,
    cell,
    heightMin: 0,
    heightMax: 1000,
    corridorPath: [
      [0, centerM, 30],
      [(n - 1) * cell, centerM, 30],
    ],
    corridorStep: (n - 1) * cell,
    play: { startZ: 0, length: (n - 6) * cell },
  };
  const fetchImpl = async (url) => {
    if (url.endsWith('terrain.json')) return { ok: true, json: async () => meta };
    if (url.endsWith('terrain_height.bin')) return { ok: true, arrayBuffer: async () => heights.buffer };
    if (url.endsWith('terrain_snow.bin')) return { ok: true, arrayBuffer: async () => snow.buffer };
    return { ok: false, status: 404 };
  };
  return { meta, n, cell, heights, snow, fetchImpl };
}

test('Карта: loadMap читает json и оба .bin', async () => {
  const { meta, n, heights, fetchImpl } = fakeMap();
  const map = await loadMap('data/', fetchImpl);
  assert(map.n === n, `размер карты ${map.n} вместо ${n}`);
  assert(map.cell === meta.cell, 'шаг сетки не тот');
  assert(map.height.length === n * n && map.snow.length === n * n, 'массивы не той длины');
  const mid = map.height[Math.floor(n / 2) * n + Math.floor(n / 2)];
  near(mid, 100, 2, 'высота прохода');
  assert(map.height[Math.floor(n / 2) * n + 2] > 100 + 80, 'борт не поднялся');
});

test('Карта: долина ровная, борта высокие, края зажаты', async () => {
  const { fetchImpl } = fakeMap();
  const t = createMapTerrain(await loadMap('data/', fetchImpl));
  const mid = t.heightAt(0, 300);
  assert(Math.abs(mid) < 1, `середина прохода не на нуле: ${mid}`);
  assert(t.heightAt(200, 300) > mid + 80, 'борт не выше прохода');
  assert(Math.abs(t.heightAt(15, 300) - mid) < 2, 'внутри прохода нет ровного места');
  const b = t.clampToBounds(1e6, 1e6);
  assert(b.clamped && b.x <= t.bounds.maxX, 'границы не зажимают');
  const m = t.mesh;
  assert(m.positions.length === m.cols * m.rows * 3, 'меш карты собран неверно');
  assert(m.colors && m.colors.length === m.positions.length, 'нет цвета вершин');
});

test('Карта: мир со ступенью 1 едет по настоящему рельефу', async () => {
  const { fetchImpl } = fakeMap();
  const map = await loadMap('data/', fetchImpl);
  const world = createWorld({ stage: 1, seed: 5, map });
  assert(world.terrain.kind === 'map', 'рельеф не карта');
  simulate(world, 2, { throttle: 1, steer: 0 });
  assert(world.ride.z > 1, 'конь не поехал');
  assert(world.terrain.bounds.minX <= world.ride.x && world.ride.x <= world.terrain.bounds.maxX, 'конь вне границ');
});

// ---------------------------------------------------------------- аллюры

test('Аллюры: газ задаёт ход', () => {
  assert(gaitFromThrottle(0).id === 'stand', 'нулевой газ — не «стоит»');
  assert(gaitFromThrottle(0.2).id === 'walk', 'малый газ — не шаг');
  assert(gaitFromThrottle(0.6).id === 'trot', 'средний газ — не рысь');
  assert(gaitFromThrottle(1).id === 'gallop', 'полный газ — не галоп');
  assert(gaitFromThrottle(-0.5).id === 'back', 'назад — не осаживание');
});

test('Аллюры: рысь и галоп быстрее шага', () => {
  const run = (throttle) => {
    const world = createWorld({ stage: 0, seed: 5 });
    simulate(world, 7, { throttle, steer: 0 });
    return world.ride.speed;
  };
  const walk = run(0.2);
  const trot = run(0.6);
  const gallop = run(1);
  near(walk, 3.2, 0.5, 'шаг');
  near(trot, 7.4, 0.6, 'рысь');
  near(gallop, 13, 0.8, 'галоп');
  assert(walk < trot && trot < gallop, 'скорости не растут');
});

test('Без нажатий конь стоит на месте', () => {
  const world = createWorld({ stage: 0, seed: 5 });
  const x0 = world.ride.x;
  const z0 = world.ride.z;
  simulate(world, 3, { throttle: 0, steer: 0 });
  assert(world.ride.speed === 0, `скорость ${world.ride.speed}, а конь должен стоять`);
  assert(world.ride.x === x0 && world.ride.z === z0, 'конь уехал сам по себе');
  assert(world.ride.gait === 'stand', 'аллюр не «стоит»');
});

test('Отпустил газ — останавливается', () => {
  const world = createWorld({ stage: 0, seed: 5 });
  simulate(world, 4, { throttle: 1, steer: 0 });
  assert(world.ride.speed > 10, 'не разогнался');
  simulate(world, 3, { throttle: 0, steer: 0 });
  assert(world.ride.speed === 0, `после отпускания скорость ${world.ride.speed}`);
});

test('Осаживание: конь пятится', () => {
  const world = createWorld({ stage: 0, seed: 5 });
  simulate(world, 3, { throttle: -0.85, steer: 0 });
  assert(world.ride.speed < 0, 'скорость не отрицательная');
  assert(world.ride.z < -1, 'конь не отъехал назад');
  assert(world.ride.gait === 'back', 'аллюр не «пятится»');
});

test('Разворот на месте: всадник поворачивает, не смещаясь', () => {
  const world = createWorld({ stage: 0, seed: 5 });
  simulate(world, 1.5, { throttle: 0, steer: 1 });
  assert(Math.abs(world.ride.heading) > 1, 'не повернул');
  assert(Math.hypot(world.ride.x, world.ride.z) < 0.2, 'укатился при развороте');
});

// ---------------------------------------------------------------- живой конь и препятствия

test('Езда без препятствий: никакого объезда', () => {
  const world = createWorld({ stage: 0, seed: 5 });
  simulate(world, 5, { throttle: 1, steer: 0 });
  assert(world.obstacles.length === 0, 'на ступени 0 не должно быть леса');
  assert(!world.ride.avoiding, 'объезд включился без причины');
  assert(world.ride.x === 0, 'конь свернул сам');
});

test('Дерево: конь не входит в ствол, а отворачивает', () => {
  const terrain = FLAT();
  const tree = { x: 0, z: 30, radius: 1.2, type: 'tree' };
  const obstacles = [tree];
  const state = createRideState({ terrain, x: 0, z: 0, heading: 0 });
  let minDist = Infinity;
  let maxDeviation = 0;
  let avoided = false;
  for (let i = 0; i < 60 * 12; i++) {
    stepRide(state, { throttle: 0.6, steer: 0 }, 1 / 60, { terrain, obstacles, useAvoidance: true });
    const d = Math.hypot(state.x - tree.x, state.z - tree.z);
    minDist = Math.min(minDist, d);
    maxDeviation = Math.max(maxDeviation, Math.abs(state.x));
    if (state.avoiding) avoided = true;
  }
  assert(minDist >= tree.radius + 0.45, `конь влез в ствол: ${minDist.toFixed(2)} при радиусе ${tree.radius}`);
  assert(maxDeviation > 1, `конь не отвернул (смещение ${maxDeviation.toFixed(2)})`);
  assert(avoided, 'режим объезда не включался');
  assert(state.z > 30, 'конь так и не проехал мимо дерева');
});

test('Обход упорно держит одну сторону, а не мечется', () => {
  const terrain = FLAT();
  const tree = { x: 0, z: 25, radius: 1.2, type: 'tree' };
  const state = createRideState({ terrain, x: 0, z: 0, heading: 0 });
  const sides = new Set();
  for (let i = 0; i < 60 * 10; i++) {
    stepRide(state, { throttle: 0.6, steer: 0 }, 1 / 60, { terrain, obstacles: [tree], useAvoidance: true });
    if (state.avoiding) sides.add(state.avoidSide);
  }
  assert(sides.size === 1, `объезд менял сторону: ${[...sides]}`);
});

test('Камень тоже объезжается', () => {
  const terrain = FLAT();
  const rock = { x: 3, z: 26, radius: 1.6, type: 'rock' };
  const state = createRideState({ terrain, x: 0, z: 0, heading: 0 });
  let minDist = Infinity;
  for (let i = 0; i < 60 * 12; i++) {
    stepRide(state, { throttle: 1, steer: 0 }, 1 / 60, { terrain, obstacles: [rock], useAvoidance: true });
    minDist = Math.min(minDist, Math.hypot(state.x - rock.x, state.z - rock.z));
  }
  assert(minDist >= rock.radius + 0.45, `конь влез в камень: ${minDist.toFixed(2)}`);
});

test('Лес генерируется детерминированно и не ставится на костёр', () => {
  const terrain = FLAT();
  const fires = createCampfires({ seed: 2, terrain, count: 8 });
  const a = generateForest({ seed: 9, terrain, count: 120, campfires: fires });
  const b = generateForest({ seed: 9, terrain, count: 120, campfires: fires });
  assert(a.length === b.length && a[0].x === b[0].x, 'лес разный при одном seed');
  for (const f of fires) {
    assert(!a.some((o) => Math.hypot(o.x - f.x, o.z - f.z) < 9), 'елка выросла на костре');
  }
  assert(!a.some((o) => Math.hypot(o.x, o.z) < 18), 'елка выросла на старте');
});

// ---------------------------------------------------------------- лес: диск Пуассона

// Настоящий рельеф грузим один раз на все проверки леса.
let _realMap = null;
async function realMap() {
  if (!_realMap) _realMap = await loadMap();
  return _realMap;
}

test('Лес: круги деревьев не пересекаются (диск Пуассона)', async () => {
  const t = createMapTerrain(await realMap());
  const forest = generateForest({
    seed: 42,
    terrain: t,
    count: 4000,
    rocks: 0,
    domain: { xMin: -340, xMax: 340, zMin: -200, zMax: 900 },
  });
  assert(forest.length > 500, `лес почти пуст: ${forest.length}`);
  const cell = 7;
  const grid = new Map();
  const key = (cx, cz) => (cx + 4096) * 8192 + (cz + 4096);
  forest.forEach((o, i) => {
    const k = key(Math.floor(o.x / cell), Math.floor(o.z / cell));
    const b = grid.get(k);
    if (b) b.push(i);
    else grid.set(k, [i]);
  });
  let bad = 0;
  for (let i = 0; i < forest.length; i++) {
    const a = forest[i];
    const R = a.radius + 6.2;
    for (let cz = Math.floor((a.z - R) / cell); cz <= Math.floor((a.z + R) / cell); cz++) {
      for (let cx = Math.floor((a.x - R) / cell); cx <= Math.floor((a.x + R) / cell); cx++) {
        const b = grid.get(key(cx, cz));
        if (!b) continue;
        for (const j of b) if (j > i && circlesOverlap(a, forest[j])) bad++;
      }
    }
  }
  assert(bad === 0, `круги пересекаются: ${bad} пар`);
});

test('Лес: ни на дороге, ни на скале, ни на круче', async () => {
  const t = createMapTerrain(await realMap());
  const forest = generateForest({
    seed: 7,
    terrain: t,
    count: 4000,
    rocks: 0,
    domain: { xMin: -420, xMax: 420, zMin: -200, zMax: 900 },
  });
  assert(forest.length > 500, 'лес пуст');
  for (const o of forest) {
    assert(Math.abs(o.x) >= t.corridorHalfWorld(o.z) + FOREST.roadClear - 1e-6, 'ёлка на дороге');
    const g = t.gradientAt(o.x, o.z);
    assert(Math.hypot(g.dx, g.dz) <= FOREST.maxSlope + 1e-6, `ёлка на круче ${Math.hypot(g.dx, g.dz).toFixed(2)}`);
    assert(t.snowAt(o.x, o.z) >= FOREST.minSnow - 1e-6, 'ёлка на голой скале');
  }
});

test('Лес: на опушке реже, чем в глубине', async () => {
  const t = createMapTerrain(await realMap());
  const forest = generateForest({
    seed: 3,
    terrain: t,
    count: 9000,
    rocks: 0,
    domain: { xMin: -320, xMax: 320, zMin: 0, zMax: 700 },
  });
  const band = (a, b) => forest.filter((o) => Math.abs(o.x) >= a && Math.abs(o.x) < b).length;
  const edge = band(20, 45);
  const deep = band(90, 170);
  assert(deep > edge * 1.1, `в глубине не гуще: опушка ${edge}, глубина ${deep}`);
});

test('Под рукой — только ближняя полоса леса, а сам лес — весь', async () => {
  // На процедурном рельефе доступна вся долина, поэтому препятствия — весь лес.
  const world = createWorld({ stage: 2, seed: 5 });
  assert(world.trees.length > 200, `на ступени 2 нет леса: ${world.trees.length}`);
  assert(world.obstacles.length > 0, 'нет препятствий');
  assert(world.obstacles.length <= world.trees.length, 'препятствий больше леса');
  const set = new Set(world.trees);
  for (const o of world.obstacles) assert(set.has(o), 'препятствие не из леса');

  // На настоящем рельефе лес большой, а езде доступна лишь узкая полоса у прохода.
  const t = createMapTerrain(await realMap());
  const forest = generateForest({
    seed: 1,
    terrain: t,
    count: 6000,
    rocks: 0,
    domain: { xMin: -320, xMax: 320, zMin: -200, zMax: 900 },
  });
  const near = blockingSubset(forest, t);
  assert(near.length > 0, 'полоса препятствий пуста');
  assert(near.length < forest.length / 3, `полоса не режет: ${near.length} из ${forest.length}`);
  for (const o of near) assert(Math.abs(o.x) <= t.bounds.maxX + 8.001, 'в полосу попал далёкий');
});

// ---------------------------------------------------------------- костры и цель

test('Костёр зажигается, когда всадник проскакал рядом', () => {
  const world = createWorld({ stage: 0, seed: 5 });
  const fire = world.campfires[0];
  stepWorld(world, { throttle: 0.2, steer: 0 }, 1 / 60); // старт заезда
  // Проскакиваем мимо костра.
  world.ride.x = fire.x;
  world.ride.z = fire.z - 12;
  simulate(world, 3, { throttle: 1, steer: 0 });
  assert(fire.lit || world.lit > 0, 'костёр не зажёгся');
});

test('Метка ведёт к ближайшему незажжённому костру', () => {
  const world = createWorld({ stage: 0, seed: 5 });
  const t1 = findTarget(world.campfires, world.ride);
  assert(t1 && t1.distance > 0, 'нет цели');
  world.campfires[0].lit = true;
  const t2 = findTarget(world.campfires, world.ride);
  assert(t2.index !== 0, 'метка осталась на зажжённом костре');
});

test('Восемь костров — победа', () => {
  const world = createWorld({ stage: 0, seed: 5 });
  stepWorld(world, { throttle: 0.2, steer: 0 }, 1 / 60);
  for (const f of world.campfires) {
    world.ride.x = f.x;
    world.ride.z = f.z;
    stepWorld(world, { throttle: 0, steer: 0 }, 1 / 60);
  }
  assert(world.lit === 8, `зажглось ${world.lit} из 8`);
  assert(world.status === 'win', `статус ${world.status}`);
});

test('Время вышло за 75 секунд — заезд окончен', () => {
  const world = createWorld({ stage: 0, seed: 5 });
  world.avalanche = null; // проверяем только правило времени: лавину убираем, иначе она догонит стоящего
  simulate(world, 76, { throttle: 0.03, steer: 0 });
  assert(world.timeLeft === 0, `осталось ${world.timeLeft}`);
  assert(world.status === 'lose' && world.reason === 'time', `статус ${world.status}/${world.reason}`);
});

// ---------------------------------------------------------------- лавина

test('Лавина стоит, пока не нажали', () => {
  const world = createWorld({ stage: 0, seed: 5 });
  simulate(world, 3, { throttle: 0, steer: 0 });
  assert(world.status === 'ready', `статус ${world.status}`);
  assert(world.avalanche.z === -45, `лавина уехала на ${world.avalanche.z}`);
});

test('Лавина стартует с первым нажатием', () => {
  const world = createWorld({ stage: 0, seed: 5 });
  stepWorld(world, { throttle: 0.2, steer: 0 }, 1 / 60);
  assert(world.status === 'running', 'заезд не начался');
  simulate(world, 1, { throttle: 0.2, steer: 0 });
  assert(world.avalanche.z > -45, 'лавина не тронулась');
});

test('Лавина разгоняется со временем', () => {
  const world = createWorld({ stage: 0, seed: 5 });
  simulate(world, 1, { throttle: 1, steer: 0 });
  const early = world.avalanche.speed;
  simulate(world, 39, { throttle: 1, steer: 0 });
  const late = world.avalanche.speed;
  assert(late > early + 4, `скорость почти не выросла: ${early.toFixed(1)} -> ${late.toFixed(1)}`);
});

test('Оторвался — лавина прибавляет; рядом — сбавляет', () => {
  const gapCase = (gap) => {
    const av = createAvalanche();
    return stepAvalanche(av, 0.1, { horseZ: av.z + gap }).booster;
  };
  assert(gapCase(4) === 0.88, `вплотную: поправка ${gapCase(4)}`);
  assert(gapCase(20) === 1, `вплотную-средне: поправка ${gapCase(20)}`);
  assert(gapCase(60) === 1.25, `оторвался: поправка ${gapCase(60)}`);
  assert(gapCase(140) === 1.6, `сильно оторвался: поправка ${gapCase(140)}`);
});

test('Стоящего всадника лавина догоняет', () => {
  const world = createWorld({ stage: 0, seed: 5 });
  simulate(world, 25, { throttle: 0.03, steer: 0 });
  assert(world.status === 'lose', `статус ${world.status}`);
  assert(world.reason === 'caught', `причина ${world.reason}`);
});

test('Костёр за фронтом лавины засыпан', () => {
  const terrain = FLAT();
  const fires = createCampfires({ seed: 3, terrain, count: 8 });
  const target = fires[0];
  const ev = updateCampfires(fires, { x: -500, z: -500 }, { avalancheZ: target.z + 1 });
  assert(target.buried, 'костёр не засыпан');
  assert(ev.buried.length === 1, 'событие о засыпании не пришло');
  assert(fires.slice(1).every((f) => !f.buried), 'засыпало лишние костры');
});

test('Засыпанный костёр нельзя зажечь', () => {
  const terrain = FLAT();
  const fires = createCampfires({ seed: 3, terrain, count: 8 });
  const f = fires[0];
  f.buried = true;
  const ev = updateCampfires(fires, { x: f.x, z: f.z }, { igniteRadius: 7 });
  assert(!f.lit && ev.lit.length === 0, 'засыпанный костёр зажёгся');
});

test('Победа важнее: если лавина застала у восьмого костра, заезд выигран', () => {
  const world = createWorld({ stage: 0, seed: 5 });
  stepWorld(world, { throttle: 0.2, steer: 0 }, 1 / 60);
  for (const f of world.campfires) {
    world.ride.x = f.x;
    world.ride.z = f.z;
    stepWorld(world, { throttle: 0, steer: 0 }, 1 / 60);
  }
  world.avalanche.z = world.ride.z;
  stepWorld(world, { throttle: 0, steer: 0 }, 1 / 60);
  assert(world.status === 'win', `статус ${world.status}`);
});

// ---------------------------------------------------------------- управление

test('Джойстик: чуть вперёд — шаг, дальше — рысь, до упора — галоп', () => {
  const step = (dy) => gaitFromThrottle(stickToInput(0, dy, 70).throttle).id;
  assert(step(18) === 'walk', `18px вперёд => ${step(18)}`);
  assert(step(48) === 'trot', `48px вперёд => ${step(48)}`);
  assert(step(70) === 'gallop', `до упора => ${step(70)}`);
  assert(step(-45) === 'back', `вниз => ${step(-45)}`);
  assert(gaitFromThrottle(stickToInput(0, 4, 70).throttle).id === 'stand', 'мёртвая зона не работает');
});

test('Джойстик: вбок — поворот, ручка возвращается в центр', () => {
  const right = stickToInput(60, 0, 70);
  assert(right.steer > 0.8, `вбок вправо: ${right.steer}`);
  assert(Math.abs(right.throttle) < 0.01, 'вбок дал газ');
  const centre = stickToInput(3, 3, 70);
  assert(centre.mag === 0 && centre.steer === 0, 'центр не нейтрален');
});

test('Клавиатура: W едет, S пятится, Shift — галоп', () => {
  const input = createInput();
  setKeys(input, new Set(['KeyW']));
  stepInput(input, 0.5);
  assert(input.throttle > 0.4 && input.throttle <= 0.62, `W дал ${input.throttle}`);
  assert(gaitFromThrottle(input.throttle).id === 'walk' || gaitFromThrottle(input.throttle).id === 'trot', 'W не даёт шаг/рысь');
  setKeys(input, new Set(['KeyW', 'ShiftLeft']));
  stepInput(input, 0.5);
  assert(input.throttle > 0.9, `W+Shift дал ${input.throttle}`);
  assert(gaitFromThrottle(input.throttle).id === 'gallop', 'W+Shift не галоп');
  setKeys(input, new Set(['KeyS']));
  stepInput(input, 1.2);
  assert(input.throttle < -0.5, `S дал ${input.throttle}`);
});

test('Клавиатура: A и D поворачивают в разные стороны', () => {
  const world = createWorld({ stage: 0, seed: 5 });
  const spin = (code) => {
    const w = createWorld({ stage: 0, seed: 5 });
    const input = createInput(); // один и тот же ввод на все кадры, как в игре
    setKeys(input, new Set([code]));
    for (let i = 0; i < 60; i++) {
      stepInput(input, 1 / 60);
      stepWorld(w, { throttle: 0, steer: input.steer }, 1 / 60);
    }
    return w.ride.heading;
  };
  const left = spin('KeyA');
  const right = spin('KeyD');
  assert(Math.sign(left) !== Math.sign(right), `A и D повернули в одну сторону: ${left}, ${right}`);
  assert(Math.abs(left) > 0.5 && Math.abs(right) > 0.5, 'поворот слишком слабый');
});

test('Стик перебивает клавиатуру, пока палец на джойстике', () => {
  const input = createInput();
  setKeys(input, new Set(['KeyS']));
  setStick(input, { throttle: 1, steer: 0, mag: 1 });
  stepInput(input, 0.2);
  assert(input.throttle > 0.9, `стик не перебил клавишу: ${input.throttle}`);
});

// ---------------------------------------------------------------- походки (ступень 3)

// Прогон походки при постоянной скорости: возвращает наборы «сколько ног в воздухе»
// и максимальное скольжение копыта на опоре (м).
function runGait(speed, seconds = 20) {
  const st = createGaitState();
  const dt = 1 / 60;
  let d = 0;
  const air = new Map();
  let frames = 0;
  for (let i = 0; i < Math.round(seconds / dt); i++) {
    d += speed * dt;
    stepGait(st, { speed, dt, legLength: 0.88, forwardDistance: d });
    if (i > 120) {
      air.set(st.airborne, (air.get(st.airborne) || 0) + 1);
      frames++;
    }
  }
  let slip = 0;
  for (const leg of LEGS) slip = Math.max(slip, st.slipMax[leg]);
  const share = (n) => (air.get(n) || 0) / frames;
  return { air, share, slip, state: st };
}

test('Походки: у каждой свой порядок копыт', () => {
  assert(GAIT_FOOTFALL.walk.order.length === 4, 'в шаге не 4 такта');
  assert(GAIT_FOOTFALL.walk.order.length === LEGS.length, 'в шаге должны участвовать все ноги');
  // Рысь — диагональные пары: передняя-левая ходит с задней-правой, и наоборот.
  assert(GAIT_FOOTFALL.trot.phase.fl === GAIT_FOOTFALL.trot.phase.hr, 'рысь не пара fl+hr');
  assert(GAIT_FOOTFALL.trot.phase.fr === GAIT_FOOTFALL.trot.phase.hl, 'рысь не пара fr+hl');
  // Галоп — 3 такта, порядок задняя → диагональ → передняя.
  assert(GAIT_FOOTFALL.gallop.order.length === 3, 'в галопе не 3 такта');
  assert(GAIT_FOOTFALL.gallop.phase.hr < GAIT_FOOTFALL.gallop.phase.fl, 'галоп не начинается с задней');
});

test('Походки: шаг — одна нога в воздухе, рысь — две', () => {
  const walk = runGait(1.0);
  assert(walk.share(1) > 0.98, `шаг: в воздухе не одна нога (${JSON.stringify([...walk.air])})`);
  const trot = runGait(3.5);
  assert(trot.share(2) > 0.9, `рысь: в воздухе не пара ног (${JSON.stringify([...trot.air])})`);
});

test('Походки: галоп — три такта и фаза висения (все четыре в воздухе)', () => {
  const gal = runGait(11.0);
  assert((gal.air.get(4) || 0) > 0, 'в галопе нет фазы висения');
  assert(gal.share(3) + gal.share(4) > 0.5, 'галоп не держит 3–4 ноги в воздухе');
});

test('Походки: копыто на снегу не скользит (≤ 2 см)', () => {
  for (const speed of [1, 2, 3, 4, 5, 7, 9, 11, 13]) {
    const r = runGait(speed);
    assert(r.slip <= 0.02, `скорость ${speed} м/с: копыто проехало ${(r.slip * 1000).toFixed(1)} мм`);
  }
});

test('Походки: скорость смешивает аллюры по порогам 2 и 5 м/с', () => {
  assert(dominantGait(1.2) === 'walk', 'до 2 м/с должен быть шаг');
  assert(dominantGait(3.5) === 'trot', 'до 5 м/с должна быть рысь');
  assert(dominantGait(9) === 'gallop', 'после 5 м/с должен быть галоп');
  const pure = gaitWeights(1.2);
  assert(pure.walk > 0.99, 'на 1.2 м/с аллюр не чистый шаг');
  const pure2 = gaitWeights(9);
  assert(pure2.gallop > 0.99, 'на 9 м/с аллюр не чистый галоп');
  // Смешивание плавное: знаменатель не рвётся, веса всегда в сумме 1.
  for (const v of [0, 1.9, 2.0, 2.1, 4.9, 5.0, 5.1, 13]) {
    const w = gaitWeights(v);
    near(w.walk + w.trot + w.gallop, 1, 1e-9, `сумма весов на ${v}`);
  }
});

test('Походки: всадник облегчается в рыси и садится в галопе', () => {
  assert(riderPost(3.5) > riderPost(1.0), 'в рыси всадник не поднимается');
  assert(riderPost(3.5) > 0.5, 'в рыси всадник почти не встаёт');
  assert(riderPost(11) < riderPost(3.5), 'в галопе всадник не садится');
});

test('Походки: поза ноги и корпуса — числа, а не NaN', () => {
  const st = createGaitState();
  let d = 0;
  for (let i = 0; i < 600; i++) {
    d += 4 * (1 / 60);
    stepGait(st, { speed: 4, dt: 1 / 60, legLength: 0.88, forwardDistance: d });
    for (const leg of LEGS) {
      const p = legPose(st, leg);
      assert(Number.isFinite(p.hipX) && Number.isFinite(p.kneeX) && Number.isFinite(p.pasternX), `нога ${leg}: угол не число`);
    }
    const b = bodyPose(st);
    assert(Number.isFinite(b.roll) && Number.isFinite(b.headNod), 'корпус: угол не число');
  }
});

// ---------------------------------------------------------------- ступени и целостность

test('Ступень 0 работает всегда: вся база, ровная долина', () => {
  const world = createWorld({ stage: 0, seed: 5 });
  // Ступень 0 — вся игра по первому промту: костры, лавина, олени есть; эрозии и леса нет.
  assert(world.terrain.heightAt(0, 0) === 0, 'ступень 0 должна быть на ровной земле');
  assert(world.campfires.length === 8, 'на ступени 0 нет костров');
  assert(world.avalanche, 'на ступени 0 нет лавины');
  assert(world.deer, 'на ступени 0 нет оленей');
  assert(world.obstacles.length === 0, 'на ступени 0 не должно быть леса');
  simulate(world, 6, { throttle: 1, steer: 0 });
  assert(world.ride.speed > 5, 'на ступени 0 конь не едет');
  assert(world.ride.z > 20, 'на ступени 0 конь не сместился');
  simulate(world, 4, { throttle: 0, steer: 0 });
  assert(world.ride.speed === 0, 'на ступени 0 конь не встал');
});

test('Ступени включаются по одной и накопительно', () => {
  const f = (i) => getStage(i).features;
  const BASE = ['gaits', 'joystick', 'campfires', 'avalanche', 'hud', 'deer', 'snow', 'polish'];
  // Ступень 0 — вся база по первому промту; эрозии и леса ещё нет.
  for (const name of BASE) assert(f(0).has(name), `на ступени 0 нет «${name}»`);
  assert(!f(0).has('mountains') && !f(0).has('obstacles'), 'эрозия или лес пришли на ступень 0');
  // 1 — гидроэрозия, 2 — лес, 3 — модели и походки.
  assert(f(1).has('mountains') && !f(1).has('obstacles'), 'эрозия не на своей ступени');
  assert(f(2).has('mountains') && f(2).has('obstacles'), 'лес не на своей ступени');
  assert(f(3).has('models'), 'ступень 3 без моделей');
  assert(getStage(99).index === 3, 'номер ступени не зажимается');
  // Накопительно: каждая ступень содержит предыдущую.
  for (let i = 1; i <= 3; i++) for (const name of f(i - 1)) assert(f(i).has(name), `ступень ${i} потеряла «${name}»`);
});

test('Ступень 1: в гору едешь медленнее, чем по ровному', () => {
  const flat = FLAT();
  const hills = HILLS();
  const flatRide = createRideState({ terrain: flat, x: 0, z: 300, heading: 0 });
  const hillRide = createRideState({ terrain: hills, x: 0, z: 300, heading: 0 });
  stepRide(flatRide, { throttle: 1, steer: 0 }, 1 / 60, { terrain: flat });
  stepRide(hillRide, { throttle: 1, steer: 0 }, 1 / 60, { terrain: hills });
  assert(hillRide.targetSpeed < flatRide.targetSpeed, `в гору быстрее: ${hillRide.targetSpeed} против ${flatRide.targetSpeed}`);
});

test('Олени пугаются всадника и убегают', () => {
  const world = createWorld({ stage: 0, seed: 5 });
  const deer = world.deer.list[0];
  deer.x = 2;
  deer.z = 2;
  const d0 = Math.hypot(deer.x - world.ride.x, deer.z - world.ride.z);
  simulate(world, 1, { throttle: 0.2, steer: 0 });
  const d1 = Math.hypot(deer.x - world.ride.x, deer.z - world.ride.z);
  assert(deer.state === 'flee', `олень не убегает: ${deer.state}`);
  assert(d1 > d0 - 1, 'олень побежал навстречу');
});

test('Один seed — один заезд (детерминизм)', () => {
  const script = [
    [2, { throttle: 1, steer: 0 }],
    [2, { throttle: 0.6, steer: 0.8 }],
    [3, { throttle: 1, steer: -0.4 }],
    [2, { throttle: -0.5, steer: 0 }],
  ];
  const run = () => {
    const world = createWorld({ stage: 3, seed: 777 });
    for (const [secs, cmd] of script) simulate(world, secs, cmd);
    return world;
  };
  const a = run();
  const b = run();
  near(a.ride.x, b.ride.x, 1e-9, 'x');
  near(a.ride.z, b.ride.z, 1e-9, 'z');
  near(a.lit, b.lit, 0, 'счёт');
});

test('Заезд не вылезает за границы долины', () => {
  const world = createWorld({ stage: 3, seed: 5 });
  for (const steer of [1, -1]) {
    simulate(world, 20, { throttle: 1, steer });
  }
  const b = world.terrain.bounds;
  assert(world.ride.x >= b.minX - 0.01 && world.ride.x <= b.maxX + 0.01, `x = ${world.ride.x}`);
  assert(world.ride.z >= b.minZ - 0.01 && world.ride.z <= b.maxZ + 0.01, `z = ${world.ride.z}`);
});

// ---------------------------------------------------------------- запуск

export async function runAll() {
  const results = [];
  for (const t of tests) {
    const started = performance.now();
    try {
      await t.fn();
      results.push({ name: t.name, ok: true, ms: performance.now() - started });
    } catch (err) {
      results.push({ name: t.name, ok: false, ms: performance.now() - started, error: err.message || String(err) });
    }
  }
  const failed = results.filter((r) => !r.ok).length;
  return { results, passed: results.length - failed, failed, total: results.length };
}

export async function renderInto(host) {
  const { results, passed, failed, total } = await runAll();
  const summary = document.createElement('div');
  summary.className = failed === 0 ? 'summary ok' : 'summary bad';
  summary.textContent = failed === 0 ? `Все проверки пройдены: ${passed} из ${total}` : `Провалено ${failed} из ${total}`;
  host.appendChild(summary);

  for (const r of results) {
    const row = document.createElement('div');
    row.className = `case ${r.ok ? 'ok' : 'bad'}`;
    row.innerHTML = `<span class="mark">${r.ok ? '✓' : '✕'}</span><span class="name">${r.name}</span><span class="ms">${r.ms.toFixed(1)} мс</span>`;
    if (!r.ok) {
      const err = document.createElement('div');
      err.className = 'err';
      err.textContent = r.error;
      row.appendChild(err);
    }
    host.appendChild(row);
  }
  document.title = failed === 0 ? `✓ ${passed}/${total} — проверки езды` : `✕ ${failed} — проверки езды`;
  return { passed, failed, total };
}
