// src/view/animal-model.js — ЧЕТВЕРОНОГИЙ по настоящей модели (конь и олень).
//
// Логика походки — в src/sim/gait.js. Здесь только раскладка углов по костям скелета,
// который собрали заранее: spine1..spine3, neck1..neck3, head, tail и на каждую ногу
// hip → knee → pastern → hoof.

import * as THREE from 'three';
import { damp } from '../sim/random.js';
import {
  createGaitState,
  stepGait,
  legPose,
  bodyPose,
  LEGS,
} from '../sim/gait.js';
import { boneMap, instanceOf, poseLocal } from './models.js';

// Длина ноги от бедра до копыта (м) — по ней считается размах, чтобы копыто не скользило.
export const ANIMAL_LEG_LENGTH = { horse: 1.057, deer: 0.72 };

export function createAnimalModel(gltf, opts = {}) {
  const group = new THREE.Group();
  group.name = opts.name || 'animal';
  const model = instanceOf(gltf.scene);
  group.add(model);

  const bones = boneMap(model);
  const gait = createGaitState();
  const legLength = opts.legLength ?? ANIMAL_LEG_LENGTH.horse;
  const restHip = opts.restHip ?? 0;

  let forward = 0;
  let sway = 0;
  let prevSpeed = 0;
  let prevForward = 0;
  let prevCycle = 0;

  // Поставить зверя в мир и наклонить по рельефу (вход — состояние из src/sim).
  function place(x, y, z, heading, pitchTarget = 0, rollTarget = 0, dt = 1 / 60) {
    group.position.set(x, y, z);
    group.rotation.y = heading;
    group.rotation.x = damp(group.rotation.x, pitchTarget, 6, dt);
    group.rotation.z = damp(group.rotation.z, rollTarget, 6, dt);
  }

  // Один кадр походки: speed — м/с, dt — секунды. forwardDistance — настоящее пройденное
  // расстояние (м) из симуляции: по нему закрепляем копыта, чтобы они не ехали, когда
  // скорость меняется. Без него считаем путь сами (speed·dt).
  //
  // Кадр режем на ФИКСИРОВАННЫЕ шаги 1/60: визуальный кадр бывает длиннее шага симуляции,
  // а походке нужны мелкие шаги — иначе копыто «проскакивает» опору за один большой кадр.
  function move(speed, dt, forwardDistance = null) {
    const s = Math.abs(speed);
    const fwd = forwardDistance == null ? forward + s * dt : forwardDistance;
    forward = fwd;

    const FIXED = 1 / 60;
    let left = dt;
    let t = 0;
    let guard = 0;
    while (left > 1e-6 && guard++ < 40) {
      const step = Math.min(FIXED, left);
      const a = dt > 0 ? Math.min(1, (t + step * 0.5) / dt) : 0;
      const sp = prevSpeed + (s - prevSpeed) * a;
      const fp = prevForward + (fwd - prevForward) * a;
      stepGait(gait, { speed: sp, dt: step, legLength, forwardDistance: fp });
      t += step;
      left -= step;
    }
    prevSpeed = s;
    prevForward = fwd;

    // Скольжение показываем за ПОСЛЕДНИЙ такт, а не за весь заезд.
    if (gait.cycle < prevCycle) for (const leg of LEGS) gait.slipMax[leg] = 0;
    prevCycle = gait.cycle;

    for (const leg of LEGS) {
      const p = legPose(gait, leg);
      poseLocal(bones[`${leg}_hip`], restHip + p.hipX);
      poseLocal(bones[`${leg}_knee`], p.kneeX);
      poseLocal(bones[`${leg}_pastern`], p.pasternX);
    }

    const body = bodyPose(gait);
    sway = damp(sway, body.roll, 10, dt);
    poseLocal(bones.spine1, 0, sway);
    poseLocal(bones.spine2, 0, sway * 0.6, body.yaw * 0.5);
    poseLocal(bones.spine3, 0, 0, body.yaw);
    poseLocal(bones.neck1, body.neck);
    poseLocal(bones.neck2, body.neck * 0.7);
    poseLocal(bones.head, body.headNod);
    poseLocal(bones.tail, body.tailSwing * 0.5);

    return gait;
  }

  return { group, model, bones, gait, place, move };
}
