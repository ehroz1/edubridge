/*
 * Новогоднее оформление карусели: три темы поверх обычных макетов.
 *
 * Тема хранится в look.season каждого слайда и меняет только фон и декор —
 * поля, кегли и сетка остаются из брендбука. Цвета — только палитра C, дуги
 * не поворачиваются и не заливаются градиентом (раздел 05). Все рисунки
 * детерминированы (случайность от номера слайда), чтобы превью и экспорт
 * совпадали, а сугроб и провод гирлянды продолжались на соседнем слайде.
 *
 * SEASONS: page / quote — фон (ключ SURFACES) внутренних слайдов и цитаты,
 * question — цвет вопроса, top — насколько опустить верхнюю строку,
 * foot — сколько места сверх обычного занять над нижней строкой, footSurface —
 * тема, на которой стоят логотип и прогресс.
 */
const SEASONS = {
  snow: {
    name: 'Снегопад', page: 'blue', quote: 'sky', question: C.white, shade: C.blue,
    top: 0, foot: 104, footSurface: 'white',
  },
  lights: {
    name: 'Гирлянда', page: 'ink', quote: 'ink', question: C.lime, shade: C.ink,
    top: 124, foot: 0, footSurface: null,
  },
  tree: {
    name: 'Ёлка', page: 'skyTint', quote: 'sky', question: C.blue, shade: C.ink,
    top: 0, foot: 0, footSurface: null,
  },
};
const SEASON_CHOICES = [['', 'Обычное'], ...Object.entries(SEASONS).map(([id, s]) => [id, s.name])];

/* Генератор случайных чисел с зерном (mulberry32). */
function seeded(seed) {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* Случайные точки не ближе gap друг к другу: [x, y, случайное 0…1, угол]. */
function spread(rnd, x1, x2, y1, y2, tries, gap) {
  const out = [];
  if (y2 <= y1) return out;
  for (let i = 0; i < tries; i++) {
    const p = [x1 + rnd() * (x2 - x1), y1 + rnd() * (y2 - y1), rnd(), rnd()];
    if (out.every(q => Math.hypot(q[0] - p[0], q[1] - p[1]) >= gap)) out.push(p);
  }
  return out;
}

function smooth(t) { const v = Math.max(0, Math.min(1, t)); return v * v * (3 - 2 * v); }

/* Мягкое световое пятно: плотное ядро и плавный край. */
function softDot(ctx, x, y, r, color, alpha, core = 0) {
  const g = ctx.createRadialGradient(x, y, r * core, x, y, r);
  g.addColorStop(0, rgba(color, alpha));
  g.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

/* ------------------------------------------------------------- снегопад */

/* Снежинка-кристалл: шесть лучей с двумя парами веточек. */
function drawCrystal(ctx, cx, cy, r, color, angle = 0) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2, r * 0.1);
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3;
    const p = (d, off = 0, len = 0) => [Math.cos(a) * d + Math.cos(a + off) * len, Math.sin(a) * d + Math.sin(a + off) * len];
    ctx.moveTo(0, 0);
    ctx.lineTo(...p(r));
    for (const [d, len] of [[0.42, 0.26], [0.68, 0.22]]) {
      for (const side of [-1, 1]) {
        ctx.moveTo(...p(r * d));
        ctx.lineTo(...p(r * d, side * Math.PI / 3, r * len));
      }
    }
  }
  ctx.stroke();
  ctx.restore();
}

/*
 * Падающий снег в трёх планах: дальняя крошка, хлопья и крупные размытые
 * у самых краёв кадра. avoid — прямоугольники [x, y, w, h], куда хлопья не
 * попадают (текст); calm — эллипс [cx, cy, rx, ry] с лицом героя.
 */
