// src/game.js — сборка: симуляция (src/sim) + картинка (src/view) + приборы.
//
// Здесь только клей: шаг симуляции фиксированным dt, обновление сцены и реакции на события.
// Ни одной формулы езды — она в src/sim/ride.js.

import * as THREE from 'three';
import { createWorld, stepWorld, resetWorld, refreshDerived } from './sim/world.js';
import { createRenderContext, updateChaseCamera, resizeRenderContext } from './view/scene.js';
import { createTerrainMesh } from './view/terrain-mesh.js';
import { createForestMesh, createForestCircles } from './view/forest-mesh.js';
import { createHorse } from './view/horse.js';
import { createRider } from './view/rider.js';
import { createCampfireView } from './view/campfire.js';
import { createDeerView } from './view/deer.js';
import { loadModels } from './view/models.js';
import { createAnimalModel, ANIMAL_LEG_LENGTH } from './view/animal-model.js';
import { createRiderModel } from './view/rider-model.js';
import { createReins } from './view/reins.js';
import { createSnow } from './view/snow.js';
import { createAvalancheView } from './view/avalanche.js';
import { createHud } from './view/hud.js';
import { createInputDom } from './view/input-dom.js';
import { clamp } from './sim/random.js';

const FIXED_DT = 1 / 60;

