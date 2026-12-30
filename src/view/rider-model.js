// src/view/rider-model.js — ВСАДНИК по настоящей модели, садится на коня.
//
// Посадка: ноги в стремена, руки к поводьям. В рыси всадник ОБЛЕГЧАЕТСЯ (встаёт на
// стременах), в галопе СИДИТ и наклоняется вперёд. Насколько — решает src/sim/gait.js
// (riderPost), тут только углы костей.

import * as THREE from 'three';
import { damp, clamp } from '../sim/random.js';
import { riderPost } from '../sim/gait.js';
import { boneMap, instanceOf, poseLocal } from './models.js';

// Базовая посадка (радианы). Модель — присевший человек, поэтому «сажаем» его на спину
// коня: бёдра чуть вниз, колени врозь по бокам, голени вниз (ноги в стременах),
// руки вперёд и вниз — к поводьям у шеи.
const BASE = {
  thighX: -0.1,
  thighZ: 0.22, // колени чуть врозь — верхом, а не на корточках
  shinX: 0.62,
  footX: -0.1,
  // Руки к поводьям у шеи: плечо чуть вперёд, локоть согнут, кисть — над холкой
  // (у модели руки от природы вытянуты вперёд, поэтому локоть уводим ВНИЗ-назад).
  armX: -0.3,
  foreX: 0.55,
  spineX: 0.04,
};

export function createRiderModel(gltf) {
  const group = new THREE.Group();
  group.name = 'riderModel';
  const model = instanceOf(gltf.scene);
  group.add(model);
  const bones = boneMap(model);

  let post = 0;
  let lean = 0;

  function update(ride, dt) {
    const speed = Math.abs(ride.speed ?? 0);
    const targetPost = riderPost(speed);
    post = damp(post, targetPost, 6, dt);
    // В галопе всадник садится и наклоняется вперёд; стоя в стременах — почти прямо.
    const targetLean = clamp((speed / 13) * 0.55 - post * 0.4, -0.1, 0.5);
    lean = damp(lean, targetLean, 5, dt);

    // Облегчение — корпус встаёт над седлом; в такт рыси добавляем лёгкий подскок.
    const bounce = post * 0.05 * Math.sin((ride.stride ?? 0) * 2);
    model.position.y = post * 0.13 + bounce;

    for (const side of ['L', 'R']) {
      const s = side === 'L' ? 1 : -1;
      // Углы — В СИСТЕМЕ КОСТИ (poseLocal подмешивает их к посадочной ориентации).
      poseLocal(bones[`thigh${side}`], BASE.thighX + post * 0.14 - lean * 0.1, 0, BASE.thighZ * s);
      poseLocal(bones[`shin${side}`], BASE.shinX - post * 0.12 + lean * 0.15);
      poseLocal(bones[`foot${side}`], BASE.footX + post * 0.08);
      // Руки тянутся к поводьям: на разгоне корпус вперёд, руки чуть назад.
      poseLocal(bones[`arm${side}`], BASE.armX - lean * 0.35);
      poseLocal(bones[`fore${side}`], BASE.foreX + lean * 0.25);
    }
    // Корпус и голова.
    poseLocal(bones.spine1, BASE.spineX + lean * 0.5);
    poseLocal(bones.spine2, lean * 0.5);
    poseLocal(bones.chest, lean * 0.3);
    poseLocal(bones.neck, -lean * 0.6);
    return { post, lean };
  }

  return { group, model, bones, update };
}
