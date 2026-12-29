// src/stage.js — ПЕРЕКЛЮЧАТЕЛЬ СТУПЕНЕЙ 0..10.
//
// Каждая следующая ступень добавляет ровно одну вещь и ничего не ломает.
// Ступень 0 — минимальная рабочая игра (конь, всадник, камера, езда), она обязана
// работать всегда: в index.html есть аварийная кнопка «Ступень 0», если что-то падает.

export const MAX_STAGE = 10;

// features — что включено на этой ступени (накопительно).
export const STAGES = [
  {
    index: 0,
    title: 'Ступень 0 — базовая езда',
    note: 'Плоская земля, конь, всадник, камера, WASD. Работает всегда.',
    features: [],
  },
  {
    index: 1,
    title: 'Ступень 1 — аллюры',
    note: 'Шаг, рысь, галоп, осаживание и разворот на месте.',
    features: ['gaits'],
  },
  {
    index: 2,
    title: 'Ступень 2 — джойстик',
    note: 'Круг слева внизу с ручкой для телефона.',
    features: ['joystick'],
  },
  {
    index: 3,
    title: 'Ступень 3 — лес и камни',
    note: 'Ёлки и валуны: конь отворачивает и обходит, а не врезается.',
    features: ['obstacles'],
  },
  {
    index: 4,
    title: 'Ступень 4 — костры',
    note: 'Восемь костров, метка с расстоянием, счёт «из восьми».',
    features: ['campfires'],
  },
  {
    index: 5,
    title: 'Ступень 5 — лавина',
    note: 'Стартует с первым нажатием, разгоняется, догоняет.',
    features: ['avalanche'],
  },
  {
    index: 6,
    title: 'Ступень 6 — приборы',
    note: 'Таймер 75 с, дистанция до лавины, скорость, счёт.',
    features: ['hud'],
  },
  {
    index: 7,
    title: 'Ступень 7 — олени',
    note: 'Пугаются и убегают.',
    features: ['deer'],
  },
  {
    index: 8,
    title: 'Ступень 8 — снег',
    note: 'Снегопад вокруг камеры.',
    features: ['snow'],
  },
  {
    index: 9,
    title: 'Ступень 9 — горы и рельеф',
    note: 'Борта долины, подъём в гору, уклоны влияют на скорость.',
    features: ['mountains'],
  },
  {
    index: 10,
    title: 'Ступень 10 — отделка',
    note: 'Сглаживание камеры, итоги заезда, лучший результат.',
    features: ['polish'],
  },
];

export function getStage(index) {
  const i = Math.max(0, Math.min(MAX_STAGE, Math.round(Number(index) || 0)));
  const def = STAGES[i];
  const features = new Set();
  for (let k = 0; k <= i; k++) for (const f of STAGES[k].features) features.add(f);
  return {
    index: i,
    title: def.title,
    note: def.note,
    features,
    has: (name) => features.has(name),
  };
}

export const allStages = () => STAGES.map((s) => ({ ...s, features: new Set(s.features) }));

// Ступень из адресной строки (?stage=3) или из localStorage, иначе 0.
export function readStageFromEnv(env = globalThis, key = 'snow-valley.stage') {
  try {
    const url = env.location?.search ?? '';
    const m = /[?&]stage=(\d+)/.exec(url);
    if (m) return getStage(Number(m[1]));
    const saved = env.localStorage?.getItem(key);
    if (saved != null) return getStage(Number(saved));
  } catch {
    /* приватный режим — не беда */
  }
  return getStage(0);
}
