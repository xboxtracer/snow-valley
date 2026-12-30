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
  views.horse = createHorse();
  scene.add(views.horse.group);
  views.rider = createRider();
  views.rider.group.position.set(views.horse.saddle.x, views.horse.saddle.y, views.horse.saddle.z);
  views.horse.body.add(views.rider.group);

  // --- Олени, снег, лавина ---
  if (world.deer) {
    views.deer = createDeerView(world.deer);
    scene.add(views.deer.group);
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

    hud.render(world, { camera: ctx.camera, dt: dtReal });
    ctx.renderer.render(scene, ctx.camera);
    if (typeof globalThis.onGameFrame === 'function') globalThis.onGameFrame(world);
  }

  function start() {
    if (running) return;
    running = true;
    last = performance.now();
    acc = 0;
    // На нижних ступенях игра ещё не собрана полностью — подсказываем, где искать остальное.
    if (stage.index < 1) {
      hud.toast('Ступень 0 — только езда. Костры и лавина со ступени 5: переключатель справа сверху.', 'warn');
    } else if (!stage.has('campfires')) {
      hud.toast(`${stage.title}. Без цели — просто езда.`, 'warn');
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

  return { world, ctx, views, hud, stage, start, stop, restart, syncVisual };
}