export function createGame({ canvas, stage, storage = globalThis.localStorage, map = null, forestDebug = null }) {
  const ctx = createRenderContext(canvas);
  const scene = ctx.scene;

  const world = createWorld({ stage: stage.index, storage, map });
  const hud = createHud(stage);

  const views = {};

  // --- Мир: рельеф, лес, костры ---
  views.terrain = createTerrainMesh(world.terrain);
  scene.add(views.terrain);

  if (world.trees.length) {
    views.forest = createForestMesh(world.trees, { renderer: ctx.renderer, fog: scene.fog });
    scene.add(views.forest);
  }

  // Отладочный вид «?forest=circles»: вид сверху, кольца деревьев — проверяем,
  // что круги не пересекаются.
  let debugCam = null;
  if (forestDebug === 'circles' && world.trees.length) {
    scene.add(createForestCircles(world.trees));
    debugCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 1400);
    debugCam.up.set(0, 0, -1);
    debugCam.position.set(0, 460, 150);
    debugCam.lookAt(0, 0, 150);
    fitDebugCamera();
  }
  function fitDebugCamera() {
    if (!debugCam) return;
    const aspect = ctx.size.w / ctx.size.h;
    const halfZ = 72;
    debugCam.left = -halfZ * aspect;
    debugCam.right = halfZ * aspect;
    debugCam.top = halfZ;
    debugCam.bottom = -halfZ;
    debugCam.updateProjectionMatrix();
  }

  function buildCampfireView() {
    if (views.campfires) {
      scene.remove(views.campfires.group);
      views.campfires = null;
    }
    if (world.campfires.length) {
      views.campfires = createCampfireView(world.campfires);
      scene.add(views.campfires.group);
    }
  }
  buildCampfireView();

  // --- Конь и всадник ---
  // Ступени 0..2 — конь и всадник из кубиков. Ступень 3 подменяет их настоящими
  // моделями, когда те догрузятся; до этого видно кубики — игра не ждёт загрузки.
  views.horse = createHorse();
  scene.add(views.horse.group);
  views.rider = createRider();
  views.rider.group.position.set(views.horse.saddle.x, views.horse.saddle.y, views.horse.saddle.z);
  views.horse.body.add(views.rider.group);

  const useModels = stage.has('models');
  const modelBit = useModels ? loadModels() : null;
  // Скольжение копыт настоящего коня (м) — по нему проверяем, что копыто не едет.
  let hoofSlip = 0;
  if (modelBit) {
    modelBit
      .then((gltf) => {
        const horseModel = createAnimalModel(gltf.horse, {
          name: 'horseModel',
          legLength: ANIMAL_LEG_LENGTH.horse,
        });
        scene.add(horseModel.group);

        const riderModel = createRiderModel(gltf.rider);
        riderModel.group.position.set(0, 1.054, -0.22); // таз всадника — на подушке седла
        horseModel.group.add(riderModel.group);

        // Поводья: тянутся от удил (кость головы коня) к рукам всадника.
        const reins = createReins({
          horseGroup: horseModel.group,
          headBone: horseModel.bones.head,
          handBones: [riderModel.bones.handL, riderModel.bones.handR],
        });

        views.cubeHorse = views.horse;
        views.cubeRider = views.rider;
        views.horse = {
          group: horseModel.group,
          update(ride, dt) {
            horseModel.place(ride.x, ride.y, ride.z, ride.heading, ride.pitchTarget ?? 0, ride.rollTarget ?? 0, dt);
            // Путь берём у симуляции: копыта закрепляются по нему, а не по speed·dt.
            const gait = horseModel.move(ride.speed, dt, ride.distance);
            let m = 0;
            for (const leg of Object.keys(gait.slipMax)) m = Math.max(m, gait.slipMax[leg]);
            hoofSlip = m;
          },
        };
        views.rider = {
          group: riderModel.group,
          update: (ride, dt) => {
            riderModel.update(ride, dt);
            reins.update();
          },
        };
        views.cubeHorse.group.visible = false;
      })
      .catch((err) => console.warn('Модели не загрузились, остаёмся на кубиках:', err?.message || err));
  }

  // --- Олени, снег, лавина ---
  if (world.deer) {
    views.deer = createDeerView(world.deer);
    scene.add(views.deer.group);
    if (modelBit) {
      modelBit
        .then((gltf) => {
          const group = new THREE.Group();
          group.name = 'deerModel';
          const items = world.deer.list.map((d) => {
            const animal = createAnimalModel(gltf.deer, {
              name: 'deerModel',
              legLength: ANIMAL_LEG_LENGTH.deer,
            });
            animal.group.scale.setScalar(d.scale ?? 1);
            group.add(animal.group);
            return { deer: d, animal, dist: 0, prevX: d.x, prevZ: d.z };
          });
          scene.add(group);
          views.cubeDeer = views.deer;
          views.deer = {
            group,
            update(dt) {
              for (const it of items) {
                const d = it.deer;
                // Путь оленя считаем по смещению: копыта закрепляем по нему же.
                it.dist += Math.hypot(d.x - it.prevX, d.z - it.prevZ);
                it.prevX = d.x;
                it.prevZ = d.z;
                it.animal.place(d.x, d.y, d.z, d.heading, 0, 0, dt);
                it.animal.move(d.speed, dt, it.dist);
              }
            },
          };
          views.cubeDeer.group.visible = false;
        })
        .catch(() => {
          /* конь уже пожалуется в консоль — здесь молчим */
        });
    }
  }
  if (stage.has('snow')) {
    views.snow = createSnow({ count: stage.has('polish') ? 1800 : 1200 });
    scene.add(views.snow.points);
    views.snow.reset(world.ride);
  }
  if (world.avalanche) {
    views.avalanche = createAvalancheView({ seed: world.seed });
    views.avalanche.group.position.z = world.avalanche.z;
    scene.add(views.avalanche.group);
  }

  // --- Управление ---
  const input = createInputDom({
    input: world.input,
    canvas,
    stage,
    stickBase: hud.refs.stick,
    stickHandle: document.getElementById('joystick-handle'),
    mouseStick: document.getElementById('mouse-stick'),
    onFirstPress: () => {
      if (world.status === 'ready' && (stage.has('campfires') || stage.has('avalanche'))) {
        hud.toast('Лавина тронулась — скачи!', 'warn');
      }
    },
  });
  if (!input.stickEnabled) hud.setStickVisible(false);

  // --- Цикл ---
  let running = false;
  let last = 0;
  let acc = 0;
  let shake = 0;
  let endShown = false;
  let finalGap = 0;
  let clock = 0;

  function handleEvents() {
    for (const ev of world.events) {
      if (ev.type === 'lit') {
        hud.toast(`Костёр зажжён! ${ev.lit} из ${world.rules.firesTotal}`, 'good');
      } else if (ev.type === 'buried') {
        hud.toast('Костёр засыпан лавиной', 'bad');
      } else if (ev.type === 'caught') {
        shake = 1.1;
      } else if (ev.type === 'win' || ev.type === 'lose') {
        finalGap = world.avalancheGap ?? 0;
      }
    }
    if (!endShown && (world.status === 'win' || world.status === 'lose')) {
      endShown = true;
      hud.showEnd(world);
    }
  }

  function syncVisual(dt) {
    views.horse.update(world.ride, dt);
    views.rider.update(world.ride, dt);
    views.deer?.update(dt);
    if (views.snow) views.snow.update(dt, views.horse.group.position);
    if (views.avalanche) views.avalanche.update(world.avalanche, dt, world.terrain);
    if (views.campfires) {
      const pulsing = views.campfires.update(world, dt, clock);
      // Тёплый свет от ближайшего горящего костра.
      let best = null;
      for (const it of pulsing) {
        const d = Math.hypot(it.fire.x - world.ride.x, it.fire.z - world.ride.z);
        if (!best || d < best.d) best = { d, it };
      }
      if (best && best.d < 46) {
        ctx.fireGlow.visible = true;
        ctx.fireGlow.position.set(best.it.fire.x, best.it.fire.y + 2.5, best.it.fire.z);
        ctx.fireGlow.intensity = clamp(1 - best.d / 46, 0, 1) * 2.4;
      } else {
        ctx.fireGlow.visible = false;
      }
    }
  }

  function frame(now) {
    if (!running) return;
    requestAnimationFrame(frame);
    const dtReal = clamp((now - last) / 1000, 0, 0.05);
    last = now;
    clock += dtReal;

    // Отладочный вид сверху: мир не двигаем, только показываем кольца.
    if (debugCam) {
      ctx.renderer.render(scene, debugCam);
      return;
    }

    acc += dtReal;
    let guard = 0;
    while (acc >= FIXED_DT && guard++ < 8) {
      stepWorld(world, null, FIXED_DT);
      acc -= FIXED_DT;
    }
    handleEvents();

    syncVisual(dtReal);

    shake = Math.max(0, shake - dtReal * 1.6);
    updateChaseCamera(ctx.camera, world.ride, dtReal, {
      terrain: world.terrain,
      obstacles: world.obstacles,
      polish: stage.has('polish'),
      shake: shake > 0 ? shake * 0.35 : 0,
      smoothRate: stage.has('polish') ? 6.5 : 9,
    });

    hud.render(world, { camera: ctx.camera, dt: dtReal, hoofSlip });
    ctx.renderer.render(scene, ctx.camera);
    if (typeof globalThis.onGameFrame === 'function') globalThis.onGameFrame(world);
  }

  function start() {
    if (running) return;
    running = true;
    last = performance.now();
    acc = 0;
    // Ступень 0 — вся игра по первому промту; выше добавляются рельеф, лес и модели.
    if (stage.index === 0) {
      hud.toast('Ступень 0 — вся база по первому промту. Плоская долина.', 'warn');
    }
    requestAnimationFrame(frame);
  }

  function stop() {
    running = false;
  }

  function restart() {
    resetWorld(world);
    buildCampfireView();
    endShown = false;
    shake = 0;
    acc = 0;
    hud.hideEnd();
    views.snow?.reset(world.ride);
    if (views.avalanche) views.avalanche.group.position.z = world.avalanche.z;
    refreshDerived(world);
    syncVisual(1 / 60);
    updateChaseCamera(ctx.camera, world.ride, 1, { terrain: world.terrain, smoothRate: 60 });
  }

  function onResize() {
    resizeRenderContext(ctx);
    fitDebugCamera();
  }
  globalThis.addEventListener('resize', onResize);

  hud.refs.restart?.addEventListener('click', restart);

  return { world, ctx, views, hud, stage, start, stop, restart, syncVisual, get hoofSlip() { return hoofSlip; } };
}
