// src/view/input-dom.js — УПРАВЛЕНИЕ: подписка на клавиатуру, джойстик и мышь.
//
// Сама математика — в src/sim/controls.js (её можно проверить без браузера).
// Здесь только события и ручка джойстика на экране.

import { setKeys, setStick, setMouseStick, stickToInput } from '../sim/controls.js';
import { clamp } from '../sim/random.js';

const PREVENT = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight',
]);

export function createInputDom({ input, canvas, stickBase, stickHandle, mouseStick, stage, onFirstPress }) {
  const keys = new Set();
  let firstDone = false;

  const press = () => {
    if (!firstDone) {
      firstDone = true;
      onFirstPress?.();
    }
  };

  const onKeyDown = (e) => {
    if (e.repeat) return;
    if (PREVENT.has(e.code)) e.preventDefault();
    keys.add(e.code);
    setKeys(input, keys);
    if (e.code !== 'Escape') press();
  };
  const onKeyUp = (e) => {
    keys.delete(e.code);
    setKeys(input, keys);
  };
  const clearKeys = () => {
    keys.clear();
    setKeys(input, keys);
  };

  globalThis.addEventListener('keydown', onKeyDown);
  globalThis.addEventListener('keyup', onKeyUp);
  globalThis.addEventListener('blur', clearKeys);

  // --- Джойстик (телефон) ---
  const stickEnabled = stage.has('joystick');
  let stickPointer = null;

  function stickGeometry() {
    const r = stickBase.getBoundingClientRect();
    return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, radius: r.width * 0.4 };
  }

  function moveStickVisual(dx, dyUp, radius) {
    const len = Math.hypot(dx, dyUp);
    const k = len > radius ? radius / len : 1;
    stickHandle.style.transform = `translate(${dx * k}px, ${-dyUp * k}px)`;
  }

  const onStickDown = (e) => {
    if (!stickEnabled) return;
    e.preventDefault();
    stickPointer = e.pointerId;
    stickBase.setPointerCapture?.(e.pointerId);
    stickBase.classList.add('active');
    press();
    onStickMove(e);
  };
  const onStickMove = (e) => {
    if (stickPointer === null || e.pointerId !== stickPointer) return;
    const { cx, cy, radius } = stickGeometry();
    const dx = e.clientX - cx;
    const dyUp = cy - e.clientY;
    const s = stickToInput(dx, dyUp, radius);
    setStick(input, s.mag > 0 ? s : null);
    moveStickVisual(dx, dyUp, radius * 1.05);
  };
  const onStickUp = (e) => {
    if (stickPointer === null || (e && e.pointerId !== stickPointer)) return;
    stickPointer = null;
    stickBase.classList.remove('active');
    setStick(input, null);
    stickHandle.style.transform = 'translate(0px, 0px)';
  };

  if (stickBase) {
    stickBase.addEventListener('pointerdown', onStickDown);
    stickBase.addEventListener('pointermove', onStickMove);
    stickBase.addEventListener('pointerup', onStickUp);
    stickBase.addEventListener('pointercancel', onStickUp);
    stickBase.addEventListener('lostpointercapture', onStickUp);
    // Клик по кругу не должен прокручивать страницу.
    stickBase.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  }

  // --- Мышь: тянем от точки нажатия, как за ручку ---
  let mouseId = null;
  let mouseOrigin = { x: 0, y: 0 };
  const MOUSE_RADIUS = 90;

  const onCanvasDown = (e) => {
    if (e.pointerType === 'touch') return; // на телефоне есть джойстик
    if (mouseId !== null) return;
    mouseId = e.pointerId;
    mouseOrigin = { x: e.clientX, y: e.clientY };
    canvas.setPointerCapture?.(e.pointerId);
    canvas.classList.add('dragging');
    if (mouseStick) {
      mouseStick.style.left = `${e.clientX}px`;
      mouseStick.style.top = `${e.clientY}px`;
      mouseStick.classList.add('active');
    }
    press();
  };
  const onCanvasMove = (e) => {
    if (mouseId === null || e.pointerId !== mouseId) return;
    const dx = e.clientX - mouseOrigin.x;
    const dyUp = mouseOrigin.y - e.clientY;
    const s = stickToInput(dx, dyUp, MOUSE_RADIUS);
    setMouseStick(input, s.mag > 0 ? s : null);
  };
  const onCanvasUp = (e) => {
    if (mouseId === null || (e && e.pointerId !== mouseId)) return;
    mouseId = null;
    canvas.classList.remove('dragging');
    mouseStick?.classList.remove('active');
    setMouseStick(input, null);
  };

  canvas.addEventListener('pointerdown', onCanvasDown);
  canvas.addEventListener('pointermove', onCanvasMove);
  canvas.addEventListener('pointerup', onCanvasUp);
  canvas.addEventListener('pointercancel', onCanvasUp);
  globalThis.addEventListener('pointerup', onCanvasUp);

  function setStickVisible(v) {
    if (stickBase) stickBase.classList.toggle('hidden', !v);
  }

  function destroy() {
    globalThis.removeEventListener('keydown', onKeyDown);
    globalThis.removeEventListener('keyup', onKeyUp);
    globalThis.removeEventListener('blur', clearKeys);
    globalThis.removeEventListener('pointerup', onCanvasUp);
  }

  return { setStickVisible, destroy, stickEnabled: stickEnabled && !!stickBase };
}
