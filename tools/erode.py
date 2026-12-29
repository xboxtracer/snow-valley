#!/usr/bin/env python3
"""erode.py — вырезаем горы водой.

Отдельная программа, считается один раз. Игра только читает готовый файл.

    шум -> миллионы капель (гидравлическая эрозия: на крутом склоне капля
    забирает грунт, на пологом оставляет) -> осыпание круче 40 градусов
    -> пологий проход 40..60 м по дну долины -> снег на пологих склонах.

Результат: data/terrain_{height,snow}.bin + data/terrain.json
и две картинки сверху: data/preview_before.png, data/preview_after.png.

Запуск:
    python tools/erode.py                                  # полный расчёт 10x10 км
    python tools/erode.py --size 512 --droplets 200000     # быстрая проба
    python tools/erode.py --help
"""

import argparse
import json
import math
import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "_deps"))

import numpy as np  # noqa: E402

# ---------------------------------------------------------------------------
# утилиты рельефа
# ---------------------------------------------------------------------------


def smooth(t):
    # квинтическое сглаживание — убирает «квадратность» решётки шума
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0)


def value_noise(n, res, rng, octave=0):
    """Градиентный (перлиновский) шум 0..1 на сетке n x n с решёткой res x res.
    Даёт бугры и лощины, а не квадратные площадки, как у value-шума."""
    res = max(1, int(round(res)))
    ang = rng.random((res + 2, res + 2)).astype(np.float32) * (2.0 * np.pi)
    gx = np.cos(ang)
    gy = np.sin(ang)

    t = np.arange(n, dtype=np.float32) * (res / n)
    ix = np.floor(t).astype(np.int32)
    fx = t - ix
    u = smooth(fx)

    IX, IY = np.meshgrid(ix, ix)
    FX, FY = np.meshgrid(fx, fx)
    UX, UY = np.meshgrid(u, u)

    d00 = gx[IY, IX] * FX + gy[IY, IX] * FY
    d10 = gx[IY, IX + 1] * (FX - 1.0) + gy[IY, IX + 1] * FY
    d01 = gx[IY + 1, IX] * FX + gy[IY + 1, IX] * (FY - 1.0)
    d11 = gx[IY + 1, IX + 1] * (FX - 1.0) + gy[IY + 1, IX + 1] * (FY - 1.0)

    top = d00 + (d10 - d00) * UX
    bot = d01 + (d11 - d01) * UX
    v = top + (bot - top) * UY
    return v * 0.5 + 0.5  # примерно в 0..1


def fbm(n, rng, octaves, res0, ridged=False, gain=0.5, lac=2.0):
    total = np.zeros((n, n), dtype=np.float32)
    amp = 1.0
    norm = 0.0
    res = res0
    for o in range(octaves):
        v = value_noise(n, res, rng, o)
        if ridged:
            v = 1.0 - np.abs(v * 2.0 - 1.0)
            v = v * v
        total += v * amp
        norm += amp
        amp *= gain
        res *= lac
    return total / norm


def build_initial(n, rng, relief):
    """Что было до воды: обычный шум, но уже с намёком на долину и общий уклон."""
    rolling = fbm(n, rng, octaves=7, res0=3, gain=0.55, lac=2.0)
    crest = fbm(n, rng, octaves=7, res0=5, ridged=True, gain=0.55, lac=2.05)
    h = 0.42 * rolling + 0.58 * crest

    x = np.linspace(-1.0, 1.0, n, dtype=np.float32)[None, :]
    z = np.linspace(0.0, 1.0, n, dtype=np.float32)[:, None]

    # По центру — мягкое корыто, туда и потечёт вода и проложит русло…
    h = h - 0.52 * np.exp(-((x / 0.30) ** 2))
    # …а к бортам массив поднимается.
    h = h + 0.44 * np.abs(x) ** 1.2
    # Общий уклон вдоль Z: вода пойдёт вниз по +Z.
    h = h + 0.26 * (1.0 - z)

    lo, hi = float(h.min()), float(h.max())
    h = (h - lo) / (hi - lo)
    return (h ** 1.5) * relief


# ---------------------------------------------------------------------------
# гидравлическая эрозия: капли
# ---------------------------------------------------------------------------


