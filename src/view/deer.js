// src/view/deer.js — ОЛЕНИ из кубиков. Логика пастьбы и бегства — в src/sim/deer.js.

import * as THREE from 'three';

const sharedBox = new THREE.BoxGeometry(1, 1, 1);
const MAT = {
  fur: new THREE.MeshLambertMaterial({ color: 0x9a7148 }),
  furLight: new THREE.MeshLambertMaterial({ color: 0xd8c6a8 }),
  horn: new THREE.MeshLambertMaterial({ color: 0x6b5b45 }),
  hoof: new THREE.MeshLambertMaterial({ color: 0x2b2622 }),
};

function part(mat, sx, sy, sz, px, py, pz) {
  const m = new THREE.Mesh(sharedBox, mat);
  m.scale.set(sx, sy, sz);
  m.position.set(px, py, pz);
  return m;
}

export function createDeerView(herd) {
  const group = new THREE.Group();
  group.name = 'deer';
  const items = [];

  for (const d of herd.list) {
    const g = new THREE.Group();
    g.scale.setScalar(d.scale);
    g.add(part(MAT.fur, 0.9, 0.8, 1.7, 0, 1.1, 0));
    g.add(part(MAT.furLight, 0.7, 0.5, 0.7, 0, 0.9, -0.75));
    // Голова на шее.
    const head = new THREE.Group();
    head.position.set(0, 1.35, 0.85);
    head.add(part(MAT.fur, 0.4, 0.42, 0.75, 0, 0, 0.3));
    head.add(part(MAT.horn, 0.1, 0.5, 0.1, 0.13, 0.35, -0.05));
    head.add(part(MAT.horn, 0.1, 0.5, 0.1, -0.13, 0.35, -0.05));
    head.add(part(MAT.horn, 0.32, 0.1, 0.1, 0.13, 0.55, -0.12));
    head.add(part(MAT.horn, 0.32, 0.1, 0.1, -0.13, 0.55, -0.12));
    g.add(head);
    // Четыре ноги.
    const legs = [];
    for (const [x, z] of [[0.28, 0.6], [-0.28, 0.6], [0.28, -0.6], [-0.28, -0.6]]) {
      const leg = new THREE.Group();
      leg.position.set(x, 0.75, z);
      leg.add(part(MAT.fur, 0.16, 0.6, 0.16, 0, -0.3, 0));
      leg.add(part(MAT.hoof, 0.16, 0.16, 0.2, 0, -0.68, 0));
      g.add(leg);
      legs.push(leg);
    }
    group.add(g);
    items.push({ deer: d, group: g, legs, head });
  }

  function update(dt) {
    for (const it of items) {
      const d = it.deer;
      it.group.position.set(d.x, d.y, d.z);
      it.group.rotation.y = d.heading;
      const swing = Math.sin(d.bob * 2) * (d.speed > 5 ? 0.9 : d.speed > 0 ? 0.35 : 0.08);
      it.legs[0].rotation.x = swing;
      it.legs[3].rotation.x = swing;
      it.legs[1].rotation.x = -swing;
      it.legs[2].rotation.x = -swing;
      // Голова ниже, когда пасётся или убегает.
      it.head.rotation.x = d.state === 'graze' ? 0.6 : d.state === 'flee' ? -0.15 : 0.15;
    }
  }

  return { group, update, items };
}
