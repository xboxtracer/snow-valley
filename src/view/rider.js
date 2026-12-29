// src/view/rider.js — ВСАДНИК из кубиков. Садится на седло лошади и наклоняется в ход.

import * as THREE from 'three';
import { damp, clamp } from '../sim/random.js';

const sharedBox = new THREE.BoxGeometry(1, 1, 1);

const MAT = {
  coat: new THREE.MeshLambertMaterial({ color: 0x2c3d63 }),
  fur: new THREE.MeshLambertMaterial({ color: 0x6b4b34 }),
  hat: new THREE.MeshLambertMaterial({ color: 0x3d2f24 }),
  skin: new THREE.MeshLambertMaterial({ color: 0xe2b28c }),
  boot: new THREE.MeshLambertMaterial({ color: 0x2a2320 }),
  torch: new THREE.MeshLambertMaterial({ color: 0x6a4a2a }),
  flame: new THREE.MeshBasicMaterial({ color: 0xffb03a }),
};

function part(mat, sx, sy, sz, px, py, pz) {
  const m = new THREE.Mesh(sharedBox, mat);
  m.scale.set(sx, sy, sz);
  m.position.set(px, py, pz);
  return m;
}

export function createRider() {
  const group = new THREE.Group();
  group.name = 'rider';

  const body = new THREE.Group();
  group.add(body);

  // Таз, торс, пола шубы.
  body.add(part(MAT.fur, 0.62, 0.5, 0.55, 0, 0.25, -0.05));
  const torso = new THREE.Group();
  torso.position.set(0, 0.5, 0);
  body.add(torso);
  torso.add(part(MAT.coat, 0.66, 0.8, 0.5, 0, 0.4, 0));
  torso.add(part(MAT.fur, 0.78, 0.22, 0.58, 0, 0.1, 0));

  // Голова и шапка.
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.9, 0.02);
  torso.add(headGroup);
  headGroup.add(part(MAT.skin, 0.36, 0.38, 0.34, 0, 0.19, 0));
  headGroup.add(part(MAT.hat, 0.44, 0.16, 0.42, 0, 0.4, 0));
  headGroup.add(part(MAT.hat, 0.34, 0.2, 0.34, 0, 0.55, 0));

  // Руки: правая держит факел вперёд.
  const armL = new THREE.Group();
  armL.position.set(0.36, 0.75, 0);
  torso.add(armL);
  armL.add(part(MAT.coat, 0.2, 0.62, 0.22, 0, -0.3, 0));

  const armR = new THREE.Group();
  armR.position.set(-0.36, 0.75, 0);
  torso.add(armR);
  armR.add(part(MAT.coat, 0.2, 0.55, 0.22, 0, -0.26, 0.08));
  const torch = new THREE.Group();
  torch.position.set(0, -0.5, 0.14);
  armR.add(torch);
  torch.add(part(MAT.torch, 0.09, 0.6, 0.09, 0, 0, 0));
  // Пламя оборачиваем в группу: её и масштабируем, иначе слетит размер кубика.
  const flamePivot = new THREE.Group();
  flamePivot.position.set(0, 0.38, 0);
  torch.add(flamePivot);
  flamePivot.add(part(MAT.flame, 0.2, 0.28, 0.2, 0, 0, 0));

  // Ноги в стременах.
  const legL = new THREE.Group();
  legL.position.set(0.34, 0.22, 0.05);
  body.add(legL);
  legL.add(part(MAT.coat, 0.2, 0.5, 0.24, 0, -0.22, 0.02));
  legL.add(part(MAT.boot, 0.2, 0.34, 0.4, 0, -0.56, 0.14));

  const legR = new THREE.Group();
  legR.position.set(-0.34, 0.22, 0.05);
  body.add(legR);
  legR.add(part(MAT.coat, 0.2, 0.5, 0.24, 0, -0.22, 0.02));
  legR.add(part(MAT.boot, 0.2, 0.34, 0.4, 0, -0.56, 0.14));

  function update(ride, dt) {
    const speedRatio = clamp(Math.abs(ride.speed) / 13, 0, 1);
    // В ход всадник наклоняется вперёд, на галопе — сильнее.
    torso.rotation.x = damp(torso.rotation.x, 0.12 + speedRatio * 0.34, 5, dt);
    armR.rotation.x = damp(armR.rotation.x, -0.5 - speedRatio * 0.45, 5, dt);
    armL.rotation.x = damp(armL.rotation.x, -0.2 - speedRatio * 0.2, 5, dt);
    // Тряска на галопе.
    const gaitAmp = ride.gait === 'gallop' ? 1 : ride.gait === 'trot' ? 0.55 : ride.gait === 'ход' ? 0.5 : 0.25;
    const shake = Math.sin(ride.stride * 2) * 0.04 * speedRatio * gaitAmp;
    body.position.y = shake;
    headGroup.rotation.x = -0.1 + shake;
    flamePivot.scale.setScalar(1 + Math.sin(ride.stride * 3) * 0.12);
  }

  return { group, update };
}