# Параметры — как в статье о капельной эрозии. Важно: высоты здесь 0..1,
# поэтому «грунт» и «ёмкость» тоже в долях рельефа, а не в метрах.
DROPLET = dict(
    inertia=0.05,       # капля держит направление и не мечется
    capacity=4.0,       # сколько грунта держит поток
    min_capacity=0.01,  # минимум, чтобы капля не «залипала» на ровном
    erode=0.3,          # как жадно срывает грунт
    deposit=0.3,        # как охотно оставляет
    evaporate=0.01,
    gravity=4.0,
    lifetime=30,
    min_water=0.01,
    batch=20_000,
    # потолок изменения высоты за один шаг капли: без него крупные партии
    # капель раскачивают рельеф и высоты уходят в бесконечность
    max_step=0.003,
)


def droplet_batch(h, b, rng, p):
    """Одна партия капель. h — высоты в диапазоне 0..1 (меняется на месте)."""
    n = h.shape[0]
    posx = rng.random(b).astype(np.float32) * (n - 2)
    posy = rng.random(b).astype(np.float32) * (n - 2)
    dx = np.zeros(b, dtype=np.float32)
    dy = np.zeros(b, dtype=np.float32)
    speed = np.ones(b, dtype=np.float32)
    water = np.ones(b, dtype=np.float32)
    sed = np.zeros(b, dtype=np.float32)
    alive = np.ones(b, dtype=np.float32)

    inertia = p["inertia"]
    for _ in range(p["lifetime"]):
        xi = posx.astype(np.int32)
        yi = posy.astype(np.int32)
        np.clip(xi, 0, n - 2, out=xi)
        np.clip(yi, 0, n - 2, out=yi)
        fx = (posx - xi).astype(np.float32)
        fy = (posy - yi).astype(np.float32)

        h00 = h[yi, xi]
        h10 = h[yi, xi + 1]
        h01 = h[yi + 1, xi]
        h11 = h[yi + 1, xi + 1]
        old = h00 + (h10 - h00) * fx + (h01 - h00) * fy + (h00 - h10 - h01 + h11) * fx * fy

        # уклон в клетке
        gx = (h10 - h00) * (1.0 - fy) + (h11 - h01) * fy
        gy = (h01 - h00) * (1.0 - fx) + (h11 - h10) * fx

        dx = dx * inertia - gx * (1.0 - inertia)
        dy = dy * inertia - gy * (1.0 - inertia)
        ln = np.sqrt(dx * dx + dy * dy)
        flat = ln < 1e-7
        ang = rng.random(b).astype(np.float32) * (2.0 * np.pi)
        inv = np.where(flat, 0.0, 1.0 / np.where(flat, 1.0, ln))
        dx = np.where(flat, np.cos(ang), dx * inv).astype(np.float32)
        dy = np.where(flat, np.sin(ang), dy * inv).astype(np.float32)

        nx = posx + dx
        ny = posy + dy
        # капля за краем карты или уже высохла — дальше не живёт
        gone = (nx < 0.0) | (ny < 0.0) | (nx > n - 2.0) | (ny > n - 2.0) | (alive == 0.0)

        nxi = np.clip(nx.astype(np.int32), 0, n - 2)
        nyi = np.clip(ny.astype(np.int32), 0, n - 2)
        nfx = np.clip((nx - nxi).astype(np.float32), 0.0, 1.0)
        nfy = np.clip((ny - nyi).astype(np.float32), 0.0, 1.0)

        a0 = h[nyi, nxi]
        a1 = h[nyi, nxi + 1]
        a2 = h[nyi + 1, nxi]
        a3 = h[nyi + 1, nxi + 1]
        new = a0 + (a1 - a0) * nfx + (a2 - a0) * nfy + (a0 - a1 - a2 + a3) * nfx * nfy

        dh = np.where(gone, 0.0, new - old)

        # на крутом склоне поток несёт больше грунта, на пологом — меньше
        cap = np.maximum(-dh * speed * water * p["capacity"], p["min_capacity"])
        # на пологом оставляет (или заполняет ямку), на крутом забирает
        deposit = np.where(
            dh > 0.0,
            np.minimum(dh, sed),
            np.maximum(0.0, (sed - cap) * p["deposit"]),
        )
        can_erode = (sed <= cap) & (dh < 0.0)
        erode = np.where(can_erode, np.minimum((cap - sed) * p["erode"], -dh), 0.0)

        delta = (deposit - erode) * (1.0 - gone)
        # не даём одной капле сдвинуть клетку слишком сильно за шаг
        limit = p.get("max_step", 0.003)
        delta = np.clip(delta, -limit, limit)
        sed = sed + erode - deposit

        # раскладываем снятое/отложенное по четырём клеткам под каплей
        w00 = (1.0 - fx) * (1.0 - fy)
        w10 = fx * (1.0 - fy)
        w01 = (1.0 - fx) * fy
        w11 = fx * fy
        base = yi * n + xi
        idx = np.concatenate((base, base + 1, base + n, base + n + 1))
        val = np.concatenate((w00 * delta, w10 * delta, w01 * delta, w11 * delta))
        h += np.bincount(idx, weights=val.astype(np.float64), minlength=n * n).reshape(n, n).astype(np.float32)

        speed = np.sqrt(np.maximum(0.0, speed * speed - dh * p["gravity"]))
        water = water * (1.0 - p["evaporate"])
        alive = np.where(gone | (water < p["min_water"]), 0.0, 1.0).astype(np.float32)
        # высохшие/ушедшие капли отводим в угол и больше не двигаем
        posx = np.where(gone, 1.0, nx)
        posy = np.where(gone, 1.0, ny)
    return h


