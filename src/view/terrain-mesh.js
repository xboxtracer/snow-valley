// src/view/terrain-mesh.js — отрисовка РЕЛЬЕФА (снежная плоскость) и бортов-гор.

import * as THREE from 'three';

export function createTerrainMesh(terrain) {
  const { positions, indices, colors } = terrain.mesh;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (colors) geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeVertexNormals();

  const mat = new THREE.MeshLambertMaterial({
    color: colors ? 0xffffff : 0xf3f8ff,
    vertexColors: !!colors,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'terrain';
  mesh.frustumCulled = false;
  return mesh;
}