function drawSnowfall(ctx, W, bottom, seed, o = {}) {
  const rnd = seeded(seed + 11);
  const avoid = o.avoid || [];
  const hits = (x, y, r) => avoid.some(([ax, ay, aw, ah]) => x + r > ax && x - r < ax + aw && y + r > ay && y - r < ay + ah);
  const inFace = (x, y) => {
    if (!o.calm) return false;
    const [cx, cy, rx, ry] = o.calm;
    return ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1;
  };
  const k = o.density || 1;
  for (let i = 0; i < 150 * k; i++) {
    const x = rnd() * W, y = rnd() * bottom, r = 1.8 + rnd() * 2.6, a = 0.35 + rnd() * 0.45;
    if (!hits(x, y, r + 6) && !(inFace(x, y) && i % 3)) fillCircle(ctx, x, y, r, rgba(C.white, a));
  }
  for (let i = 0; i < 46 * k; i++) {
    const x = rnd() * W, y = rnd() * bottom, r = 6 + rnd() * 7, a = 0.75 + rnd() * 0.25;
    if (!hits(x, y, r + 14) && !inFace(x, y)) softDot(ctx, x, y, r, C.white, a, 0.55);
  }
  for (let i = 0; i < 6; i++) {
    const side = i % 2;
    const x = side * W + (side ? -1 : 1) * (rnd() * 70 - 20), y = (i + 0.3 + rnd() * 0.4) * bottom / 6, r = 26 + rnd() * 30;
    if (!hits(x, y, r)) softDot(ctx, x, y, r, C.white, 0.5, 0.25);
  }
  // несколько резных снежинок в фокусе
  for (const [x, y, r, a] of spread(rnd, 0, W, 60, bottom - 260, 60, 260)) {
    const size = 16 + r * 16;
    if (!hits(x, y, size + 14) && !inFace(x, y)) drawCrystal(ctx, x, y, size, C.white, a);
  }
}

/*
 * Сугроб. Линия считается от сквозной координаты карусели, поэтому на
 * границе слайдов совпадает, и с каждым слайдом снега чуть больше.
 * bump — насколько поднять середину (под аватар и подпись на цитате).
 */
function drawDrift(ctx, env, back, front, bump = 0, rise = 0) {
  const { W, H } = env;
  const line = (x, base, amp, phase) => {
    const gx = env.index * W + x;
    const lift = bump * smooth(x / 240) * smooth((W - x) / 420);
    return H - base - rise - lift - Math.min(26, gx / W * 4) - amp * (Math.sin(gx / 210 + phase) * 0.7 + Math.sin(gx / 97 + phase * 2) * 0.3);
  };
  for (const [base, amp, phase, color] of [[206, 30, 2.1, back], [180, 20, 0.4, front]]) {
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 12) ctx.lineTo(x, line(x, base, amp, phase));
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }
}

/* Дальний лес за сугробом: силуэты елей группами у краёв, середина пустая. */
function drawForest(ctx, env, color, rise = 0) {
  const { W, H } = env;
  const rnd = seeded(env.index + 5);
  const left = 3 + Math.floor(rnd() * 2), right = 3 + Math.floor(rnd() * 2);
  const xs = [];
  for (let i = 0; i < left; i++) xs.push([70 + i * 78 + rnd() * 24, 1 - i * 0.17]);
  for (let i = 0; i < right; i++) xs.push([W - 60 - i * 82 - rnd() * 24, 0.94 - i * 0.18]);
  ctx.fillStyle = color;
  for (const [x, k] of xs) {
    const h = (150 + rnd() * 50) * k, base = H - 165 - rise, top = base - 40 - h;
    ctx.beginPath();
    for (let t = 0; t < 4; t++) {
      const y1 = top + h * t * 0.2, y2 = top + h * (0.4 + t * 0.2), hw = h * (0.13 + t * 0.065);
      ctx.moveTo(x, y1);
      ctx.lineTo(x + hw, y2);
      ctx.quadraticCurveTo(x, y2 - h * 0.05, x - hw, y2);
      ctx.closePath();
    }
    ctx.rect(x - h * 0.025, base - 60, h * 0.05, 60);
    ctx.fill();
  }
}

/* ------------------------------------------------------------- гирлянда */

