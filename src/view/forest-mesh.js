// src/view/forest-mesh.js — отрисовка ЛЕСА: ёлки и валуны из простых кубиков.

import * as THREE from 'three';

const MATS = {
  trunk: new THREE.MeshLambertMaterial({ color: 0x5b4632 }),
  needles: new THREE.MeshLambertMaterial({ color: 0x1f5b3a }),
  needlesSnow: new THREE.MeshLambertMaterial({ color: 0xdcf0e4 }),
  rock: new THREE.MeshLambertMaterial({ color: 0x9aa7b4 }),
  snow: new THREE.MeshLambertMaterial({ color: 0xffffff }),
};

const sharedBox = new THREE.BoxGeometry(1, 1, 1);

function box(mat, sx, sy, sz, px, py, pz, ry = 0) {
  const m = new THREE.Mesh(sharedBox, mat);
  m.scale.set(sx, sy, sz);
  m.position.set(px, py, pz);
  m.rotation.y = ry;
  return m;
}

export function createForestMesh(obstacles) {
  const group = new THREE.Group();
  group.name = 'forest';

  for (const o of obstacles) {
    const item = new THREE.Group();
    if (o.type === 'tree') {
      const s = o.scale;
      // ствол
      item.add(box(MATS.trunk, 0.5 * s, 2.2 * s, 0.5 * s, 0, 1.1 * s, 0));
      // ярусы лап: узкие и высокие, чтобы читалась ёлка, а не полка
      item.add(box(MATS.needles, 3.4 * s, 2.2 * s, 3.4 * s, 0, 2.6 * s, 0, 0.35));
      item.add(box(MATS.needles, 2.5 * s, 2.0 * s, 2.5 * s, 0, 4.4 * s, 0, 0.8));
      item.add(box(MATS.needles, 1.6 * s, 1.9 * s, 1.6 * s, 0, 6.0 * s, 0, 0.15));
      // снег на верхушке
      item.add(box(MATS.snow, 1.1 * s, 0.4 * s, 1.1 * s, 0, 7.0 * s, 0));
    } else {
      const s = o.scale;
      item.add(box(MATS.rock, 1.7 * s, 1.1 * s, 1.5 * s, 0, 0.5 * s, 0, o.yaw));
      item.add(box(MATS.rock, 1.1 * s, 0.7 * s, 1.0 * s, 0.4 * s, 1.1 * s, -0.2 * s, o.yaw + 0.5));
      item.add(box(MATS.snow, 1.5 * s, 0.22 * s, 1.3 * s, 0.1 * s, 1.18 * s, 0, o.yaw));
    }
    item.position.set(o.x, o.y, o.z);
    item.rotation.y = o.yaw || 0;
    group.add(item);
  }
  return group;
}
