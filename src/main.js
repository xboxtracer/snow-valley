// src/main.js — точка входа. Разбирает ступень, строит интерфейс, запускает игру.

import { getStage, STAGES, MAX_STAGE } from './stage.js';
import { createGame } from './game.js';
import { loadMap } from './sim/heightmap.js';

const STAGE_KEY = 'snow-valley.stage';

function safeGet(key) {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}
function safeSet(key, value) {
  try {
    globalThis.localStorage?.setItem(key, String(value));
  } catch {
    /* приватный режим — не беда */
  }
}

function pickStageIndex() {
  const params = new URLSearchParams(globalThis.location.search);
  const raw = params.get('stage') ?? safeGet(STAGE_KEY) ?? '0';
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.min(MAX_STAGE, Math.round(n))) : 0;
}

function buildStageBar(stage) {
  const select = document.getElementById('stage-select');
  if (!select) return;
  for (const s of STAGES) {
    const opt = document.createElement('option');
    opt.value = String(s.index);
    opt.textContent = s.title;
    select.appendChild(opt);
  }
  select.value = String(stage.index);
  select.addEventListener('change', () => {
    safeSet(STAGE_KEY, select.value);
    const url = new URL(globalThis.location.href);
    url.searchParams.set('stage', select.value);
    globalThis.location.href = url.toString();
  });
}

function showError(err) {
  const overlay = document.getElementById('overlay-error');
  const text = document.getElementById('error-text');
  if (text) text.textContent = `${err?.name || 'Ошибка'}: ${err?.message || err}\n\n${err?.stack || ''}`.slice(0, 1200);
  overlay?.classList.remove('hidden');
  console.error(err);
}

async function boot() {
  const index = pickStageIndex();
  const stage = getStage(index);
  buildStageBar(stage);

  const canvas = document.getElementById('gl');
  if (!canvas) throw new Error('Не найден canvas #gl');

  const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
  if (!gl) throw new Error('Браузер не отдал WebGL');

  // Со ступени 1 (гидроэрозия) подгружаем настоящий рельеф, вырезанный водой.
  // Нет карты — не беда: будет процедурный, игра всё равно запустится.
  let map = null;
  if (stage.has('mountains')) {
    try {
      map = await loadMap();
    } catch (err) {
      console.warn('Карта рельефа не загрузилась, берём процедурную:', err?.message || err);
    }
  }

  // Ступень 0 работает всегда: если что-то падает выше, предлагаем спуститься.
  let game;
  try {
    const forestDebug = new URLSearchParams(globalThis.location.search).get('forest');
    game = createGame({ canvas, stage, storage: globalThis.localStorage, map, forestDebug });
  } catch (err) {
    showError(err);
    return;
  }
  globalThis.__snowValley = game;
  game.start();

  globalThis.addEventListener('keydown', (e) => {
    if (e.code === 'KeyR' && !e.repeat) game.restart();
  });
  globalThis.addEventListener('error', (e) => {
    if (!window.__snowValleyErrorShown) {
      window.__snowValleyErrorShown = true;
      showError(e.error || new Error(e.message));
    }
  });

  document.body.classList.remove('loading');
}

boot().catch((err) => showError(err));