/* Лампочка: цоколь у точки (x, y), колба вниз. glow — сила свечения. */
function drawBulb(ctx, x, y, s, color, angle, glow) {
  if (glow) {
    const gx = x - Math.sin(angle) * s * 0.75, gy = y + Math.cos(angle) * s * 0.75;
    softDot(ctx, gx, gy, s * 3.4, color, 0.34 * glow);
    softDot(ctx, gx, gy, s * 1.5, color, 0.5 * glow);
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  fillRR(ctx, -s * 0.2, -s * 0.12, s * 0.4, s * 0.36, s * 0.08, C.graphite);
  ctx.beginPath();
  ctx.moveTo(-s * 0.2, s * 0.22);
  ctx.bezierCurveTo(-s * 0.62, s * 0.62, -s * 0.42, s * 1.3, 0, s * 1.42);
  ctx.bezierCurveTo(s * 0.42, s * 1.3, s * 0.62, s * 0.62, s * 0.2, s * 0.22);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  // нить накала — светлое ядро
  softDot(ctx, 0, s * 0.78, s * 0.36, C.white, 0.85, 0.1);
  ctx.restore();
}

const BULB_COLORS = [C.lime, C.white, C.coral, C.sky];

/* Провод: провисы шириной span; на краях слайда — нижняя точка, стык с соседним слайдом бесшовный. */
function drawWire(ctx, W, span, y0, sag, step, size, shift, wire, glow) {
  const at = x => {
    const u = (((x - span / 2) % span) + span) % span / span;      // 0 и 1 — точки подвеса
    return { y: y0 + sag * 4 * u * (1 - u), slope: sag * 4 * (1 - 2 * u) / span };
  };
  ctx.beginPath();
  for (let x = 0; x <= W; x += 6) { const p = at(x); if (x) ctx.lineTo(x, p.y); else ctx.moveTo(x, p.y); }
  ctx.strokeStyle = wire;
  ctx.lineWidth = 4;
  ctx.lineJoin = 'round';
  ctx.stroke();
  const n = Math.round(W / step);
  for (let i = 0; i < n; i++) {
    const x = (i + 0.5) * W / n, p = at(x);
    if (p.y < 4) continue;
    drawBulb(ctx, x, p.y, size, BULB_COLORS[(i + shift) % 4], Math.atan(p.slope) * 0.35, glow);
  }
}

function drawGarland(ctx, W, glow = 1) {
  drawWire(ctx, W, W, -34, 96, 135, 22, 2, C.graphite, glow * 0.7);
  drawWire(ctx, W, W / 2, -26, 132, 90, 30, 0, C.slate, glow);
}

/* Огни не в фокусе — круги боке; зона [y1, y2], текст обходят. */
function drawBokeh(ctx, W, y1, y2, seed, avoid = []) {
  const rnd = seeded(seed + 71);
  spread(rnd, 0, W, y1, y2, 90, 118).forEach(([x, y, k], i) => {
    const r = 16 + k * 40;
    // к низу кадра огни ярче, у текста почти гаснут
    const a = 0.07 + 0.2 * smooth((y - y1) / (y2 - y1));
    if (avoid.some(([ax, ay, aw, ah]) => x + r > ax && x - r < ax + aw && y + r > ay && y - r < ay + ah)) return;
    softDot(ctx, x, y, r, BULB_COLORS[[0, 3, 2, 3][i % 4]], a, 0.7);
  });
}

/* ----------------------------------------------------------------- ёлка */

/* Еловая лапа, вырезанная из бумаги: ветка длиной len от (x, y) под углом angle. */
function drawSprig(ctx, x, y, len, angle, color, width = 0.26) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  const bend = t => len * 0.1 * Math.sin(t * Math.PI * 0.9);
  ctx.lineWidth = Math.max(3, len * 0.022);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  for (let t = 0; t <= 1; t += 0.05) ctx.lineTo(len * t, bend(t));
  ctx.stroke();
  const n = Math.round(len / 17);
  ctx.lineWidth = Math.max(3, len * 0.024);
  ctx.beginPath();
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const nl = len * width * Math.min(1, 0.55 + t * 1.6) * (1 - t * t * 0.72);
    for (const side of [-1, 1]) {
      const a = side * (0.95 - t * 0.5);
      ctx.moveTo(len * t * 0.98, bend(t));
      ctx.lineTo(len * t * 0.98 + Math.cos(a) * nl, bend(t) + Math.sin(a) * nl);
    }
  }
  ctx.stroke();
  ctx.restore();
}

/* Шар на нитке: центр (x, y), нитка вверх на thread. belt — цвет пояска. */
function drawBauble(ctx, x, y, r, color, thread = 0, belt = null) {
  if (thread) fillRect(ctx, x - 1.5, y - r - thread, 3, thread, C.ink);
  fillRR(ctx, x - r * 0.2, y - r * 1.18, r * 0.4, r * 0.3, r * 0.07, C.ink);
  fillCircle(ctx, x, y, r, color);
  if (belt) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.clip();
    fillRect(ctx, x - r, y - r * 0.2, r * 2, r * 0.4, belt);
    for (let i = -2; i <= 2; i++) fillCircle(ctx, x + i * r * 0.4, y, r * 0.09, color);
    ctx.restore();
  }
}

