// src/sim/gait.js — ПОХОДКИ: шаг, рысь, галоп. Чистая модель, без three.js и DOM.
//
// Три аллюра отличаются ПОРЯДКОМ копыт, частотой, длиной шага и временем опоры:
//   • шаг   — 4 такта, в воздухе всегда ровно одна нога;
//   • рысь  — диагональные пары (передняя-левая + задняя-правая), две ноги в воздухе;
//   • галоп — 3 такта (задняя, диагональная пара, передняя) + фаза висения, все четыре в воздухе.
//
// Копыто на снегу НЕ скользит: пока нога стоит, её мировая точка закреплена — угол ноги
// подбирается так, чтобы копыто отъезжало назад ровно со скоростью коня. Скорость смешивает
// аллюры: до 2 м/с — шаг, до 5 м/с — рысь, выше — галоп.

import { clamp } from './random.js';

export const LEGS = ['fl', 'fr', 'hl', 'hr'];
export const LEG_LABEL = { fl: 'передняя-левая', fr: 'передняя-правая', hl: 'задняя-левая', hr: 'задняя-правая' };

// Порядок постановки копыт и параметры такта по каждому аллюру.
export const GAIT_FOOTFALL = {
  walk: {
    name: 'шаг',
    beats: 4,
    order: ['hl', 'fl', 'hr', 'fr'],
    freq: 1.05, // тактов в секунду
    duty: 0.75, // доля такта, когда копыто на земле (=> в воздухе ровно одна нога)
    phase: { hl: 0.0, fl: 0.25, hr: 0.5, fr: 0.75 },
    nominalSpeed: 2.0,
  },
  trot: {
    name: 'рысь',
    beats: 2,
    order: ['hl+fr', 'fl+hr'],
    freq: 1.6,
    duty: 0.5,
    phase: { hl: 0.0, fr: 0.0, fl: 0.5, hr: 0.5 },
    nominalSpeed: 5.0,
  },
  gallop: {
    name: 'галоп',
    beats: 3,
    order: ['hr', 'hl+fr', 'fl'],
    freq: 2.3,
    duty: 0.3,
    phase: { hr: 0.0, hl: 0.25, fr: 0.25, fl: 0.5 },
    nominalSpeed: 12.0,
  },
};

export const GAIT_KEYS = ['walk', 'trot', 'gallop'];

const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a || 1), 0, 1);
  return t * t * (3 - 2 * t);
};

// Веса аллюров по скорости. До 2 м/с — шаг, до 5 м/с — рысь, выше — галоп.
// Смена аллюра идёт узкой полосой вокруг порога, чтобы чистые аллюры оставались чистыми:
// ниже 1.7 — только шаг, 2.3..4.4 — только рысь, выше 5.5 — только галоп.
export const GAIT_THRESHOLDS = { walkToTrot: 2.0, trotToGallop: 5.0, band: 0.35 };

export function gaitWeights(speed) {
  const s = Math.abs(speed);
  const { walkToTrot, trotToGallop, band } = GAIT_THRESHOLDS;
  const toTrot = smoothstep(walkToTrot * (1 - band), walkToTrot * (1 + band), s);
  const toGallop = smoothstep(trotToGallop * (1 - band), trotToGallop * (1 + band), s);
  const walk = 1 - toTrot;
  const trot = toTrot * (1 - toGallop);
  const gallop = toTrot * toGallop;
  const sum = walk + trot + gallop || 1;
  return { walk: walk / sum, trot: trot / sum, gallop: gallop / sum };
}

// Итоговый аллюр-режим: какой из трёх сейчас главный (для приборов и позы всадника).
export function dominantGait(speed) {
  const w = gaitWeights(speed);
  let best = 'walk';
  for (const k of GAIT_KEYS) if (w[k] > w[best]) best = k;
  return best;
}

// Таблица походок: порядок, частота, длина шага (м) и время опоры (с) на данной скорости.
export function gaitTable(speed) {
  const w = gaitWeights(speed);
  const freq = GAIT_KEYS.reduce((a, k) => a + w[k] * GAIT_FOOTFALL[k].freq, 0);
  const duty = GAIT_KEYS.reduce((a, k) => a + w[k] * GAIT_FOOTFALL[k].duty, 0);
  const s = Math.abs(speed);
  return {
    freq,
    duty,
    stride: freq > 0 ? s / freq : 0,
    groundTime: freq > 0 ? duty / freq : 0,
    airborne: 4 * (1 - duty),
    mixing: w,
  };
}

