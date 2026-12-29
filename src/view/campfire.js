// src/view/campfire.js — отрисовка КОСТРОВ и метки (маяк + указатель).
//
// Костёр = «фонарь»: поленница, столб с фонарём и пламя, которое вспыхивает,
// когда всадник проскакал рядом. Засыпанный лавиной костёр накрывает снегом.

import * as THREE from 'three';

const sharedBox = new THREE.BoxGeometry(1, 1, 1);

const MAT = {
  log: new THREE.MeshLambertMaterial({ color: 0x6a5138 }),
  logDark: new THREE.MeshLambertMaterial({ color: 0x4b3826 }),
  post: new THREE.MeshLambertMaterial({ color: 0x3a2c20 }),
  glass: new THREE.MeshLambertMaterial({ color: 0x9fb3c4 }),
  flame: new THREE.MeshBasicMaterial({ color: 0xffb347 }),
  flameCore: new THREE.MeshBasicMaterial({ color: 0xfff1c2 }),
  snowCap: new THREE.MeshLambertMaterial({ color: 0xffffff }),
  beacon: new THREE.MeshBasicMaterial({ color: 0x63d8ff, transparent: true, opacity: 0.5, depthWrite: false }),
};

function box(mat, sx, sy, sz, px, py, pz, ry = 0) {
  const m = new THREE.Mesh(sharedBox, mat);
  m.scale.set(sx, sy, sz);
  m.position.set(px, py, pz);
  m.rotation.y = ry;
  return m;
}

export function createCampfireView(fires) {
  const group = new THREE.Group();
  group.name = 'campfires';
  const items = [];

  for (const f of fires) {
    const g = new THREE.Group();
    g.position.set(f.x, f.y, f.z);

    // Поленница.
    g.add(box(MAT.log, 0.28, 0.28, 1.7, 0.22, 0.15, 0, 0.6));
    g.add(box(MAT.log, 0.28, 0.28, 1.7, -0.22, 0.15, 0, -0.6));
    g.add(box(MAT.logDark, 0.26, 0.26, 1.4, 0, 0.42, 0, 1.0));
    // Фонарный столб.
    g.add(box(MAT.post, 0.22, 3.4, 0.22, 0, 1.7, 0.9));
    g.add(box(MAT.post, 0.9, 0.16, 0.3, 0, 3.42, 0.75));
    const lantern = box(MAT.glass, 0.46, 0.6, 0.46, 0, 3.05, 0.72);
    g.add(lantern);

    // Пламя (появляется, когда костёр зажжён).
    const flame = new THREE.Group();
    flame.position.set(0, 0.55, 0);
    flame.visible = false;
    flame.add(box(MAT.flame, 0.62, 1.15, 0.62, 0, 0.6, 0));
    flame.add(box(MAT.flameCore, 0.36, 0.8, 0.36, 0, 0.42, 0));
    g.add(flame);

    // Снежная шапка для засыпанного костра.
    const cap = new THREE.Group();
    cap.visible = false;
    cap.add(box(MAT.snowCap, 3.2, 1.6, 3.2, 0, 0.8, 0));
    cap.add(box(MAT.snowCap, 1.6, 2.6, 1.6, 1.1, 1.2, -0.6, 0.4));
    g.add(cap);

    group.add(g);
    items.push({ fire: f, group: g, flame, flameCore: flame.children[1], lantern, cap, pulse: Math.random() * 6 });
  }

  // Метка: кольцо на земле у костра и парящий кристалл над ним.
  const beacon = new THREE.Group();
  beacon.name = 'beacon';
  const beaconMat = new THREE.MeshBasicMaterial({
    color: 0x63d8ff,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
  });
  const pole = box(beaconMat, 0.26, 7.4, 0.26, 0, 3.7, 0);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(3.1, 0.15, 6, 26), beaconMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.35;
  const marker = new THREE.Mesh(new THREE.OctahedronGeometry(1.15), beaconMat);
  marker.position.y = 8.4;
  beacon.add(pole, ring, marker);
  beacon.visible = false;
  group.add(beacon);

  function update(world, dt, time) {
    const pulsing = [];
    for (const it of items) {
      const lit = it.fire.lit;
      const buried = it.fire.buried;
      it.flame.visible = lit && !buried;
      it.cap.visible = buried;
      it.lantern.material = lit && !buried ? MAT.flame : MAT.glass;
      if (it.flame.visible) {
        it.pulse += dt * 6;
        const s = 1 + Math.sin(it.pulse) * 0.14;
        it.flame.scale.set(1, s, 1);
        pulsing.push(it);
      }
    }

    // Метка висит над ближайшим незажжённым костром.
    const t = world.target;
    if (t) {
      beacon.visible = true;
      beacon.position.set(t.x, (world.terrain?.heightAt(t.x, t.z) ?? 0) + 0.4, t.z);
      marker.rotation.y += dt * 1.4;
      marker.position.y = 8.4 + Math.sin((time ?? 0) * 2) * 0.35;
      ring.scale.setScalar(1 + Math.sin((time ?? 0) * 2.4) * 0.06);
    } else {
      beacon.visible = false;
    }
    return pulsing;
  }

  return { group, update, items, beacon };
}
