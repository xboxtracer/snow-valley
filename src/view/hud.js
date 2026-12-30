// src/view/hud.js — приборы на экране: таймер, дистанция до лавины, скорость, счёт,
// метка ближайшего костра, джойстик и итог заезда.

import * as THREE from 'three';

const el = (id) => document.getElementById(id);

export function createHud(stage) {
  const refs = {
    root: el('hud'),
    time: el('stat-time'),
    gap: el('stat-gap'),
    speed: el('stat-speed'),
    score: el('stat-score'),
    gapBlock: el('block-gap'),
    timeBlock: el('block-time'),
    scoreBlock: el('block-score'),
    gait: el('stat-gait'),
    slip: el('stat-slip'),
    slipBlock: el('block-slip'),
    targetLine: el('target-line'),
    arrow: el('target-arrow'),
    toast: el('toast'),
    end: el('overlay-end'),
    endTitle: el('end-title'),
    endBody: el('end-body'),
    endBest: el('end-best'),
    restart: el('btn-restart'),
    stageNote: el('stage-note'),
    hint: el('controls-hint'),
    stick: el('joystick'),
  };

  // Стрелка-метка на краю экрана.
  const arrow = document.createElement('div');
  arrow.id = 'target-arrow-auto';
  arrow.className = 'target-arrow-auto hidden';
  arrow.innerHTML = '<span></span>';
  document.body.appendChild(arrow);

  let toastTimer = 0;
  let showTime = stage.has('hud') || stage.has('avalanche') || stage.has('campfires');
  let showScore = stage.has('campfires');
  let showGap = stage.has('avalanche');
  const showSlip = stage.has('models');

  if (refs.timeBlock) refs.timeBlock.classList.toggle('hidden', !showTime);
  if (refs.scoreBlock) refs.scoreBlock.classList.toggle('hidden', !showScore);
  if (refs.gapBlock) refs.gapBlock.classList.toggle('hidden', !showGap);
  if (refs.slipBlock) refs.slipBlock.classList.toggle('hidden', !showSlip);
  if (refs.stageNote) {
    refs.stageNote.textContent = `${stage.title}${stage.note ? ' — ' + stage.note : ''}`;
  }
  if (refs.hint) {
    refs.hint.textContent = stage.has('joystick')
      ? 'Джойстик слева внизу: чуть вперёд — шаг, дальше — рысь, до упора — галоп. Вбок — поворот, вниз — тормоз. Или WASD / мышь.'
      : 'Управление: W A S D или стрелки. Shift — галоп, вниз — осаживание. Мышь: зажать и потянуть.';
  }

  const projected = new THREE.Vector3();

  function toast(text, cls = '') {
    if (!refs.toast) return;
    refs.toast.textContent = text;
    refs.toast.className = `toast show ${cls}`;
    toastTimer = 2.2;
  }

  function updateArrow(world, camera) {
    const t = world.target;
    if (!t || !camera) {
      arrow.classList.add('hidden');
      if (refs.targetLine) refs.targetLine.classList.add('hidden');
      return;
    }
    const groundY = world.terrain ? world.terrain.heightAt(t.x, t.z) : 0;
    projected.set(t.x, groundY + 4, t.z).project(camera);
    const w = globalThis.innerWidth;
    const h = globalThis.innerHeight;
    const behind = projected.z > 1;
    let sx = (projected.x * 0.5 + 0.5) * w;
    let sy = (-projected.y * 0.5 + 0.5) * h;
    if (behind) {
      sx = w - sx;
      sy = h - sy;
    }
    const onScreen = !behind && sx > 60 && sx < w - 60 && sy > 60 && sy < h - 60;

    if (refs.targetLine) {
      refs.targetLine.classList.remove('hidden');
      refs.targetLine.textContent = `До костра ${Math.round(t.distance)} м`;
    }

    if (onScreen) {
      arrow.classList.add('hidden');
      return;
    }
    // Прижимаем к краю экрана и поворачиваем в сторону цели.
    const cx = w / 2;
    const cy = h / 2;
    let dx = sx - cx;
    let dy = sy - cy;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const rx = (w / 2 - 70) * Math.abs(dx);
    const ry = (h / 2 - 110) * Math.abs(dy);
    const scale = Math.min(rx / (Math.abs(dx) || 1e-6), ry / (Math.abs(dy) || 1e-6));
    const px = cx + dx * scale;
    const py = cy + dy * scale;
    const angle = Math.atan2(dy, dx);
    arrow.style.left = `${px}px`;
    arrow.style.top = `${py}px`;
    arrow.querySelector('span').style.transform = `rotate(${angle}rad)`;
    arrow.classList.remove('hidden');
    arrow.classList.toggle('pulse', t.distance > 120);
  }

  function render(world, ctx2 = {}) {
    const dt = ctx2.dt ?? 0.016;

    if (refs.speed) {
      const v = Math.abs(world.ride.speed);
      refs.speed.textContent = `${v.toFixed(1)} м/с`;
    }
    if (refs.gait) {
      const r = world.ride;
      const label = r.gait === 'back' ? 'пятится' : r.gaitName;
      refs.gait.textContent = `${label}${r.avoiding ? ' · объезд' : r.blocked ? ' · упирается' : ''}`;
    }
    if (showTime && refs.time) {
      const left = world.campfires.length || world.avalanche ? world.timeLeft : null;
      const secs = left == null ? world.elapsed : left;
      const m = Math.floor(secs / 60);
      const s = Math.floor(secs % 60);
      const cs = Math.floor((secs * 100) % 100);
      refs.time.textContent = `${m}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
      refs.time.classList.toggle('danger', left != null && left <= 15);
    }
    if (showGap && refs.gap) {
      const gap = world.avalancheGap;
      refs.gap.textContent = gap == null ? '—' : `${Math.round(gap)} м`;
      refs.gap.classList.toggle('danger', gap != null && gap < 25);
    }
    if (showScore && refs.score) {
      refs.score.textContent = `${world.lit} из ${world.rules.firesTotal}`;
    }
    if (showSlip && refs.slip) {
      const mm = (ctx2.hoofSlip ?? 0) * 1000;
      refs.slip.textContent = `${mm.toFixed(0)} мм`;
      refs.slip.classList.toggle('danger', mm > 20);
    }

    updateArrow(world, ctx2.camera);

    if (toastTimer > 0) {
      toastTimer -= dt;
      if (toastTimer <= 0) refs.toast?.classList.remove('show');
    }
  }

  function showEnd(world) {
    if (!refs.end) return;
    const win = world.status === 'win';
    refs.endTitle.textContent = win ? 'Все костры горят!' : 'Заезд окончен';
    let body = '';
    if (win) {
      body = `Восемь костров зажжены за ${world.elapsed.toFixed(1)} с. Лавина отстала на ${Math.round(world.avalancheGap ?? 0)} м.`;
    } else if (world.reason === 'caught') {
      body = `Лавина догнала всадника. Успели зажечь ${world.lit} из ${world.rules.firesTotal}.`;
    } else if (world.reason === 'time') {
      body = `Время вышло. Зажжено ${world.lit} из ${world.rules.firesTotal}.`;
    } else {
      body = `Зажжено ${world.lit} из ${world.rules.firesTotal}.`;
    }
    if (world.buried) body += ` Засыпано костров: ${world.buried}.`;
    refs.endBody.textContent = body;

    const b = world.best;
    if (refs.endBest) {
      const parts = [`заездов: ${b.runs || 1}`, `лучший счёт: ${b.lit} из ${world.rules.firesTotal}`];
      if (b.win && b.time != null) parts.push(`лучшее время: ${b.time.toFixed(1)} с`);
      refs.endBest.textContent = parts.join(' · ');
    }
    refs.end.classList.remove('hidden');
  }

  function hideEnd() {
    refs.end?.classList.add('hidden');
    refs.toast?.classList.remove('show');
    arrow.classList.add('hidden');
  }

  function setStickVisible(v) {
    refs.stick?.classList.toggle('hidden', !v);
  }

  return { render, showEnd, hideEnd, toast, setStickVisible, refs };
}
