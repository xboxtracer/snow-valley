// src/view/horse.js — ЛОШАДЬ из кубиков + её анимация по аллюру.
//
// Логика езды живёт в src/sim/ride.js; здесь только кости, шаг и посадка.

import * as THREE from 'three';
import { damp } from '../sim/random.js';

const sharedBox = new THREE.BoxGeometry(1, 1, 1);

const MAT = {
  coat: new THREE.MeshLambertMaterial({ color: 0x7a5236 }),
  coatDark: new THREE.MeshLambertMaterial({ color: 0x5d3d27 }),
  mane: new THREE.MeshLambertMaterial({ color: 0x2b1f16 }),
  hoof: new THREE.MeshLambertMaterial({ color: 0x22201f }),
  saddle: new THREE.MeshLambertMaterial({ color: 0x8c2f24 }),
  blanket: new THREE.MeshLambertMaterial({ color: 0x2f4f6e }),
};

function part(mat, sx, sy, sz, px, py, pz) {
  const m = new THREE.Mesh(sharedBox, mat);
  m.scale.set(sx, sy, sz);
  m.position.set(px, py, pz);
  return m;
}

function leg(x, z) {
  const pivot = new THREE.Group();
  pivot.position.set(x, 1.05, z);
  const upper = part(MAT.coat, 0.22, 0.62, 0.24, 0, -0.31, 0);
  const lower = part(MAT.coatDark, 0.17, 0.5, 0.18, 0, -0.85, 0);
  const hoof = part(MAT.hoof, 0.2, 0.14, 0.22, 0, -1.12, 0.01);
  pivot.add(upper, lower, hoof);
  return pivot;
}

export function createHorse() {
  const group = new THREE.Group();
  group.name = 'horse';

  const body = new THREE.Group();
  group.add(body);

  // Корпус: вперёд у нас +Z, значит длина — по Z.
  body.add(part(MAT.coat, 1.02, 0.95, 2.35, 0, 1.5, 0));
  body.add(part(MAT.coat, 0.86, 0.7, 0.9, 0, 1.42, -1.1)); // круп
  body.add(part(MAT.coat, 0.82, 0.78, 0.7, 0, 1.6, 0.95)); // грудь

  // Шея и голова.
  const neck = new THREE.Group();
  neck.position.set(0, 1.7, 1.15);
  neck.rotation.x = -0.55;
  body.add(neck);
  neck.add(part(MAT.coat, 0.52, 1.15, 0.6, 0, 0.5, 0));
  neck.add(part(MAT.mane, 0.16, 1.1, 0.5, 0, 0.6, -0.34));
  const head = new THREE.Group();
  head.position.set(0, 1.0, 0.1);
  head.rotation.x = 0.6;
  neck.add(head);
  head.add(part(MAT.coat, 0.42, 0.52, 0.95, 0, 0, 0.3));
  head.add(part(MAT.coatDark, 0.3, 0.3, 0.35, 0, -0.14, 0.8));
  head.add(part(MAT.mane, 0.14, 0.28, 0.14, 0.18, 0.32, -0.05));
  head.add(part(MAT.mane, 0.14, 0.28, 0.14, -0.18, 0.32, -0.05));

  // Хвост.
  const tail = new THREE.Group();
  tail.position.set(0, 1.72, -1.5);
  tail.rotation.x = -0.5;
  body.add(tail);
  tail.add(part(MAT.mane, 0.22, 1.0, 0.24, 0, -0.45, 0));

  // Ноги.
  const frontL = leg(0.34, 0.82);
  const frontR = leg(-0.34, 0.82);
  const backL = leg(0.36, -0.85);
  const backR = leg(-0.36, -0.85);
  body.add(frontL, frontR, backL, backR);

  // Седло и попона.
  body.add(part(MAT.blanket, 1.16, 0.12, 1.3, 0, 1.98, -0.15));
  body.add(part(MAT.saddle, 0.62, 0.26, 0.72, 0, 2.12, -0.25));

  const legs = [
    { pivot: frontL, phase: 0.0, amp: 1 },
    { pivot: frontR, phase: Math.PI, amp: 1 },
    { pivot: backL, phase: Math.PI, amp: 0.85 },
    { pivot: backR, phase: 0.0, amp: 0.85 },
  ];

  const A = { stand: 0.0, walk: 0.3, trot: 0.5, gallop: 0.85, back: 0.25, ход: 0.5 };

  function update(ride, dt) {
    // +0.08 — копыта стоят на снегу, а не проваливаются в него.
    group.position.set(ride.x, ride.y + 0.08, ride.z);
    group.rotation.y = ride.heading;

    // Наклон корпуса по рельефу (только со ступени 1), плавно.
    const pitch = ride.pitchTarget ?? 0;
    const roll = ride.rollTarget ?? 0;
    group.rotation.x = damp(group.rotation.x, pitch, 6, dt);
    group.rotation.z = damp(group.rotation.z, roll, 6, dt);

    const amp = A[ride.gait] ?? 0.4;
    const swing = Math.sin(ride.stride);
    for (const l of legs) {
      l.pivot.rotation.x = Math.sin(ride.stride + l.phase) * amp * l.amp;
    }
    // Корпус покачивается в такт, голова кивает.
    const bob = amp > 0 ? Math.abs(Math.sin(ride.stride * 2)) * amp * 0.22 : 0;
    body.position.y = bob;
    head.rotation.x = 0.6 + Math.sin(ride.stride * 2 + 0.6) * amp * 0.25;
    tail.rotation.x = -0.5 - amp * 0.25 + swing * amp * 0.15;
  }

  return { group, body, update, saddle: { x: 0, y: 2.24, z: -0.35 } };
}
