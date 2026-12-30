// src/view/scene.js — камера, свет, туман. Общая сцена для всех ступеней.

import * as THREE from 'three';
import { damp } from '../sim/random.js';

export const CAMERA_DEFAULTS = {
  back: 8.4,
  up: 4.8,
  lookUp: 1.9,
  lookAhead: 4.5,
  fov: 58,
  fovFast: 66,
  far: 2600,
};

export function createRenderContext(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xbcd9f2);
  scene.fog = new THREE.Fog(0xcfe4f7, 150, 1400);

  const camera = new THREE.PerspectiveCamera(CAMERA_DEFAULTS.fov, 1, 0.5, CAMERA_DEFAULTS.far);
  camera.position.set(0, 6, -10);

  const hemi = new THREE.HemisphereLight(0xe8f4ff, 0x93a4bd, 1.15);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff6e8, 1.25);
  sun.position.set(70, 130, 45);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xbcd4ff, 0.35);
  fill.position.set(-60, 40, -80);
  scene.add(fill);

  // Тёплый отблеск от ближайшего зажжённого костра.
  const fireGlow = new THREE.PointLight(0xff9a3c, 0, 34, 2);
  fireGlow.visible = false;
  scene.add(fireGlow);

  const ctx = { renderer, scene, camera, sun, hemi, fireGlow, canvas, size: { w: 1, h: 1 } };
  resizeRenderContext(ctx);
  return ctx;
}

export function resizeRenderContext(ctx, w = globalThis.innerWidth, h = globalThis.innerHeight) {
  const width = Math.max(1, w);
  const height = Math.max(1, h);
  ctx.size.w = width;
  ctx.size.h = height;
  ctx.renderer.setSize(width, height, false);
  ctx.camera.aspect = width / height;
  ctx.camera.updateProjectionMatrix();
}

// Камера сзади и чуть выше. Сглаживание и «дыхание» включаются по возможности polish.
export function updateChaseCamera(camera, ride, dt, opts = {}) {
  const c = { ...CAMERA_DEFAULTS, ...opts };
  const fx = Math.sin(ride.heading);
  const fz = Math.cos(ride.heading);
  const speedRatio = Math.min(1, Math.abs(ride.speed) / 13);

  const wantX = ride.x - fx * (c.back + speedRatio * 1.4);
  const wantZ = ride.z - fz * (c.back + speedRatio * 1.4);
  let wantY = ride.y + c.up + speedRatio * 0.5;

  // Ёлка или камень между камерой и всадником — подтягиваем камеру ближе.
  let pull = 1;
  if (opts.obstacles?.length) {
    const ex = wantX - ride.x;
    const ez = wantZ - ride.z;
    const steps = 7;
    for (let i = 1; i <= steps; i++) {
      const f = i / steps;
      const sx = ride.x + ex * f;
      const sz = ride.z + ez * f;
      let blocked = false;
      for (const o of opts.obstacles) {
        if (Math.hypot(sx - o.x, sz - o.z) < (o.radius || 1) + 1.1) {
          blocked = true;
          break;
        }
      }
      if (blocked) {
        pull = Math.max(0.34, (i - 1) / steps);
        break;
      }
    }
    // Подтянулись — заодно поднимаемся, иначе смотрим всаднику в затылок.
    if (pull < 1) wantY += (1 - pull) * 3.2;
  }

  const targetX = ride.x + (wantX - ride.x) * pull;
  const targetZ = ride.z + (wantZ - ride.z) * pull;

  // К цели тянемся плавно, обратно от препятствия — быстрее, чтобы не проваливаться в ствол.
  const base = c.smooth === false ? 1 : 1 - Math.exp(-(c.smoothRate ?? 6.5) * dt);
  const k = pull < 1 ? Math.min(1, base * 2.4) : base;
  camera.position.x += (targetX - camera.position.x) * k;
  camera.position.y += (wantY - camera.position.y) * k;
  camera.position.z += (targetZ - camera.position.z) * k;

  // Не проваливаемся под снег.
  const groundY = opts.terrain ? opts.terrain.heightAt(camera.position.x, camera.position.z) : 0;
  if (camera.position.y < groundY + 1.6) camera.position.y = groundY + 1.6;

  camera.up.set(0, 1, 0);
  camera.lookAt(ride.x + fx * c.lookAhead, ride.y + c.lookUp, ride.z + fz * c.lookAhead);

  const wantFov = c.fov + (c.fovFast - c.fov) * speedRatio;
  camera.fov = opts.polish ? damp(camera.fov, wantFov, 3, dt) : wantFov;
  camera.updateProjectionMatrix();

  if (opts.shake > 0) {
    camera.position.x += (Math.random() - 0.5) * opts.shake;
    camera.position.y += (Math.random() - 0.5) * opts.shake;
  }
  return camera;
}
