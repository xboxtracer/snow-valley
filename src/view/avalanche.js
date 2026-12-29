// src/view/avalanche.js — стена ЛАВИНЫ из кубиков. Фронт берётся из src/sim/avalanche.js.

import * as THREE from 'three';
import { makeRandom } from '../sim/random.js';

const sharedBox = new THREE.BoxGeometry(1, 1, 1);

export function createAvalancheView({ width = 250, cols = 22, rows = 4, seed = 7 } = {}) {
  const group = new THREE.Group();
  group.name = 'avalanche';
  const rnd = makeRandom(seed);

  const mat = new THREE.MeshLambertMaterial({ color: 0xf6fbff });
  const matShade = new THREE.MeshLambertMaterial({ color: 0xdde8f4 });
  const matDirty = new THREE.MeshLambertMaterial({ color: 0xc3ccd6 });

  const lumps = [];
  const stepX = width / cols;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const s = 5 + rnd() * 6;
      const m = new THREE.Mesh(sharedBox, rnd() < 0.25 ? matDirty : rnd() < 0.5 ? matShade : mat);
      m.scale.set(s, s * (0.7 + rnd() * 0.6), s);
      m.position.set(
        -width / 2 + stepX * c + rnd() * stepX,
        1.5 + r * 5 + rnd() * 3,
        rnd() * 14
      );
      m.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
      m.userData.spin = (rnd() - 0.5) * 1.6;
      group.add(m);
      lumps.push(m);
    }
  }

  // Передний вал: длинный низкий блок во всю ширину.
  const crest = new THREE.Mesh(sharedBox, mat);
  crest.scale.set(width * 1.1, 4.5, 12);
  crest.position.set(0, 2.2, 2);
  group.add(crest);

  let t = 0;
  function update(av, dt, terrain) {
    t += dt;
    group.position.z = av.z;
    const baseY = terrain ? terrain.heightAt(0, av.z) : 0;
    group.position.y = baseY;
    // Клубится и толкается вперёд.
    for (const m of lumps) {
      m.rotation.x += m.userData.spin * dt;
      m.rotation.z += m.userData.spin * 0.6 * dt;
      m.position.z = (m.position.z + dt * (4 + m.userData.spin)) % 16;
    }
    crest.position.y = 2.2 + Math.sin(t * 3) * 0.25;
  }

  function setVisible(v) {
    group.visible = v;
  }

  return { group, update, setVisible };
}