export function createGaitState() {
  const legs = {};
  for (const leg of LEGS) legs[leg] = { angle: 0, lift: 0, contact: true, phase: 0, p: null, footFwd: 0, from: 0 };
  return {
    cycle: 0,
    legs,
    slipMax: { fl: 0, fr: 0, hl: 0, hr: 0 },
    planted: { fl: null, fr: null, hl: null, hr: null },
    lastForward: 0,
    freq: 0,
    duty: 0,
    amplitude: 0,
    airborne: 0,
  };
}

// Один шаг походки. forwardDistance — пройденный конём путь (м); по нему закрепляем копыта.
//
// Фаза каждой ноги — свой счётчик p, который только ВПЕРЁД идёт по кругу. Пока нога в опоре,
// счётчик крутится ровно на частоту такта, поэтому опора всегда кончается вовремя и копыто
// не волочится. Порядок копыт задаётся целевыми смещениями: пока нога В ВОЗДУХЕ, её счётчик
// подгоняется к нужному смещению — вперёд быстрее, назад медленнее, но никогда не назад.
export function stepGait(state, seed) {
  const speed = Math.abs(seed.speed ?? 0);
  const dt = seed.dt ?? 1 / 60;
  const legLength = seed.legLength ?? 0.88;
  const forwardDistance = seed.forwardDistance ?? state.lastForward;

  // Параметры такта берём по СГЛАЖЕННОЙ скорости: за один такт они почти не меняются.
  const blend = dt > 0 ? clamp(dt / 0.28, 0, 1) : 0;
  state.vFiltered = (state.vFiltered ?? speed) + (speed - (state.vFiltered ?? speed)) * blend;
  const vParam = state.vFiltered;

  const w = gaitWeights(vParam);
  const freq = GAIT_KEYS.reduce((a, k) => a + w[k] * GAIT_FOOTFALL[k].freq, 0);
  const duty = GAIT_KEYS.reduce((a, k) => a + w[k] * GAIT_FOOTFALL[k].duty, 0);
  state.freq = freq;
  state.duty = duty;

  // Ускорение замечаем по приросту скорости: на разгоне копыто ставим дальше вперёд,
  // иначе за время опоры конь уедет дальше, чем нога успеет отъехать — и копыто поедет.
  const rawAccel = dt > 0 ? (speed - (state.lastSpeed ?? speed)) / dt : 0;
  state.accel =
    state.lastSpeed == null ? clamp(rawAccel, -8, 8) : state.accel * 0.75 + clamp(rawAccel, -8, 8) * 0.25;
  state.lastSpeed = speed;

  const moving = speed > 0.12;

  // Начальный вынос ноги: тело пройдёт примерно speed·T + ½·a·T², копыто должно «съесть»
  // всю дистанцию, значит вынос = половина пути.
  const stanceTime = freq > 0 ? duty / freq : 0;
  const accelTerm = Math.max(0, state.accel) * 0.5 * stanceTime * stanceTime;
  const sinA = moving ? clamp((vParam * stanceTime + accelTerm) / (2 * legLength), 0, 0.999) : 0;
  const A = Math.asin(sinA);
  state.amplitude = moving ? A : 0;
  if (moving) state.cycle = (state.cycle + freq * dt) % 1;

  for (const leg of LEGS) {
    const out = state.legs[leg];
    const targetPh = GAIT_KEYS.reduce((a, k) => a + w[k] * GAIT_FOOTFALL[k].phase[leg], 0);

    if (!moving) {
      out.p = targetPh;
      out.phase = targetPh;
      out.angle = 0;
      out.lift = 0;
      out.contact = true;
      out.from = 0;
      state.planted[leg] = null;
      out.footFwd = forwardDistance;
      continue;
    }

    if (out.p == null) out.p = targetPh;

    // Двигаем счётчик фазы. В опоре — ровно с частотой такта, поэтому опора кончается вовремя
    // и копыто не волочится. В переносе — подгоняем порядок копыт, держась ЗА ОПОРНУЮ ногу (hl):
    // отстаём — быстрее, спешим — медленнее, но счётчик идёт только вперёд.
    let advance = freq;
    if (out.p >= duty && leg !== 'hl') {
      const refPh = state.phaseHl == null ? 0 : state.phaseHl;
      const refTarget = state.targetPhHl == null ? 0 : state.targetPhHl;
      const relTarget = (((targetPh - refTarget) % 1) + 1) % 1;
      const desired = (refPh + relTarget) % 1;
      const delta = ((((desired - out.p + 0.5) % 1) + 1) % 1) - 0.5;
      if (Math.abs(delta) > 0.02) advance = freq * clamp(1 + delta * 1.6, 0.2, 2.2);
    }
    out.p = (out.p + advance * dt) % 1;
    const p = out.p;
    out.phase = p;

    if (leg === 'hl') {
      state.phaseHl = p;
      state.targetPhHl = targetPh;
    }

    if (p < duty) {
      // ОПОРА. Копыто закреплено в мире: при постановке запоминаем его мировую точку,
      // дальше угол ноги такой, чтобы копыто осталось ровно там, сколько бы конь ни прошёл.
      out.contact = true;
      out.lift = 0;
      if (state.planted[leg] == null) state.planted[leg] = forwardDistance + legLength * sinA;
      const want = (state.planted[leg] - forwardDistance) / legLength;
      const reached = clamp(want, -0.999, 0.999);
      out.angle = Math.asin(reached);
      // Провал закрепления: копыто не дотянулось (резко сменилась скорость) — это и есть скольжение.
      const slip = Math.abs(want - reached) * legLength;
      if (slip > state.slipMax[leg]) state.slipMax[leg] = slip;
    } else {
      // ПЕРЕНОС: нога быстро возвращается вперёд и приподнимается.
      if (out.contact) out.from = out.angle; // только что оторвались — с этого угла и уходим
      const s = (p - duty) / (1 - duty);
      const e = s * s * (3 - 2 * s);
      out.angle = out.from + (A - out.from) * e;
      out.lift = Math.sin(Math.PI * s);
      out.contact = false;
      state.planted[leg] = null;
    }

    // Мировая координата копыта вдоль пути: тело прошло forwardDistance, копыто — на L·sin.
    out.footFwd = forwardDistance + legLength * Math.sin(out.angle);
  }

  state.lastForward = forwardDistance;
  // Сколько ног сейчас на земле (для приборов и проверок).
  state.airborne = LEGS.reduce((a, leg) => a + (state.legs[leg].contact ? 0 : 1), 0);

  // Покачивание корпуса и кивок головой — тоже часть походки, но у них своя фаза.
  const phase2 = state.cycle * Math.PI * 2;
  state.sway = Math.sin(phase2) * state.amplitude;
  state.headNod = Math.sin(phase2 * (state.duty >= 0.6 ? 1 : 0.5)) * state.amplitude * 0.5;
  return state;
}