def hydraulic_erosion(h, rng, droplets, p, log):
    batch = p["batch"]
    done = 0
    t0 = time.time()
    while done < droplets:
        b = min(batch, droplets - done)
        h = droplet_batch(h, b, rng, p)
        done += b
        el = time.time() - t0
        log(f"  капли {done/1e6:5.2f} млн  ({done/droplets*100:3.0f}%)  {el:5.1f} с  ~{el/done*1e6:4.1f} с/млн")
    return h


# ---------------------------------------------------------------------------
# осыпание: склон круче talus — камень сползает
# ---------------------------------------------------------------------------


def shift(a, k, axis):
    out = np.empty_like(a)
    if k > 0:
        if axis == 0:
            out[1:] = a[:-1]
            out[0] = a[0]
        else:
            out[:, 1:] = a[:, :-1]
            out[:, 0] = a[:, 0]
    else:
        if axis == 0:
            out[:-1] = a[1:]
            out[-1] = a[-1]
        else:
            out[:, :-1] = a[:, 1:]
            out[:, -1] = a[:, -1]
    return out


def thermal_erosion(h, cell, talus_deg, iters, rate=0.45, log=print):
    talus = cell * math.tan(math.radians(talus_deg))
    for _ in range(iters):
        for axis in (0, 1):
            for s in (1, -1):
                d = h - shift(h, s, axis)
                ex = np.maximum(d - talus, 0.0) * rate * 0.5
                h -= ex
                h += shift(ex, -s, axis)
    log(f"  осыпание: {iters} проходов, порог {talus:.2f} м на клетку ({talus_deg:g}°)")
    return h


# ---------------------------------------------------------------------------
# проход по дну долины
# ---------------------------------------------------------------------------


def moving_average(a, w):
    if w <= 1:
        return a
    pad = w // 2
    ap = np.pad(a, pad, mode="edge")
    k = np.ones(w, dtype=np.float64) / w
    out = np.convolve(ap.astype(np.float64), k, mode="valid")
    return out[: len(a)].astype(np.float32)