/* Пятиконечная звезда с центром (x, y). */
function drawStar(ctx, x, y, r, color) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.48 : r;
    ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineJoin = 'round';
  ctx.lineWidth = r * 0.22;
  ctx.fill();
  ctx.stroke();
}

/* Ёлка из дуг-пролётов: tiers ярусов, низ ствола в точке (cx, bottom), высота h. */
function drawArcTree(ctx, cx, bottom, h, tiers, star) {
  // ширина ярусов растёт ровно, шаг пропорционален ширине — просветы одинаковые, дуги не слипаются
  const k = i => 0.34 + 0.66 * i / (tiers - 1);
  const STEP = 0.235, ratio = arcHeight(1);
  let sum = 0;
  for (let i = 1; i < tiers; i++) sum += k(i) * STEP;
  const starR = h * 0.075, trunk = h * 0.09;
  const w = Math.min(360, (h - trunk - starR * 1.9) / (sum + ratio));
  let y = bottom - trunk - w * (sum + ratio);
  const top = y;
  const bw = w * 0.075;
  fillRect(ctx, cx - bw / 2, bottom - trunk - w * ratio * 0.72, bw, trunk + w * ratio * 0.72, C.ink);
  const balls = [];
  for (let i = 0; i < tiers; i++) {
    const wi = w * k(i);
    if (i) y += wi * STEP;
    drawArc(ctx, cx - wi / 2, y, wi, C.blue);
    if (i) balls.push([cx + (i % 2 ? -1 : 1) * wi * 0.41, y + wi * ratio, i % 3 === 1 ? C.coral : C.lime]);
  }
  const r = w * 0.04;
  for (const [bx, by, color] of balls) fillCircle(ctx, bx, by + r * 0.75, r, color);
  if (star) drawStar(ctx, cx, top - starR * 0.75, starR, C.coral);
}

/* Редкий бумажный снег для светлых фонов: точки и кристаллы. */
function drawPaperSnow(ctx, W, y1, y2, seed, avoid = [], color = C.white) {
  const rnd = seeded(seed + 31);
  const free = (x, y, r) => !avoid.some(([ax, ay, aw, ah]) => x + r > ax && x - r < ax + aw && y + r > ay && y - r < ay + ah);
  for (let i = 0; i < 64; i++) {
    const x = rnd() * W, y = y1 + rnd() * (y2 - y1), r = 4 + rnd() * 7;
    if (free(x, y, r + 12)) fillCircle(ctx, x, y, r, color);
  }
  for (const [x, y, k, a] of spread(rnd, 40, W - 40, y1 + 40, y2 - 40, 40, 230)) {
    const r = 22 + k * 20;
    if (free(x, y, r + 12)) drawCrystal(ctx, x, y, r, color, a);
  }
}

/* -------------------------------------------------------- сборка слайда */

/*
 * Декор внутреннего слайда. Рисуется после фона и до текста.
 * o: avoid — прямоугольники с текстом, textBottom — где кончается текст,
 * foot — верх нижней строки, quote — слайд-цитата, photo — внизу стоит фото.
 */
