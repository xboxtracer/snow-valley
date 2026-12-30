// src/view/models.js — НАСТОЯЩИЕ МОДЕЛИ (ступень 3).
//
// Здесь только загрузка GLB и мелкие помощники. Никакой логики езды: она в src/sim/*.
// Модели лежат в assets/ и собраны заранее (см. tools в PROMPT.md): копыта на нуле,
// нос смотрит в +Z (вперёд по игре), верх — +Y, кости названы по-русски-латински (fl_hip, spine1…).

import * as THREE from 'three';
import { GLTFLoader } from '../../vendor/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from '../../vendor/jsm/utils/SkeletonUtils.js';

export const MODEL_URLS = {
  horse: './assets/loshad.glb',
  rider: './assets/vsadnik.glb',
  deer: './assets/olen.glb',
};

// Теневые/телефонные LOD (5–6 000 треугольников). Грузятся отдельно, по требованию.
export const SHADOW_URLS = {
  horse: './assets/loshad_shadow.glb',
  rider: './assets/vsadnik_shadow.glb',
  deer: './assets/olen_shadow.glb',
};

const loader = new GLTFLoader();

function loadOne(url) {
  return new Promise((resolve, reject) => loader.load(url, resolve, undefined, reject));
}

// Загрузить набор моделей: { horse: gltf, rider: gltf, deer: gltf }.
export async function loadModels(urls = MODEL_URLS) {
  const keys = Object.keys(urls);
  const gltfs = await Promise.all(keys.map((k) => loadOne(urls[k])));
  const out = {};
  keys.forEach((k, i) => {
    out[k] = gltfs[i];
  });
  return out;
}

// Карта «имя кости → кость»: у GLTFLoader кости это объекты с isBone.
export function boneMap(root) {
  const bones = Object.create(null);
  root.traverse((o) => {
    if (o.isBone) {
      bones[o.name] = o;
      // Запоминаем ПОЗУ ПОКОЯ: у «диагональных» костей (руки и ноги всадника)
      // посадочный поворот не нулевой, и его нельзя терять.
      o.userData.restQuat = o.quaternion.clone();
    }
  });
  return bones;
}

const _euler = new THREE.Euler();
const _delta = new THREE.Quaternion();

// Повернуть кость на углы (x, y, z) В ЕЁ СОБСТВЕННОЙ системе отсчёта:
// итог = поза покоя × поворот. Если просто писать bone.rotation.x = …, то у костей
// с непустой посадочной ориентацией поворот её затирает — и модель разрывает.
export function poseLocal(bone, x = 0, y = 0, z = 0) {
  if (!bone) return;
  _euler.set(x, y, z);
  _delta.setFromEuler(_euler);
  const rest = bone.userData.restQuat;
  if (rest) bone.quaternion.copy(rest).multiply(_delta);
  else bone.quaternion.copy(_delta);
}

// Клон со скелетом: из одной модели делаем много оленей, не загружая GLB заново.
export function instanceOf(root) {
  const clone = cloneSkinned(root);
  clone.traverse((o) => {
    if (o.isMesh || o.isSkinnedMesh) {
      o.frustumCulled = false; // скелет двигает вершины — сфера не врёт
      o.castShadow = false;
      o.receiveShadow = false;
      // У моделей TRELLIS тонкие открытые места (рукава, полы куртки): с отсечением
      // задних граней в них зияют дыры. Рисуем обе стороны.
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m && m.isMeshStandardMaterial) m.side = THREE.DoubleSide;
      }
    }
  });
  return clone;
}

// Сколько треугольников в модели (для проверки LOD).
export function triangleCount(root) {
  let tris = 0;
  root.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    if (g.index) tris += g.index.count / 3;
    else if (g.attributes.position) tris += g.attributes.position.count / 3;
  });
  return Math.round(tris);
}
