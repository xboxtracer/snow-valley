// src/view/reins.js — ПОВОДЬЯ: две тяги от удил к рукам всадника.
//
// В модели седла и уздечки поводьев нет нарочно: удила стоят на кости головы коня, а руки —
// кости всадника, и поводья тянутся МЕЖДУ ними каждый кадр. Здесь только геометрия тяги —
// ни формул езды, ни позы (поза рук — в src/view/rider-model.js).

import * as THREE from 'three';

// Кольцо трензеля в системе коня (м): нос в +Z, вверх +Y, копыта на 0.
const BIT = { x: 0.075, y: 1.505, z: 1.105 };
const SAG = 0.055; // провис тяги посередине (м)

export function createReins({ horseGroup, headBone, handBones }) {
  const group = new THREE.Group();
  group.name = 'reins';
  horseGroup.add(group);

  const mat = new THREE.MeshStandardMaterial({ color: 0x2a1a10, roughness: 0.75, metalness: 0.0 });
  const geo = new THREE.CylinderGeometry(0.011, 0.011, 1, 6, 1);
  const segs = [];
  const anchors = [];
  for (let i = 0; i < handBones.length; i++) {
    anchors.push(null);
    const pair = [];
    for (let k = 0; k < 2; k++) {
      const m = new THREE.Mesh(geo, mat);
      m.frustumCulled = false;
      group.add(m);
      pair.push(m);
    }
    segs.push(pair);
  }

  const _a = new THREE.Vector3();
  const _b = new THREE.Vector3();
  const _m = new THREE.Vector3();
  const _d = new THREE.Vector3();
  const _up = new THREE.Vector3(0, 1, 0);

  // Узел удил ищем ОДИН раз — по настоящим матрицам позы покоя (модель уже в сцене).
  function initAnchors() {
    if (!headBone || anchors.every((a) => a)) return;
    horseGroup.updateMatrixWorld(true);
    for (let i = 0; i < anchors.length; i++) {
      if (anchors[i]) continue;
      const sx = i === 0 ? 1 : -1;
      const world = new THREE.Vector3(sx * BIT.x, BIT.y, BIT.z).applyMatrix4(horseGroup.matrixWorld);
      const node = new THREE.Object3D();
      node.position.copy(headBone.worldToLocal(world));
      headBone.add(node);
      anchors[i] = node;
    }
  }

  function span(mesh, a, b) {
    _d.subVectors(b, a);
    const len = _d.length() || 1e-4;
    mesh.position.copy(a).addScaledVector(_d, 0.5);
    mesh.quaternion.setFromUnitVectors(_up, _d.divideScalar(len));
    mesh.scale.set(1, len, 1);
  }

  function update() {
    initAnchors();
    for (let i = 0; i < handBones.length; i++) {
      const hand = handBones[i];
      if (!hand || !anchors[i]) continue;
      hand.getWorldPosition(_a);
      anchors[i].getWorldPosition(_b);
      horseGroup.worldToLocal(_a); // тяга живёт в системе коня
      horseGroup.worldToLocal(_b);
      _m.copy(_a).add(_b).multiplyScalar(0.5);
      _m.y -= SAG;
      span(segs[i][0], _a, _m);
      span(segs[i][1], _m, _b);
    }
  }

  return { group, update };
}