function drawSeason(ctx, env, sf, o) {
  const s = env.season;
  if (!s || !env.deco) return;
  const { W, H } = env;
  const avoid = o.avoid || [];
  if (s.id === 'snow') {
    drawSnowfall(ctx, W, H - 190, env.index, { avoid, density: 0.8 });
    // лес — только если под него есть место
    if (!o.photo && o.textBottom < H - 470) drawForest(ctx, env, sf.bg === C.ink ? C.graphite : C.bridgeLight);
    drawDrift(ctx, env, sf.bg === C.sky ? C.skyTint : C.sky, sf.bg === C.white ? C.skyTint : C.white, o.quote ? 66 : 0);
  } else if (s.id === 'lights') {
    drawBokeh(ctx, W, Math.min(o.textBottom + 80, H - 300), H - 60, env.index, avoid.concat([[60, o.foot - 24, 960, 92]]));
    drawGarland(ctx, W, sf.dark ? 1 : 0.35);
  } else if (s.id === 'tree') {
    const light = sf.bg === C.white || sf.bg === C.paper ? C.skyTint : C.white;
    if (o.quote) {
      drawPaperSnow(ctx, W, 0, H - 220, env.index, avoid, light);
      if (env.hasCollab || o.photo || env.flags.length) {
        // верх занят логотипами партнёров, флагами или фото — лапы растут из нижнего угла
        drawSprig(ctx, W + 20, H + 20, 330, -Math.PI * 0.90, C.white);
        drawSprig(ctx, W + 30, H + 10, 300, -Math.PI * 0.76, C.blue);
        drawSprig(ctx, W + 10, H + 30, 250, -Math.PI * 0.60, C.blue);
        drawBauble(ctx, W - 74, H - 62, 40, C.coral, 0, C.ink);
        drawBauble(ctx, W - 146, H - 40, 26, C.lime);
        return;
      }
      drawSprig(ctx, W + 20, -30, 430, Math.PI * 0.86, C.white);
      drawSprig(ctx, W + 30, -20, 380, Math.PI * 0.72, C.blue);
      drawSprig(ctx, W - 90, -40, 250, Math.PI * 0.66, C.blue);
      drawBauble(ctx, W - 250, 236, 42, C.coral, 120, C.ink);
      drawBauble(ctx, W - 118, 312, 32, C.lime, 170);
      return;
    }
    const room = o.foot - 48 - o.textBottom - 60;
    const h = Math.min(460, room);
    const tree = !o.photo && h >= 200;
    const box = tree ? [[1000 - h * 0.86, o.foot - 48 - h, h * 0.86, h]] : [];
    drawPaperSnow(ctx, W, o.textBottom, H - 40, env.index, avoid.concat(box, [[60, o.foot - 24, 960, 92]]), light);
    // ёлка растёт вместе с каруселью: ярус за слайдом, звезда — на последнем
    if (tree) {
      const last = env.index === env.total - 1;
      const grow = env.total > 1 ? env.index / (env.total - 1) : 1;
      const hh = h * (0.62 + 0.38 * grow);
      drawArcTree(ctx, 1000 - Math.min(h * 0.86, 360) / 2, o.foot - 48, hh, Math.round(3 + 3 * grow), last);
    }
  }
}

/* Декор обложки с портретом во весь кадр. avoid — блок заголовка. */
function drawSeasonCover(ctx, env, avoid) {
  if (!env.season || !env.deco) return;
  const { W, H } = env;
  if (env.season.id === 'snow') {
    drawSnowfall(ctx, W, H - 190, env.index, { avoid, calm: [W / 2, 470, 300, 340], density: 1.25 });
    drawDrift(ctx, env, C.sky, C.white);
  } else if (env.season.id === 'lights') {
    drawGarland(ctx, W, 1);
  }
}

/* Обложка-открытка темы «Ёлка»: портрет в арке, внизу лапы с шарами. top/bottom — рамка арки. */
function drawSeasonArch(ctx, env, top, bottom) {
  const { W, H } = env;
  const w = 700, x = (W - w) / 2;
  if (env.deco) drawPaperSnow(ctx, W, 0, H, env.index, [[x - 20, top - 20, w + 40, bottom - top + 40], [60, 60, 300, 110], [940, 60, 80, 70], [60, bottom, 960, H - bottom]], C.white);
  env.photo('photo', x, top, w, bottom - top, { shape: 'arch', placeholder: HATCH_DARK });
  if (!env.deco) return;
  // левый букет крупнее, правый — ответ ему: так композиция не симметрична
  drawSprig(ctx, x - 56, bottom + 6, 330, -Math.PI * 0.47, C.sky);
  drawSprig(ctx, x - 70, bottom + 4, 300, -Math.PI * 0.30, C.blue);
  drawSprig(ctx, x - 90, bottom - 4, 340, -Math.PI * 0.12, C.blue);
  drawSprig(ctx, x + w + 50, bottom - 6, 250, -Math.PI * 0.56, C.sky);
  drawSprig(ctx, x + w + 56, bottom - 8, 290, -Math.PI * 0.80, C.blue);
  drawBauble(ctx, x + 14, bottom - 52, 50, C.coral, 0, C.ink);
  drawBauble(ctx, x + 104, bottom - 26, 30, C.lime);
  drawBauble(ctx, x + w + 34, bottom - 34, 40, C.lime, 0, C.ink);
  drawBauble(ctx, x + w - 34, bottom - 20, 24, C.coral);
}

