// src/sim/controls.js — УПРАВЛЕНИЕ (математика ввода). Без DOM и three.js.
//
// Сюда приходят три независимых источника: клавиатура, виртуальный джойстик
// (телефон) и мышь (перетаскивание). Наружу отдаётся одно: {throttle, steer}.
//   throttle: -1..+1   (+ вперёд — аллюр растёт, - назад — осаживание)
//   steer:    -1..+1   (+ вправо)
//
// Вся эта логика проверяема без картинки: см. tests/tests.js.

import { clamp, moveTowards } from './random.js';

// Порог «палец/клавиша отпущены». Ниже него конь стоит.
export const DEAD_ZONE = 0.1;

export const KEY_MAP = {
  KeyW: { throttle: 0.62 },
  ArrowUp: { throttle: 0.62 },
  KeyS: { throttle: -0.85 },
  ArrowDown: { throttle: -0.85 },
  KeyA: { steer: -1 },
  ArrowLeft: { steer: -1 },
  KeyD: { steer: 1 },
  ArrowRight: { steer: 1 },
  ShiftLeft: { faster: true },
  ShiftRight: { faster: true },
  Space: { brake: true },
};

export function createInput() {
  return {
    throttle: 0, // текущее сглаженное значение
    steer: 0,
    rawThrottle: 0, // цель от источника
    rawSteer: 0,
    source: 'none', // 'key' | 'stick' | 'mouse' | 'none'
    mag: 0,
    keys: new Set(),
    // Клавиатура: отдельные флаги, чтобы мышь/стик её не перебивали.
    keyThrottle: 0,
    keySteer: 0,
    stick: null, // { throttle, steer, mag }
    mouse: null,
    active: false, // нажимали ли вообще — старт лавины
    ramp: 4.5, // скорость отклика клавиатуры, 1/с
  };
}

// Джойстик/мышь: смещение ручки от центра -> throttle/steer.
// y вверх = вперёд (в экранных координатах вверх это -dy, поэтому знак задаёт вызывающий).
export function stickToInput(dx, dyUp, radius) {
  const len = Math.hypot(dx, dyUp);
  const mag = clamp(len / radius, 0, 1);
  if (mag < DEAD_ZONE) return { throttle: 0, steer: 0, mag: 0 };
  const nx = clamp(dx / radius, -1, 1);
  const ny = clamp(dyUp / radius, -1, 1);
  return { throttle: ny, steer: nx, mag };
}

export function setKeys(input, keys) {
  input.keys = keys instanceof Set ? keys : new Set(keys);
  let th = 0;
  let st = 0;
  let faster = false;
  let brake = false;
  for (const code of input.keys) {
    const m = KEY_MAP[code];
    if (!m) continue;
    if (m.throttle !== undefined) th += m.throttle;
    if (m.steer !== undefined) st += m.steer;
    if (m.faster) faster = true;
    if (m.brake) brake = true;
  }
  // Клавиатура — цифровая, но сглаживаем в stepInput, чтобы аллюры читались глазом.
  if (faster && th > 0) th = 1;
  input.keyThrottle = clamp(th, -1, 1);
  input.keySteer = clamp(st, -1, 1);
  input.keyBrake = brake;
  return input;
}

export function setStick(input, stick) {
  input.stick = stick ? clampStick(stick) : null;
  return input;
}

export function setMouseStick(input, stick) {
  input.mouse = stick ? clampStick(stick) : null;
  return input;
}

function clampStick(s) {
  return {
    throttle: clamp(s.throttle, -1, 1),
    steer: clamp(s.steer, -1, 1),
    mag: clamp(s.mag ?? Math.hypot(s.throttle, s.steer), 0, 1),
  };
}

// Один шаг: выбрать активный источник и сгладить значения.
export function stepInput(input, dt) {
  const stickMag = input.stick ? input.stick.mag : 0;
  const mouseMag = input.mouse ? input.mouse.mag : 0;
  const keyMag = Math.max(Math.abs(input.keyThrottle), Math.abs(input.keySteer));

  let throttle = 0;
  let steer = 0;
  let source = 'none';

  if (stickMag > 0) {
    // Джойстик отдаётся как есть: ступени аллюров делают его «живым» на ощупь.
    throttle = input.stick.throttle;
    steer = input.stick.steer;
    source = 'stick';
  } else if (mouseMag > 0) {
    throttle = input.mouse.throttle;
    steer = input.mouse.steer;
    source = 'mouse';
  } else if (keyMag > 0) {
    source = 'key';
  }

  if (source === 'key') {
    // Клавиши догоняют цель плавно — видно, как конь переходит с шага в галоп.
    input.throttle = moveTowards(input.throttle, input.keyThrottle, input.ramp * dt * 1.6);
    input.steer = moveTowards(input.steer, input.keySteer, input.ramp * dt * 2.4);
  } else if (source === 'none') {
    input.throttle = moveTowards(input.throttle, 0, input.ramp * dt * 2.2);
    input.steer = moveTowards(input.steer, 0, input.ramp * dt * 3);
  } else {
    input.throttle = throttle;
    input.steer = steer;
  }

  input.mag = Math.max(Math.abs(input.throttle), Math.abs(input.steer));
  input.source = source;
  if (input.mag > 0.02 || source !== 'none') input.active = true;
  return input;
}

export const inputIsPressing = (input) => Math.abs(input.throttle) > 0.02 || Math.abs(input.steer) > 0.02;