def trace_valley(h, center, band_cells, step_cells, penalty=6.0):
    """Линия по дну долины: самая низкая и при этом ровная.

    Идти просто по минимуму в каждой строке нельзя — канал виляет, и линия
    прыгает между соседними логами (в замерах до 79 клеток за шаг). Поэтому
    ищем путь динамическим программированием: на каждой строке выбираем столбец
    в полосе вокруг центра, минимизируя «высоту плюс штраф за поворот».
    Так линия ложится на дно и идёт по нему плавно (средний излом ~0.2 клетки).

    Переход считается вектором: для каждого сдвига d в пределах step_cells
    берём prev[col+d] + штраф и оставляем лучшее — так цикл по столбцам
    заменяется десятком операций над массивами."""
    n = h.shape[0]
    idx = np.arange(n)
    lo = max(0, int(center - band_cells))
    hi = min(n, int(center + band_cells))
    sub = h[:, lo:hi].astype(np.float32)
    w = sub.shape[1]
    cols = np.arange(w)
    shifts = [(d, np.clip(cols + d, 0, w - 1)) for d in range(-step_cells, step_cells + 1)]

    cost = np.empty((n, w), dtype=np.float32)
    back = np.empty((n, w), dtype=np.int32)
    cost[0] = sub[0]
    back[0] = cols
    for i in range(1, n):
        prev = cost[i - 1]
        row = sub[i]
        best = np.full(w, np.float32(1e30))
        arg = cols.copy()
        for d, src in shifts:
            cand = prev[src] + np.float32(penalty * abs(d))
            better = cand < best
            best = np.where(better, cand, best)
            arg = np.where(better, src, arg).astype(np.int32)
        cost[i] = row + best
        back[i] = arg
    path = np.empty(n, dtype=np.float32)
    path[-1] = float(int(np.argmin(cost[-1])))
    for i in range(n - 1, 0, -1):
        path[i - 1] = back[i, int(path[i])]
    path += lo
    return path, idx