// ------------------------------------------------------------------ поза для костей
// Из состояния походки делаем УГЛЫ костей — ровно те, что кладём в bone.rotation.x.
// Единая точка правды: и конь, и олень берут углы отсюда.
//   hipX     — размах ноги (+X у кости уводит копыто назад, поэтому размах инвертируем);
//   kneeX    — подгиб на переносе (в опоре почти прям);
//   pasternX — мелкая компенсация, чтобы копыто смотрело вниз.
export const BONE_LIMITS = { kneeMax: 1.15, pasternMax: 0.5, headNodMax: 0.18, swayMax: 0.12, tailMax: 0.4 };

export function legPose(state, leg) {
  const l = state.legs[leg];
  const hipX = -l.angle;
  const kneeX = BONE_LIMITS.kneeMax * l.lift;
  const pasternX = -BONE_LIMITS.pasternMax * l.lift + l.angle * 0.12;
  return { hipX, kneeX, pasternX, contact: l.contact, lift: l.lift, phase: l.phase };
}

export function bodyPose(state) {
  const sw = clamp(state.sway ?? 0, -BONE_LIMITS.swayMax, BONE_LIMITS.swayMax);
  const nod = clamp(state.headNod ?? 0, -BONE_LIMITS.headNodMax, BONE_LIMITS.headNodMax);
  return {
    roll: sw, // крен спины вбок (вокруг продольной оси)
    yaw: sw * 0.5, // лёгкий поворот корпуса
    neck: nod * 1.6,
    headNod: nod, // кивок головы
    tailSwing: sw * 2.2,
    bob: Math.abs(sw) * 0.35, // мелкое подпрыгивание корпуса
  };
}

// Насколько всадник «облегчается» (встаёт на стременах) в рыси: 1 — стоит, 0 — сидит.
export function riderPost(speed) {
  const w = gaitWeights(speed);
  // Стоячая рысь даёт облегчение; в галопе всадник садится и наклоняется вперёд.
  return clamp(w.trot * 0.8 + w.walk * 0.12, 0, 0.9);
}
