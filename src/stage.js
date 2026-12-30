// src/stage.js — ПЕРЕКЛЮЧАТЕЛЬ СТУПЕНЕЙ 0..3.
//
// Номер ступени называет автор игры, а не код: одна ступень — одна названная вещь,
// следующая содержит предыдущую и ничего не ломает. Ступень 0 — это вся игра по
// первому промту, она обязана работать всегда: в index.html есть аварийная кнопка
// «Ступень 0», если что-то падает выше.
//
//   0 — игра по первому промту: вся база, ровная долина, без эрозии и леса
//   1 — гидроэрозия: настоящий рельеф, вырезанный водой
//   2 — лес: диск Пуассона (~45 000 ёлок с непересекающимися кругами)
//   3 — модели коня, всадника и оленя + смешивание походок
//
// Дальше ступени добавляются только тогда, когда автор назовёт номер.

export const MAX_STAGE = 3;

// features — что включено на этой ступени (накопительно).
export const STAGES = [
  {
    index: 0,
    title: 'Ступень 0 — игра по первому промту',
    note: 'Ровная долина: конь, всадник, аллюры, джойстик, костры, лавина, приборы, олени, снег. Работает всегда.',
    features: ['gaits', 'joystick', 'campfires', 'avalanche', 'hud', 'deer', 'snow', 'polish'],
  },
  {
    index: 1,
    title: 'Ступень 1 — гидроэрозия',
    note: 'Настоящий рельеф: борта долины, подъём в гору, уклоны влияют на скорость.',
    features: ['mountains'],
  },
  {
    index: 2,
    title: 'Ступень 2 — лес (диск Пуассона)',
    note: '~45 000 ёлок с непересекающимися кругами; конь отворачивает и обходит.',
    features: ['obstacles'],
  },
  {
    index: 3,
    title: 'Ступень 3 — модели и смешивание походок',
    note: 'Настоящие модели коня, всадника и оленя; походки смешиваются по скорости.',
    features: ['models'],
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