def build_corridor(h, cell, n, width_min, width_max, shoulder, log=print):
    center = n // 2
    band = max(40, int(round(1200.0 / cell)))  # ищем дно в полосе ±1.2 км от центра
    path, idx = trace_valley(h, center, band, step_cells=4)

    floor_raw = h[idx, np.clip(np.round(path).astype(np.int32), 0, n - 1)]
    # Линия уже идёт по дну; остаётся убрать мелкие ступеньки сглаживанием.
    # Никакой линейной «подгонки уклона»: она приподнимала дно над руслом.
    floor = moving_average(floor_raw, max(61, (n // 6) | 1))

    # ширина прохода гуляет 40..60 м — переводим метры в клетки
    z = np.linspace(0.0, 1.0, n, dtype=np.float32)
    w = 0.5 * (width_min + width_max) + 0.5 * (width_max - width_min) * np.sin(z * math.pi * 6.0 + 1.2)
    half_w = (w * 0.5 / cell).astype(np.float32)   # клетки
    shoulder_cells = max(0.5, shoulder / cell)     # клетки

    xs = np.arange(n, dtype=np.float32)[None, :]
    dist = np.abs(xs - path[:, None])
    t = np.clip((dist - half_w[:, None]) / shoulder_cells, 0.0, 1.0)
    t = smooth(t)
    h = floor[:, None] * (1.0 - t) + h * t

    info = {
        "widthMin": float(w.min()),
        "widthMax": float(w.max()),
        "shoulder": float(shoulder),
        "startZ": 0.0,
        "length": float(n * cell),
    }
    log(f"  проход: ширина {w.min():.0f}..{w.max():.0f} м ({half_w.min():.1f}..{half_w.max():.1f} клетки), "
        f"полоса сглаживания {shoulder:.0f} м")
    return h, path, half_w, floor, info


def valley_halfwidth(h, cell, path, floor, rise_m, step=4):
    """Полуширина долины вдоль линии: сколько метров в сторону, пока склон
    не поднимется на rise_m над дном. Мало — стены рядом, настоящая теснина."""
    n = h.shape[0]
    pc = np.clip(np.round(path).astype(np.int32), 0, n - 1)
    reach = max(1, int(round(rise_m / cell)))  # запас, чтобы не сканировать всю строку
    max_k = max(8, reach * 40)
    w = np.empty(n, dtype=np.float32)
    for i in range(n):
        c = int(pc[i])
        base = floor[i]
        d = 0
        for k in range(step, max_k, step):
            if c + k >= n or h[i, c + k] - base > rise_m:
                break
            d = k
        d2 = 0
        for k in range(step, max_k, step):
            if c - k < 0 or h[i, c - k] - base > rise_m:
                break
            d2 = k
        w[i] = max(d, d2) * cell
    return w


def pick_play_start(path, cell, length_m, n, widths=None):
    """Участок для игры — с самыми близкими стенами, если их измерили.
    Иначе самый ровный (по прямой). Ищем только в средней половине карты,
    чтобы вокруг заезда были горы, а не край карты."""
    win = max(2, int(round(length_m / cell)))
    if win >= n:
        return 0

    def window_mean(a, w):
        c = np.concatenate(([0.0], np.cumsum(a, dtype=np.float64)))
        return (c[w:] - c[:-w]) / w

    wiggle = np.abs(np.diff(path, prepend=path[0]))  # излом линии по строкам
    straight = window_mean(wiggle, win)
    if widths is not None and len(widths) == n:
        width = window_mean(widths, win)
        # нормируем обе меры и складываем: важно и «стены рядом», и ровность
        cost = width / (width.mean() + 1e-6) + 0.35 * straight / (straight.mean() + 1e-6)
    else:
        cost = straight
    lo = n // 4
    hi = min(len(cost), n - n // 4 - win)
    if hi <= lo:
        lo, hi = 0, len(cost)
    best = lo + int(np.argmin(cost[lo:hi]))
    return best


# ---------------------------------------------------------------------------
# снег
# ---------------------------------------------------------------------------


def snow_map(h, cell, grain):
    dz, dx = np.gradient(h, cell)
    slope = np.sqrt(dx * dx + dz * dz)
    ang = np.degrees(np.arctan(slope))
    # полого — снег, круче 38° — голая скала
    snow = np.clip((38.0 - ang) / (38.0 - 24.0), 0.0, 1.0)
    snow = smooth(snow)
    hi = float(h.min())
    span = max(1.0, float(h.max()) - hi)
    snow *= 0.62 + 0.38 * np.clip((h - hi) / (span * 0.45), 0.0, 1.0)
    snow *= 0.86 + 0.28 * grain
    return np.clip(snow, 0.0, 1.0)


# ---------------------------------------------------------------------------
# картинки
# ---------------------------------------------------------------------------


def hillshade(h, cell, az=315.0, alt=42.0):
    dz, dx = np.gradient(h, cell)
    slope = np.arctan(np.hypot(dx, dz))
    aspect = np.arctan2(dz, -dx)
    a = math.radians(az)
    e = math.radians(alt)
    sh = math.sin(e) * np.cos(slope) + math.cos(e) * np.sin(slope) * np.cos(a - aspect)
    return np.clip(sh, 0.0, 1.0)


def render(h, snow, cell, path_px=None, size=1000):
    sh = hillshade(h, cell)
    n = h.shape[0]
    stride = max(1, n // size)
    sh = sh[::stride, ::stride]
    sn = snow[::stride, ::stride] if snow is not None else None

    rock = np.array([104.0, 100.0, 98.0])
    scree = np.array([150.0, 141.0, 128.0])
    snowc = np.array([244.0, 249.0, 255.0])

    m = h.shape[0]
    lo, hi = float(h.min()), float(h.max())
    rel = np.clip((h - lo) / max(1.0, hi - lo), 0.0, 1.0)
    rel = rel[::stride, ::stride]

    base = scree[None, None, :] * (1.0 - rel)[..., None] + rock[None, None, :] * rel[..., None]
    if sn is not None:
        base = base * (1.0 - sn)[..., None] + snowc[None, None, :] * sn[..., None]
    light = 0.42 + 0.72 * sh
    img = np.clip(base * light[..., None], 0, 255)

    # на «после» подсветим проход, чтобы его было видно на картинке
    if path_px is not None:
        p = (path_px / stride).astype(np.int32)
        for k in range(1):
            yy = np.clip(p, 1, img.shape[0] - 2)
            xx = np.arange(img.shape[0])
            img[yy, xx] = np.array([80.0, 190.0, 255.0])
    return img.astype(np.uint8)


def save_png(arr, path):
    from PIL import Image

    Image.fromarray(arr, mode="RGB").save(path)


def save_report(out_dir, meta, stats_before, stats_after):
    rows = "".join(
        f"<tr><td>{k}</td><td>{v}</td></tr>"
        for k, v in [
            ("Размер карты", f"{meta['size']} x {meta['size']} клеток"),
            ("Шаг сетки", f"{meta['cell']:.2f} м"),
            ("Площадь", f"{meta['size']*meta['cell']/1000:.1f} x {meta['size']*meta['cell']/1000:.1f} км"),
            ("Капель", f"{meta['droplets']:,}"),
            ("Высоты до", f"{stats_before['min']:.0f} .. {stats_before['max']:.0f} м (средняя {stats_before['mean']:.0f})"),
            ("Высоты после", f"{stats_after['min']:.0f} .. {stats_after['max']:.0f} м (средняя {stats_after['mean']:.0f})"),
            ("Снято водой", f"{stats_before['mean'] - stats_after['mean']:.1f} м в среднем по карте"),
            ("Проход по дну", f"{meta['corridor']['widthMin']:.0f}..{meta['corridor']['widthMax']:.0f} м"),
            ("Осыпание", f"{meta['talus']:.0f}° — круче камень сползает"),
        ]
    ).replace(",", " ")
    html = f"""<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><title>Эрозия — до и после</title>
<style>
 body {{ margin:0; padding:24px clamp(12px,3vw,40px) 60px; background:#0e1622; color:#eaf2fb;
        font:14px/1.5 "Segoe UI", system-ui, sans-serif; }}
 h1 {{ font-size:22px; margin:0 0 4px; }}
 p.lead {{ color:#9fb2c8; max-width:80ch; }}
 .pair {{ display:grid; gap:18px; grid-template-columns:repeat(auto-fit,minmax(320px,1fr)); margin:20px 0 26px; }}
 figure {{ margin:0; background:#131e2d; border:1px solid rgba(190,214,240,.18); border-radius:14px; padding:12px; }}
 figure img {{ width:100%; display:block; border-radius:8px; }}
 figcaption {{ margin-top:10px; font-weight:600; }}
 figcaption span {{ color:#9fb2c8; font-weight:400; }}
 table {{ border-collapse:collapse; font-size:13px; }}
 td {{ padding:5px 16px 5px 0; border-bottom:1px solid rgba(190,214,240,.1); }}
 td:first-child {{ color:#9fb2c8; }}
</style></head><body>
<h1>Гидравлическая эрозия: {meta['size']}×{meta['size']} клеток по {meta['cell']:.0f} м</h1>
<p class="lead">Сверху вниз одно и то же место. Слева — что было: обычный шум. Справа — после
{meta['droplets']:,} капель, осыпания круче {meta['talus']:.0f}° и прохода по дну долины.</p>
<div class="pair">
  <figure><img src="preview_before.png" alt="до воды"><figcaption>До воды <span>— исходный шум</span></figcaption></figure>
  <figure><img src="preview_after.png" alt="после воды"><figcaption>После воды <span>— русла, гребни, осыпи, проход (голубая нить)</span></figcaption></figure>
</div>
<table>{rows}</table>
</body></html>"""
    with open(os.path.join(out_dir, "erosion-report.html"), "w", encoding="utf-8") as f:
        f.write(html)


# ---------------------------------------------------------------------------


def main():
    ap = argparse.ArgumentParser(description="Гидравлическая эрозия карты высот 10x10 км")
    ap.add_argument("--size", type=int, default=1000, help="сторона карты в клетках (1000 -> 10 км при шаге 10 м)")
    ap.add_argument("--km", type=float, default=10.0, help="размер карты в километрах")
    ap.add_argument("--droplets", type=int, default=5_000_000, help="сколько капель уронить")
    ap.add_argument("--seed", type=int, default=20261229)
    ap.add_argument("--relief", type=float, default=2800.0, help="перепад высот до воды, м")
    ap.add_argument("--talus", type=float, default=40.0, help="угол осыпания, градусы")
    ap.add_argument("--talus-iters", type=int, default=28)
    ap.add_argument("--corridor-min", type=float, default=40.0)
    ap.add_argument("--corridor-max", type=float, default=60.0)
    ap.add_argument("--play-length", type=float, default=900.0, help="сколько метров долины отдать игре")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data"))
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args()

    log = (lambda *a: None) if args.quiet else (lambda *a: print(*a, flush=True))
    out = os.path.abspath(args.out)
    os.makedirs(out, exist_ok=True)

    n = args.size
    cell = args.km * 1000.0 / n
    rng = np.random.default_rng(args.seed)

    t0 = time.time()
    log(f"Карта {n}x{n} клеток по {cell:.2f} м = {args.km:.0f}x{args.km:.0f} км")

    log("[1/6] шум до воды")
    h0 = build_initial(n, rng, args.relief)
    stats0 = dict(min=float(h0.min()), max=float(h0.max()), mean=float(h0.mean()))
    log(f"  высоты {stats0['min']:.0f} .. {stats0['max']:.0f} м, средняя {stats0['mean']:.0f}")

    log(f"[2/6] вода: {args.droplets/1e6:.1f} млн капель")
    # Капельный алгоритм рассчитан на высоты 0..1 — нормируем и потом вернём метры.
    relief = max(1e-6, stats0["max"] - stats0["min"])
    hn = ((h0 - stats0["min"]) / relief).astype(np.float32)
    hn = hydraulic_erosion(hn, rng, args.droplets, DROPLET, log)
    h = (hn * relief + stats0["min"]).astype(np.float32)
    h -= float(h.min())

    log("[3/6] осыпание крутых склонов")
    h = thermal_erosion(h, cell, args.talus, args.talus_iters, log=log)

    log("[4/6] проход по дну долины")
    h, path, half_w, floor, corridor = build_corridor(
        h, cell, n, args.corridor_min, args.corridor_max, shoulder=34.0, log=log
    )

    log("[5/6] снег по пологим склонам")
    grain = fbm(n, np.random.default_rng(args.seed + 5), 2, 12)
    snow = snow_map(h, cell, grain)
    log(f"  под снегом {snow.mean()*100:.0f}% площади")

    log("[6/6] сохраняем")
    # Высоты: uint16 по всей карте, вне игры тоже — пусть будет.
    lo, hi = float(h.min()), float(h.max())
    q = np.clip((h - lo) / max(1e-6, hi - lo), 0.0, 1.0)
    (q * 65535.0).astype(np.uint16).tofile(os.path.join(out, "terrain_height.bin"))
    (np.clip(snow, 0, 1) * 255.0).astype(np.uint8).tofile(os.path.join(out, "terrain_snow.bin"))

    play_start = pick_play_start(path, cell, args.play_length, n,
                                 widths=valley_halfwidth(h, cell, path, floor, 80.0))
    step = max(1, n // 200)
    # corridorPath — в метрах: [z, x центра, половина ширины]
    poly = [
        [i * cell, float(path[i]) * cell, float(half_w[i]) * cell]
        for i in range(0, n, step)
    ]
    stats1 = dict(min=float(h.min()), max=float(h.max()), mean=float(h.mean()))
    meta = {
        "size": n,
        "cell": cell,
        "km": args.km,
        "seed": args.seed,
        "droplets": args.droplets,
        "talus": args.talus,
        "heightMin": lo,
        "heightMax": hi,
        "meanBefore": stats0["mean"],
        "meanAfter": stats1["mean"],
        "corridor": corridor,
        "corridorStep": cell * step,
        "corridorPath": poly,
        "play": {"startZ": play_start * cell, "length": args.play_length},
        "snowSuffix": "terrain_snow.bin",
        "heightSuffix": "terrain_height.bin",
    }
    with open(os.path.join(out, "terrain.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=1)

    size_px = 1000
    save_png(render(h0, None, cell, None, size_px), os.path.join(out, "preview_before.png"))
    save_png(render(h, snow, cell, path, size_px), os.path.join(out, "preview_after.png"))
    save_report(out, meta, stats0, stats1)

    log(f"Готово за {time.time()-t0:.0f} с")
    log(f"  высоты после воды: {stats1['min']:.0f} .. {stats1['max']:.0f} м, средняя {stats1['mean']:.0f}")
    log(f"  снято водой: {stats0['mean'] - stats1['mean']:.1f} м в среднем")
    log(f"  участок для игры: с {play_start*cell/1000:.2f} км, длиной {args.play_length:.0f} м")
    log(f"  файлы: {out}")


if __name__ == "__main__":
    main()