/* Снежная шапка на верхнем крае карточки: ровный верх, снизу — мягкие наплывы разной длины. */
function drawSnowCap(ctx, x, y, w, seed) {
  const rnd = seeded(seed + 17);
  const n = 7, step = (w + 28) / n, left = x - 14, right = x + w + 14;
  ctx.beginPath();
  ctx.moveTo(left, y + 34);
  ctx.bezierCurveTo(left - 6, y - 10, left + 40, y - 30, left + 120, y - 26);
  ctx.bezierCurveTo(left + w * 0.3, y - 38, left + w * 0.42, y - 18, left + w * 0.55, y - 24);
  ctx.bezierCurveTo(left + w * 0.7, y - 36, left + w * 0.8, y - 30, right - 90, y - 24);
  ctx.bezierCurveTo(right - 30, y - 24, right + 6, y - 6, right, y + 34);
  for (let i = 0; i < n; i++) {
    const x1 = right - step * i, x2 = x1 - step, drop = y + 34 + 14 + rnd() * 44;
    ctx.bezierCurveTo(x1 - step * 0.08, drop, x2 + step * 0.32, drop, x2 + step * 0.2, y + 30);
    ctx.quadraticCurveTo(x2 + step * 0.1, y + 18, x2, y + 34);
  }
  ctx.closePath();
  ctx.fillStyle = C.white;
  ctx.fill();
}

/*
 * Stories с карточкой. Декор стоит и в зонах интерфейса (верх 250, низ 340) —
 * там нет текста. drawSeasonStory — под карточкой, drawSeasonCard — поверх её
 * краёв. o: avoid — текст и карточка, bottom — низ кнопки, wide — внизу стоят
 * логотипы партнёров.
 */
function drawSeasonStory(ctx, env, sf, o) {
  if (!env.season || !env.deco) return;
  const { W, H } = env;
  const { avoid, bottom } = o;
  if (env.season.id === 'snow') {
    const rise = 64;
    drawSnowfall(ctx, W, H - 190 - rise, env.index, { avoid, density: 1.2 });
    if (!o.wide && o.cardBottom < H - 540) drawForest(ctx, env, sf.bg === C.ink ? C.graphite : C.bridgeLight, rise);
    drawDrift(ctx, env, sf.bg === C.sky ? C.skyTint : C.sky, sf.bg === C.white ? C.skyTint : C.white, 0, rise);
  } else if (env.season.id === 'lights') {
    drawBokeh(ctx, W, Math.min(bottom - 60, H - 420), H - 40, env.index, avoid);
    // гирлянда крупнее, чем в посте: верх Stories частично закрыт шапкой профиля
    ctx.save();
    ctx.scale(1.5, 1.5);
    drawGarland(ctx, W / 1.5, sf.dark ? 1 : 0.35);
    ctx.restore();
  } else if (env.season.id === 'tree') {
    const light = sf.bg === C.white || sf.bg === C.paper ? C.skyTint : C.white;
    const foot = H - 190, h = Math.min(360, foot - bottom - 40);
    const tree = !o.wide && h >= 200;
    drawPaperSnow(ctx, W, 0, H, env.index, avoid.concat(tree ? [[1000 - h * 0.86, foot - h, h * 0.86, h]] : []), light);
    if (tree) {
      const grow = env.total > 1 ? env.index / (env.total - 1) : 1;
      drawArcTree(ctx, 1000 - h * 0.4, foot, h * (0.7 + 0.3 * grow), Math.round(3 + 2 * grow), env.index === env.total - 1);
    }
  }
}

function drawSeasonCard(ctx, env, x, y, w) {
  if (!env.season || !env.deco) return;
  if (env.season.id === 'snow') drawSnowCap(ctx, x, y, w, env.index);
  if (env.season.id !== 'tree') return;
  // еловый букет на правом верхнем углу карточки
  const cx = x + w - 6, cy = y + 6;
  drawSprig(ctx, cx, cy, 300, Math.PI * 0.94, C.sky);
  drawSprig(ctx, cx, cy, 290, Math.PI * 0.80, C.blue);
  drawSprig(ctx, cx + 6, cy, 260, Math.PI * 0.62, C.blue);
  drawSprig(ctx, cx + 10, cy, 210, Math.PI * 0.49, C.sky);
  drawBauble(ctx, cx - 26, cy + 34, 46, C.coral, 0, C.ink);
  drawBauble(ctx, cx - 106, cy + 26, 28, C.lime);
  drawBauble(ctx, cx + 12, cy + 108, 24, C.lime);
}
