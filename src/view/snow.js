// src/view/snow.js — СНЕГ. Облако точек вокруг камеры, переносится за всадником.

import * as THREE from 'three';

export function createSnow({ count = 1400, area = 90, height = 34 } = {}) {
  const positions = new Float32Array(count * 3);
  const speeds = new Float32Array(count);
  const drift = new Float32Array(count * 2);

  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * area;
    positions[i * 3 + 1] = Math.random() * height;
    positions[i * 3 + 2] = (Math.random() - 0.5) * area;
    speeds[i] = 1.4 + Math.random() * 2.6;
    drift[i * 2] = (Math.random() - 0.5) * 0.7;
    drift[i * 2 + 1] = (Math.random() - 0.5) * 0.7;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.26, sizeAttenuation: true, transparent: true, opacity: 0.9 });
  const points = new THREE.Points(geo, mat);
  points.name = 'snow';
  points.frustumCulled = false;

  const half = area / 2;
  let wind = 0;

  function update(dt, center) {
    wind += dt * 0.35;
    const wx = Math.sin(wind) * 2.4;
    const wz = Math.cos(wind * 0.7) * 1.6;
    const arr = geo.attributes.position.array;
    for (let i = 0; i < count; i++) {
      let x = arr[i * 3];
      let y = arr[i * 3 + 1];
      let z = arr[i * 3 + 2];
      y -= speeds[i] * dt;
      x += (wx + drift[i * 2]) * dt;
      z += (wz + drift[i * 2 + 1]) * dt;

      // Переносим снежинку к камере, когда она вышла за границы объёма.
      if (y < center.y - 6) {
        y = center.y + height;
        x = center.x + (Math.random() - 0.5) * area;
        z = center.z + (Math.random() - 0.5) * area;
      }
      if (x < center.x - half) x += area;
      else if (x > center.x + half) x -= area;
      if (z < center.z - half) z += area;
      else if (z > center.z + half) z -= area;

      arr[i * 3] = x;
      arr[i * 3 + 1] = y;
      arr[i * 3 + 2] = z;
    }
    geo.attributes.position.needsUpdate = true;
  }

  function reset(center) {
    const arr = geo.attributes.position.array;
    for (let i = 0; i < count; i++) {
      arr[i * 3] = center.x + (Math.random() - 0.5) * area;
      arr[i * 3 + 1] = center.y + Math.random() * height;
      arr[i * 3 + 2] = center.z + (Math.random() - 0.5) * area;
    }
    geo.attributes.position.needsUpdate = true;
  }

  return { points, update, reset };
}
