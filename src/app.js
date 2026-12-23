/*
 * Интерфейс конструктора: экран выбора шаблона, редактор слайдов, фото и
 * видео, отмена действий, черновики, экспорт. Отрисовка макетов — в
 * render.js и templates.js, здесь только связка с DOM.
 */

const STORE_DRAFTS = 'edubridge.drafts.v1';
const STORE_THEME = 'edubridge.theme.v1';
const STORE_EXPORT = 'edubridge.export.v1';
const STORE_INSTALL_DISMISSED = 'edubridge.installDismissed.v1';
const DRAFTS_LIMIT = 40;
const ZOOM_MIN = 1, ZOOM_MAX = 4;
const UNDO_LIMIT = 100;
const UNDO_COALESCE_MS = 900;   // серия быстрых правок одного поля — один шаг отмены
const UPSCALE_WARN = 1.35;      // фото растянуто сильнее — будет мыльным

const state = {
  fontsReady: false,
  filter: 'all',
  draft: null,          // { id, templateId, name, mode, slides: [{ id, kind, data, tune }], updatedAt }
  media: {},            // id слайда → { ключ поля → { el, zoom, panX, panY, name, isVideo } } — только в памяти
  current: 0,
  guides: false,
  exportFormat: 'png',
  exportScale: 1,
  focusMedia: null,     // { slideId, key } — рамка фото, выбранная кликом на сцене
  stage: null,          // { cssW, scale, slots, warnings } — последняя отрисовка сцены
  preview: null,        // { tpl, slides, index } — открытое окно шаблона
  pendingFile: null,    // { slideId, key } — куда положить файл из диалога выбора
};

const el = {};

/* ================================================================ утилиты */

function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}
function clone(v) { return JSON.parse(JSON.stringify(v)); }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

function storeGet(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch { return fallback; }
}
function storeSet(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

let statusTimer = null;
function say(text) {
  el.status.textContent = text;
  el.status.classList.add('show');
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => el.status.classList.remove('show'), 3800);
}

const TRANSLIT = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l',
  м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh',
  щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya', ә: 'a', ғ: 'g', қ: 'q', ң: 'n', ө: 'o', ұ: 'u',
  ү: 'u', һ: 'h', і: 'i',
};
function slug(text) {
  return String(text || '').toLowerCase().split('').map(ch => TRANSLIT[ch] ?? ch).join('')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'slide';
}

function timeAgo(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'только что';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} ${plural(m, 'минуту', 'минуты', 'минут')} назад`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} ${plural(h, 'час', 'часа', 'часов')} назад`;
  const d = new Date(ts);
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
}

function isTyping(target) {
  return target && (target.tagName === 'INPUT' && target.type !== 'range' && target.type !== 'checkbox' ||
    target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
}

/* =================================================================== иконки */

function iconSvg(name) {
  return (typeof ICONS !== 'undefined' && ICONS[name]) || '';
}
function paintIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach(node => {
    if (node.dataset.painted === node.dataset.icon) return;
    const svg = iconSvg(node.dataset.icon);
    if (!svg) return;
    // у кнопок с текстом иконка — первый элемент, у кнопок-иконок — всё содержимое
    if (node.classList.contains('icon-btn') || !node.childElementCount && !node.textContent.trim()) node.innerHTML = svg;
    else node.insertAdjacentHTML('afterbegin', svg);
    node.dataset.painted = node.dataset.icon;
  });
}
function glyphSvg(name) {
  const paths = GLYPHS[name] || [];
  return `<svg viewBox="0 0 256 256" aria-hidden="true">${paths.map(d => `<path d="${d}"/>`).join('')}</svg>`;
}
function logoSvg() {
  const L = BRAND_PATHS.logo;
  return `<svg viewBox="${L.vb.join(' ')}" role="img" aria-label="edubridge">` +
    `<path fill="currentColor" fill-rule="${L.wordRule}" d="${L.word}"/>` +
    `<path class="arc" d="${L.arc}"/></svg>`;
}
function btn(icon, title, cls = 'icon-btn sm') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.title = title;
  b.setAttribute('aria-label', title);
  b.innerHTML = iconSvg(icon);
  return b;
}

/* ===================================================================== тема */

function systemPrefersDark() {
  return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}
function isDarkActive() {
  const t = document.documentElement.dataset.theme;
  return t ? t === 'dark' : systemPrefersDark();
}
function syncThemeButtons() {
  const dark = isDarkActive();
  for (const b of [el.btnTheme, el.btnThemePicker]) {
    b.title = dark ? 'Светлая тема' : 'Тёмная тема';
    b.innerHTML = iconSvg(dark ? 'sun' : 'moon');
  }
}
function toggleTheme() {
  const next = isDarkActive() ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem(STORE_THEME, next); } catch { /* не запомнится — не страшно */ }
  syncThemeButtons();
}

/* ======================================================= установка на телефон */
/*
 * Как в card-maker: на Android ловим beforeinstallprompt и показываем свою
 * кнопку «Установить», на iOS — подсказку про «Поделиться → На экран
 * «Домой»» (программной установки там нет). Один раз закрыли — больше не
 * показываем; уже установлено — тоже.
 */
let deferredInstallPrompt = null;
function isStandaloneDisplay() {
  return Boolean((window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone);
}
function isIosDevice() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
function showInstallBanner(mode) {
  el.installBannerText.textContent = mode === 'ios'
    ? 'Установи на телефон: «Поделиться» внизу браузера → «На экран «Домой»».'
    : 'Установи конструктор на телефон — иконка на рабочем столе, работает офлайн.';
  el.installBannerAction.hidden = mode === 'ios';
  el.installBanner.hidden = false;
}
function wireInstallBanner() {
  let dismissed = false;
  try { dismissed = localStorage.getItem(STORE_INSTALL_DISMISSED) === '1'; } catch { /* не критично */ }
  if (dismissed || isStandaloneDisplay()) return;
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferredInstallPrompt = e;
    showInstallBanner('android');
  });
  if (isIosDevice()) showInstallBanner('ios');
  el.installBannerAction.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    el.installBanner.hidden = true;
  });
  el.installBannerClose.addEventListener('click', () => {
    el.installBanner.hidden = true;
    try { localStorage.setItem(STORE_INSTALL_DISMISSED, '1'); } catch { /* не критично */ }
  });
  window.addEventListener('appinstalled', () => { el.installBanner.hidden = true; });
}

/* ================================================================ отрисовка */

function templateOf(draft) { return templateById(draft.templateId); }
function formatOf(slide) { return FORMATS[KINDS[slide.kind].format]; }
function currentSlide() { return state.draft ? state.draft.slides[state.current] : null; }
function mediaOf(slideId, key) {
  const m = state.media[slideId] && state.media[slideId][key];
  return m && m.el ? m : null;
}

function lineWord(n) { return `${n} ${plural(n, 'строка', 'строки', 'строк')}`; }

/*
 * Рисует один слайд. Среда env — всё, что шаблону нужно знать о своём
 * окружении: размер, позицию в карусели, фото, подстройку кегля, и куда
 * складывать предупреждения («не помещается», «больше 3 строк») и рамки
 * фото (для перетаскивания и кликов на сцене).
 */
function renderSlide(ctx, slide, index, slides, tpl, opts = {}) {
  const def = KINDS[slide.kind];
  const fmt = FORMATS[def.format];
  // макет другого формата, растянутый на этот (обложки Telegram/YouTube как слайды презентации)
  const src = def.scaleFrom ? FORMATS[def.scaleFrom] : fmt;
  const k = fmt.w / src.w;
  const media = opts.media ?? (state.media[slide.id] || {});
  const collab = opts.collab !== undefined ? opts.collab : (state.draft ? state.draft.collab : null);
  const partners = collabPartners(collab);
  const monoLockup = partners.length > 0 && (!collab || collab.mono !== false);
  const flags = (slide.data.flags || []).filter(c => FLAGS[c]).slice(0, 3);
  // «Оформление» слайда: фон, логотип, плашка, скрытые элементы
  const look = slide.look || {};
  const hidden = new Set(look.hide || []);
  const elements = new Set();
  const corner = LOGO_CORNERS.includes(look.logo) || look.logo === 'free' ? look.logo : null;
  const logoOff = look.logo === 'none';
  let builtinLogo = false;
  let placeDef = null;
  let bgColorVal = null;
  RICH_BG = null;
  // новогоднее оформление: тема карусели и показан ли на слайде сам декор
  const season = def.season && SEASONS[look.season] ? Object.assign({ id: look.season }, SEASONS[look.season]) : null;
  if (season) elements.add('season');
  const deco = Boolean(season) && !hidden.has('season');
  const warnings = [];
  const slots = [];
  const warn = msg => { if (!warnings.includes(msg)) warnings.push(msg); };
  const fieldLabel = key => (fieldForKey(def, key) || {}).label || 'Фото';
  const mediaAt = key => (media[key] && media[key].el ? media[key] : null);
  // при коллаборации по брендбуку оба логотипа в монохроме
  const lockVariant = v => (monoLockup ? ({ main: 'monoInk', onDark: 'monoWhite' }[v] || v) : v);
  const env = {
    W: src.w, H: src.h, index, total: slides.length, slides,
    ordinal: slides.slice(0, index).filter(s => s.kind === slide.kind).length,
    rubric: tpl ? tpl.rubric : null,
    exporting: Boolean(opts.exporting),
    warnings, slots, flags, season, deco,
    topY: 80 + (deco ? season.top : 0),
    footGap: deco ? season.foot : 0,
    media: mediaAt,
    t(role, st) {
      const tn = slide.tune && slide.tune[role];
      if (!tn) return st;
      return Object.assign({}, st, { size: st.size * (tn.size || 100) / 100, lh: st.lh * (tn.lh || 100) / 100 });
    },
    warn,
    lines(lt, max, label) {
      if (lt.lines.length > max) warn(`${label}: ${lineWord(lt.lines.length)}, по брендбуку до ${max}`);
      if (lt.tooWide) warn(`${label}: слово не помещается по ширине`);
    },
    minSpace(value, min, msg) { if (value < min) warn(msg); },
    fits(bottom, limit, msg) { if (bottom > limit + 0.5) warn(msg); },
    slot(key, x, y, w, h, o = {}) { slots.push({ key, x, y, w, h, opts: o }); },
    photo(key, x, y, w, h, o = {}) {
      slots.push({ key, x, y, w, h, opts: o });
      const m = mediaAt(key);
      drawMedia(ctx, m, x, y, w, h, o);
      if (m && o.fit !== 'contain') {
        const g = mediaGeometry(m, w, h, o.fit);
        const [iw] = mediaSize(m.el);
        if (g && iw && g.dw * k / iw > UPSCALE_WARN) warn(`${fieldLabel(key)}: мало пикселей, будет мыльно — нужен файл покрупнее`);
      }
    },
    /* Фото по желанию: рисуется, только если загружено. */
    band(key, x, y, w, h, o = {}) {
      if (!mediaAt(key)) return false;
      env.photo(key, x, y, w, h, o);
      return true;
    },
    /* Фото по желанию на весь кадр под тонировкой цветом фона — текст остаётся читаемым. */
    bgPhoto(key, color, alpha) {
      if (!mediaAt(key)) return false;
      env.photo(key, 0, 0, src.w, src.h, {});
      fillRect(ctx, 0, 0, src.w, src.h, rgba(color, alpha));
      return true;
    },
    /* Логотип edubridge — с партнёрами из «Коллаборации», если они выбраны.
       В «Оформлении» его можно скрыть или унести в угол — тогда здесь он не рисуется. */
    logo(x, y, h, variant = 'main', align = 'left', maxW = Infinity) {
      builtinLogo = true;
      elements.add('logo');
      if (logoOff || corner) return 0;
      return drawLogoAt(x, y, h, variant, align, maxW);
    },
    logoWidth(h, variant = 'main') {
      builtinLogo = true;
      if (logoOff || corner) return 0;
      return lockupLayout(h, partners, lockVariant(variant)).w;
    },
    /* Для слайдов, где логотипа по брендбуку нет: раскладка появляется только при коллаборации. */
    collab(x, y, h, variant = 'main', align = 'left', maxW = Infinity) {
      if (!partners.length || logoOff || corner) return 0;
      return drawLogoAt(x, y, h, variant, align, maxW);
    },
    get hasCollab() { return partners.length > 0 && !logoOff && !corner; },
    /*
     * Расположение текстового блока из «Оформления». def — как в макете:
     * две буквы «строка+колонка» (t/m/b + l/c/r) для сетки 3×3 или одна
     * колонка (l/c/r), если в макете можно менять только выравнивание строк.
     * Возвращает помощников: y() — куда поставить блок по вертикали, x() —
     * сдвиг объекта по горизонтали, align — выравнивание строк для draw().
     */
    place(def = 'ml') {
      const full = def.length === 2;
      elements.add(full ? 'place' : 'align');
      placeDef = def;
      const row = full ? (/^[tmb]$/.test(look.vpos) ? look.vpos : def[0]) : 't';
      const col = /^[lcr]$/.test(look.align) ? look.align : def[def.length - 1];
      const align = { l: 'left', c: 'center', r: 'right' }[col];
      return {
        row, col, align,
        y(top, bottom, h) {
          const free = bottom - top - h;
          if (row === 't' || free <= 0) return top;
          return row === 'b' ? bottom - h : top + free / 2;
        },
        x(x, width, w) {
          return col === 'c' ? x + (width - w) / 2 : col === 'r' ? x + width - w : x;
        },
        opts(width, extra) { return Object.assign({ align, width }, extra); },
      };
    },
    /* Отмечает элемент дизайна, который можно скрыть в «Оформлении»; false — скрыт. */
    show(id) {
      elements.add(id);
      return !hidden.has(id);
    },
    /* Тема фона обложки: по макету (def.bg) или выбранная в «Оформлении». Заливает фон. */
    cover(fallback) {
      const key = SURFACES[look.bg] && def.bg ? look.bg : ((season && season[def.seasonBg || 'quote']) || def.bg || fallback || 'paper');
      const th = SURFACES[key];
      fillRect(ctx, 0, 0, src.w, src.h, th.bg);
      env.bgColor = th.bg;
      return th;
    },
    // фон слайда: от него зависят плашки, акценты и маркер в тексте
    get bgColor() { return bgColorVal; },
    set bgColor(v) { bgColorVal = v; RICH_BG = v; },
    pill(x, y, rubric, surface, o = {}) {
      elements.add('pill');
      if (hidden.has('pill')) return { w: 0, h: 0 };
      return drawPill(ctx, x, y, pillText(rubric, o), pillOpts(rubric, surface, o));
    },
    pillSize(rubric, surface, o = {}) {
      if (hidden.has('pill')) return { w: 0, h: 0 };
      return pillMetrics(ctx, pillText(rubric, o), pillOpts(rubric, surface, o));
    },
    drawFlags(x, y, size, align = 'left', o = {}) {
      if (!flags.length) return 0;
      const w = flagsRowWidth(flags.length, size);
      drawFlagsRow(ctx, flags, align === 'right' ? x - w : x, y, size, o);
      return w;
    },
  };
  function drawLogoAt(x, y, h, variant, align, maxW) {
    // не влезает в отведённую ширину — уменьшаем всю раскладку, центр строки сохраняем
    const w = lockupLayout(h, partners, lockVariant(variant)).w;
    const k = w > maxW ? Math.max(0.5, maxW / w) : 1;
    const hh = h * k;
    return drawLockup(ctx, x, y + (h - hh) * 0.6, hh, lockVariant(variant), partners, align);
  }
  function pillText(rubric, o) {
    return look.pillText || o.text || (RUBRICS[rubric] ? RUBRICS[rubric].label : '');
  }
  function pillOpts(rubric, surface, o) {
    const dark = env.bgColor ? isDarkColor(env.bgColor) : surface === 'blue' || surface === 'ink';
    const st = Object.assign({}, rubricPillStyle(rubric, surface), o, pillLookStyle(look.pillStyle, dark) || {},
      { flags: o.noFlags ? [] : flags.length ? flags : o.flags || [] });
    // плашка цвета фона пропадёт — тогда Ink на светлом и белая на тёмном
    if (st.bg && env.bgColor && st.bg.toLowerCase() === env.bgColor.toLowerCase() && !st.border) {
      Object.assign(st, dark ? { bg: C.white, color: C.ink } : { bg: C.ink, color: C.white });
    }
    return st;
  }
  ctx.save();
  try {
    if (k !== 1) {
      ctx.save();
      ctx.scale(k, k);
      def.draw(ctx, slide.data, env);
      ctx.restore();
      for (const sl of slots) { sl.x *= k; sl.y *= k; sl.w *= k; sl.h *= k; }
    } else {
      def.draw(ctx, slide.data, env);
    }
    if (corner && !drawCornerLogo(ctx, fmt, def.format, corner, partners, lockVariant)) {
      warn('Логотип в углу может накрывать элементы — выбери «В свободный угол» или другой угол');
    }
  } catch (err) {
    console.error('ошибка отрисовки слайда', slide.kind, err);
    warn('Ошибка отрисовки: ' + err.message);
  }
  ctx.restore();
  if (corner || builtinLogo) elements.add('logo');
  return { warnings, slots, W: fmt.w, H: fmt.h, elements: [...elements], builtinLogo, place: placeDef };
}

/* ------------------------------------------------- логотип в углу слайда */

const LOGO_CORNERS = ['tl', 'tr', 'bl', 'br'];
/* Поля и высота логотипа по форматам; у Stories — внутри безопасной зоны (250 сверху, 340 снизу). */
const CORNER_BOX = {
  post: { x: 80, top: 80, bottom: 80, h: 44 },
  story: { x: 80, top: 250, bottom: 340, h: 44 },
  wide: { x: 64, top: 64, bottom: 64, h: 40 },
  hd: { x: 96, top: 80, bottom: 80, h: 56 },
};

/*
 * Логотип (с партнёрами) в углу. 'free' — сам выбирает угол, где под ним
 * пусто (порядок предпочтения: ↙ ↘ ↖ ↗). Цвет — по тому, что под логотипом.
 * Возвращает false, если выбранный угол занят другими элементами.
 */
function drawCornerLogo(ctx, fmt, format, corner, partners, lockVariant) {
  const box = CORNER_BOX[format] || CORNER_BOX.post;
  const maxW = fmt.w - box.x * 2;
  const probe = lockupLayout(box.h, partners, lockVariant('main')).w;
  const k = probe > maxW ? Math.max(0.5, maxW / probe) : 1;
  const h = box.h * k, w = probe * k;
  const place = c => ({
    x: c[1] === 'l' ? box.x : fmt.w - box.x - w,
    y: c[0] === 't' ? box.top : fmt.h - box.bottom - h,
  });
  let pick = corner, stats;
  if (corner === 'free') {
    let best = null;
    for (const c of ['bl', 'br', 'tl', 'tr']) {
      const p = place(c);
      const st = backdropStats(ctx, p.x - 16, p.y - 16, w + 32, h + 32);
      if (!best || st.busy < best.st.busy - 0.005) best = { c, st };
    }
    pick = best.c;
    stats = best.st;
  } else {
    const p = place(corner);
    stats = backdropStats(ctx, p.x - 16, p.y - 16, w + 32, h + 32);
  }
  const p = place(pick);
  drawLockup(ctx, p.x, p.y, h, lockVariant(stats.variant), partners, 'left');
  return corner === 'free' || stats.busy < 0.03;
}

/*
 * Что под прямоугольником (в координатах макета): вариант логотипа по
 * среднему цвету (светлый → main, синий → onBlue, тёмный → onDark) и доля
 * «чужих» пикселей, заметно отличающихся от фона, — занят ли угол.
 */
function backdropStats(ctx, x, y, w, h) {
  try {
    const m = ctx.getTransform();
    const cw = ctx.canvas.width, ch = ctx.canvas.height;
    const sx = clamp(Math.floor(m.a * x + m.e), 0, cw - 1), sy = clamp(Math.floor(m.d * y + m.f), 0, ch - 1);
    const sw = Math.max(1, Math.min(Math.round(m.a * w), cw - sx)), sh = Math.max(1, Math.min(Math.round(m.d * h), ch - sy));
    const data = ctx.getImageData(sx, sy, sw, sh).data;
    const step = 4 * Math.max(1, Math.floor(data.length / 4 / 1500));
    const lums = [];
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < data.length; i += step) {
      r += data[i]; g += data[i + 1]; b += data[i + 2];
      lums.push(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]);
    }
    const n = lums.length;
    r /= n; g /= n; b /= n;
    // фон — самый частый тон (корзины по 16), «чужие» — отличаются больше чем на 40
    const buckets = new Array(17).fill(0);
    for (const l of lums) buckets[Math.round(l / 16)]++;
    const base = buckets.indexOf(Math.max(...buckets)) * 16;
    const busy = lums.filter(l => Math.abs(l - base) > 40).length / n;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const variant = lum >= 110 ? 'main' : b > r + 60 && b > g + 40 ? 'onBlue' : 'onDark';
    return { variant, busy };
  } catch {
    return { variant: 'main', busy: 0 };
  }
}

/* Поле формы по ключу медиа: «photo» или вложенное «items.0.logo» — поле внутри списка. */
function fieldForKey(def, key) {
  if (!key.includes('.')) return def.fields.find(f => f.key === key) || null;
  const [listKey, idx, subKey] = key.split('.');
  const list = def.fields.find(f => f.key === listKey);
  const sub = list && list.item && list.item.find(x => x.key === subKey);
  return sub ? Object.assign({}, sub, { label: `${sub.label} ${Number(idx) + 1}` }) : null;
}

/* Рисует слайд в canvas шириной cssW (CSS-пиксели) с учётом плотности экрана. */
function paintCanvas(canvas, slide, index, slides, tpl, cssW, opts = {}) {
  const fmt = formatOf(slide);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const scale = (cssW * dpr) / fmt.w;
  const pw = Math.max(1, Math.round(fmt.w * scale));
  const ph = Math.max(1, Math.round(fmt.h * scale));
  if (canvas.width !== pw) canvas.width = pw;
  if (canvas.height !== ph) canvas.height = ph;
  canvas.style.width = cssW + 'px';
  canvas.style.height = (cssW * fmt.h / fmt.w) + 'px';
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, pw, ph);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  const res = renderSlide(ctx, slide, index, slides, tpl, opts);
  res.ctx = ctx;
  res.scale = scale;
  return res;
}

/* Ширина превью, чтобы слайд вписался в коробку boxW×boxH. */
function fitWidth(slide, boxW, boxH) {
  const fmt = formatOf(slide);
  return Math.max(10, Math.floor(Math.min(boxW, boxH * fmt.w / fmt.h)));
}

/* Проверка без показа — для «Уместить» и красных точек у слайдов. */
let scratchCanvas = null;
function checkSlide(slide, index, slides, tpl) {
  if (!scratchCanvas) scratchCanvas = document.createElement('canvas');
  scratchCanvas.width = 108; scratchCanvas.height = 192;
  const ctx = scratchCanvas.getContext('2d');
  const fmt = formatOf(slide);
  ctx.setTransform(108 / fmt.w, 0, 0, 108 / fmt.w, 0, 0);
  return renderSlide(ctx, slide, index, slides, tpl).warnings;
}

/* Сетка и безопасные зоны — раздел «Модульная сетка для соцсетей». Только в превью. */
function drawGuides(ctx, slide) {
  const def = KINDS[slide.kind];
  const { w: W, h: H } = FORMATS[def.format];
  ctx.save();
  ctx.lineWidth = 3;
  ctx.setLineDash([14, 12]);
  if (def.format === 'post') {
    const colW = (920 - 5 * 24) / 6;
    ctx.fillStyle = 'rgba(10,52,245,0.07)';
    for (let i = 0; i < 6; i++) ctx.fillRect(80 + i * (colW + 24), 80, colW, H - 160);
    ctx.fillStyle = 'rgba(18,20,24,0.10)';
    ctx.fillRect(80, 80, 920, 64);
    ctx.fillRect(80, H - 80 - 64, 920, 64);
    ctx.strokeStyle = 'rgba(10,52,245,0.55)';
    ctx.strokeRect(80, 80, 920, H - 160);
    ctx.strokeStyle = '#FF5A36';
    ctx.beginPath();
    ctx.moveTo(34, 0); ctx.lineTo(34, H);
    ctx.moveTo(W - 34, 0); ctx.lineTo(W - 34, H);
    ctx.stroke();
  } else if (def.format === 'story') {
    ctx.fillStyle = 'rgba(255,90,54,0.22)';
    ctx.fillRect(0, 0, W, 250);
    ctx.fillRect(0, H - 340, W, 340);
    ctx.strokeStyle = 'rgba(10,52,245,0.7)';
    ctx.strokeRect(0, 240, W, 1440);
    ctx.strokeStyle = 'rgba(18,20,24,0.35)';
    ctx.strokeRect(80, 250, 920, H - 590);
  } else if (def.format === 'wide') {
    ctx.strokeStyle = 'rgba(10,52,245,0.6)';
    ctx.strokeRect(64, 64, W - 128, H - 128);
  } else if (slide.kind === 'zoomBg') {
    // центр — для спикера: контур головы и плеч
    ctx.strokeStyle = 'rgba(255,90,54,0.8)';
    ctx.beginPath();
    ctx.ellipse(W / 2, H * 0.42, 150, 190, 0, 0, Math.PI * 2);
    ctx.moveTo(W / 2 - 420, H);
    ctx.bezierCurveTo(W / 2 - 400, H * 0.72, W / 2 - 200, H * 0.66, W / 2, H * 0.66);
    ctx.bezierCurveTo(W / 2 + 200, H * 0.66, W / 2 + 400, H * 0.72, W / 2 + 420, H);
    ctx.stroke();
  } else if (def.format === 'hd' && slide.kind.startsWith('deck') && !def.scaleFrom) {
    ctx.strokeStyle = 'rgba(10,52,245,0.6)';
    ctx.strokeRect(120, 120, W - 240, H - 240);
  } else {
    ctx.strokeStyle = 'rgba(10,52,245,0.6)';
    ctx.strokeRect(96, 54, W - 192, H - 108);
  }
  ctx.restore();
}

/* ====================================================== логотипы партнёров */
/*
 * Библиотека для ко-брендинга: логотипы группы WE media из
 * wemedia-group-branding (PARTNER_LOGOS, вшиты в сборку) и логотипы, которые
 * пользователь загрузил сам (edubridge.logos.v1 в localStorage — data URL,
 * растр ужат до 800 px, чтобы уложиться в лимит хранилища). Выбранные для
 * материала логотипы — в draft.collab.ids, по брендбуку не больше трёх.
 */
const STORE_LOGOS = 'edubridge.logos.v1';
const COLLAB_MAX = 3;
const LOGOS = new Map();   // id → { id, name, url, img, lib }

function loadImage(url) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function userLogos() {
  const list = storeGet(STORE_LOGOS, []);
  return Array.isArray(list) ? list.filter(l => l && l.id && l.url) : [];
}

async function registerLogo(entry, lib) {
  const img = await loadImage(entry.url);
  if (img) LOGOS.set(entry.id, { id: entry.id, name: entry.name, url: entry.url, img, lib });
}

function loadLogos() {
  return Promise.all([
    ...PARTNER_LOGOS.map(l => registerLogo(l, true)),
    ...userLogos().map(l => registerLogo(l, false)),
  ]);
}

/* Партнёры материала для отрисовки. Логотипы из библиотеки чёрные — их всегда перекрашиваем под фон. */
function collabPartners(collab) {
  if (!collab || !Array.isArray(collab.ids)) return [];
  const mono = collab.mono !== false;
  return collab.ids.map(id => LOGOS.get(id)).filter(Boolean).slice(0, COLLAB_MAX)
    .map(logo => ({ logo, mono: logo.lib || mono }));
}

/* Файл логотипа → data URL: SVG как есть (если небольшой), растр — ужатый PNG с прозрачностью. */
function logoFileToUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('не удалось прочитать файл'));
    reader.onload = async () => {
      const url = reader.result;
      if (/svg/.test(file.type) && url.length < 400000) { resolve(url); return; }
      const img = await loadImage(url);
      if (!img) { reject(new Error('это не картинка')); return; }
      const k = Math.min(1, 800 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round((img.naturalWidth || 800) * k));
      c.height = Math.max(1, Math.round((img.naturalHeight || 800) * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/png'));
    };
    reader.readAsDataURL(file);
  });
}

async function uploadLogo(file) {
  try {
    const url = await logoFileToUrl(file);
    const entry = { id: 'up:' + uid(), name: file.name.replace(/\.[a-z0-9]+$/i, '') || 'Мой логотип', url };
    const list = userLogos();
    list.unshift(entry);
    if (!storeSet(STORE_LOGOS, list)) {
      say('Логотип добавлен, но в памяти браузера нет места — после перезагрузки его придётся загрузить снова');
    }
    await registerLogo(entry, false);
    return entry.id;
  } catch (err) {
    say('Не получилось добавить логотип: ' + err.message);
    return null;
  }
}

function deleteUserLogo(id) {
  storeSet(STORE_LOGOS, userLogos().filter(l => l.id !== id));
  LOGOS.delete(id);
  if (state.draft) state.draft.collab.ids = state.draft.collab.ids.filter(x => x !== id);
}

/* ============================================================ выбор шаблона */

function buildSlidesFrom(tpl, mode, season) {
  return tpl.slides.map(s => ({
    id: uid(),
    kind: s.kind,
    data: mode === 'empty' ? emptyData(s.kind, s.data) : sampleData(s.kind, s.data),
    tune: {},
    look: season ? { season } : {},
  }));
}

/* Примеры слайдов для превью шаблонов — считаются один раз. */
const previewSlidesCache = new Map();
function previewSlides(tpl, season = '') {
  const key = `${tpl.id}:${season}`;
  if (!previewSlidesCache.has(key)) previewSlidesCache.set(key, buildSlidesFrom(tpl, 'sample', season));
  return previewSlidesCache.get(key);
}

function groupCount(group) {
  return TEMPLATES.filter(t => group === 'all' || t.group === group).length;
}

function buildFilters() {
  el.filters.innerHTML = '';
  const items = [['all', 'Все']].concat(GROUPS.map(g => [g[0], g[1]]));
  for (const [id, name] of items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip-btn' + (state.filter === id ? ' on' : '');
    b.innerHTML = `${name}<span class="count">${groupCount(id)}</span>`;
    b.addEventListener('click', () => {
      state.filter = id;
      buildFilters();
      buildGallery();
    });
    el.filters.appendChild(b);
  }
}

function slideCountText(n) { return `${n} ${plural(n, 'слайд', 'слайда', 'слайдов')}`; }

function buildGallery() {
  el.gallery.innerHTML = '';
  const tiles = [];
  for (const [gid, gname, gsub] of GROUPS) {
    if (state.filter !== 'all' && state.filter !== gid) continue;
    const list = TEMPLATES.filter(t => t.group === gid);
    if (!list.length) continue;
    const section = document.createElement('section');
    section.className = 'group';
    section.innerHTML = `<div class="group-head"><h2>${gname}</h2><span class="muted">${gsub}</span></div>`;
    const grid = document.createElement('div');
    grid.className = 'grid';
    for (const tpl of list) {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'tpl-tile';
      tile.dataset.tpl = tpl.id;
      const n = tpl.slides.length;
      const fmt = FORMATS[KINDS[tpl.slides[0].kind].format];
      tile.innerHTML =
        `<div class="well"><div class="stack">${n > 1 ? '<i class="behind b2"></i><i class="behind b1"></i>' : ''}<canvas></canvas></div>` +
        (n > 1 ? `<span class="badge">${slideCountText(n)}</span>` : '') + '</div>' +
        `<span class="t-name"></span><span class="t-desc"></span>` +
        `<span class="t-meta"><span class="chip">${fmt.label}</span><span class="chip">${tpl.volume}</span>` +
        (tpl.seasons ? `<span class="chip blue">${Object.keys(SEASONS).length} новогодних оформления</span>` : '') + '</span>';
      tile.querySelector('.t-name').textContent = tpl.name;
      tile.querySelector('.t-desc').textContent = tpl.desc;
      tile.addEventListener('click', () => openTemplate(tpl.id));
      grid.appendChild(tile);
      tiles.push(tile);
    }
    section.appendChild(grid);
    el.gallery.appendChild(section);
  }
  requestAnimationFrame(() => paintTiles(tiles));
}

function paintTiles(tiles = [...el.gallery.querySelectorAll('.tpl-tile')]) {
  if (!state.fontsReady) return;
  for (const tile of tiles) {
    const tpl = templateById(tile.dataset.tpl);
    const well = tile.querySelector('.well');
    const slides = previewSlides(tpl);
    const pad = slides.length > 1 ? 40 : 28;
    const w = fitWidth(slides[0], well.clientWidth - pad, well.clientHeight - pad);
    paintCanvas(tile.querySelector('canvas'), slides[0], 0, slides, tpl, w, { media: {}, collab: null });
    tile.querySelectorAll('.behind').forEach(b => { b.style.width = w + 'px'; });
  }
}

/* ---------------------------------------------------- окно шаблона */

function openTemplate(id) {
  const tpl = templateById(id);
  if (!tpl) return;
  state.preview = { tpl, slides: previewSlides(tpl), index: 0, season: '' };
  const fmt = FORMATS[KINDS[tpl.slides[0].kind].format];
  const groupName = (GROUPS.find(g => g[0] === tpl.group) || [])[1] || '';
  el.tplChips.innerHTML = '';
  for (const [text, cls] of [[groupName, 'dark'], [fmt.label, ''], [slideCountText(tpl.slides.length), 'blue']]) {
    const c = document.createElement('span');
    c.className = 'chip ' + cls;
    c.textContent = text;
    el.tplChips.appendChild(c);
  }
  el.tplTitle.textContent = tpl.name;
  el.tplDesc.textContent = tpl.desc;
  el.tplRules.innerHTML = '';
  for (const [k, v] of [['Главное правило', tpl.rule], ['Структура', tpl.structure], ['Объём', tpl.volume]]) {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    el.tplRules.append(dt, dd);
  }
  el.tplSlides.innerHTML = '';
  const kinds = [...new Set(tpl.slides.map(s => s.kind).concat(tpl.allowed))];
  for (const k of kinds) {
    const c = document.createElement('span');
    c.className = 'chip';
    c.textContent = KINDS[k].name;
    el.tplSlides.appendChild(c);
  }
  el.tplStrip.innerHTML = '';
  state.preview.slides.forEach((s, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.title = `Слайд ${i + 1}: ${KINDS[s.kind].name}`;
    b.appendChild(document.createElement('canvas'));
    b.addEventListener('click', () => { state.preview.index = i; paintTemplatePreview(); });
    el.tplStrip.appendChild(b);
  });
  el.tplSeason.hidden = !tpl.seasons;
  if (tpl.seasons) buildPreviewSeasons();
  el.tplStrip.hidden = state.preview.slides.length < 2;
  el.tplFromText.hidden = !tpl.importer;
  el.tplModal.hidden = false;
  paintTemplatePreview(true);
  el.tplUse.focus();
}

/* Ряд кнопок с новогодними темами; возвращает выбор через onPick. */
function seasonSeg(row, current, onPick) {
  row.innerHTML = '';
  for (const [id, name] of SEASON_CHOICES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = name;
    b.classList.toggle('on', id === current);
    b.setAttribute('aria-pressed', String(id === current));
    b.addEventListener('click', () => onPick(id));
    row.appendChild(b);
  }
}

/* Переключатель новогоднего оформления в окне шаблона: перерисовывает превью всей карусели. */
function buildPreviewSeasons() {
  const p = state.preview;
  seasonSeg(el.tplSeasonSeg, p.season, id => {
    p.season = id;
    p.slides = previewSlides(p.tpl, id);
    buildPreviewSeasons();
    paintTemplatePreview(true);
  });
}

function paintTemplatePreview(withStrip = false) {
  const p = state.preview;
  if (!p || !state.fontsReady) return;
  const slide = p.slides[p.index];
  const box = el.tplCanvas.parentElement;
  const cs = getComputedStyle(box);
  const bw = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const bh = box.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  paintCanvas(el.tplCanvas, slide, p.index, p.slides, p.tpl, fitWidth(slide, bw, bh), { media: {}, collab: null });
  [...el.tplStrip.children].forEach((b, i) => {
    b.classList.toggle('on', i === p.index);
    if (withStrip) {
      const s = p.slides[i];
      paintCanvas(b.querySelector('canvas'), s, i, p.slides, p.tpl, fitWidth(s, 120, 84), { media: {}, collab: null });
    }
  });
  const active = el.tplStrip.children[p.index];
  if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function closeTemplate() {
  el.tplModal.hidden = true;
  state.preview = null;
}

/* ---------------------------------------------------- черновики */

function loadDrafts() {
  const list = storeGet(STORE_DRAFTS, []);
  if (!Array.isArray(list)) return [];
  return list.filter(d => d && templateById(d.templateId) && Array.isArray(d.slides) &&
    d.slides.length && d.slides.every(s => s && KINDS[s.kind]));
}

/* Дополняет данные слайда полями, которых не было при сохранении (шаблон мог обновиться). */
function normalizeDraft(d) {
  return {
    id: d.id || uid(),
    templateId: d.templateId,
    name: d.name || templateById(d.templateId).name,
    mode: d.mode || 'sample',
    updatedAt: d.updatedAt || Date.now(),
    collab: normalizeCollab(d.collab),
    slides: d.slides.map(s => ({
      id: s.id || uid(),
      kind: s.kind,
      data: Object.assign(emptyData(s.kind), s.data || {}),
      tune: s.tune || {},
      look: s.look && typeof s.look === 'object' ? s.look : {},
    })),
  };
}

function normalizeCollab(c) {
  return {
    ids: c && Array.isArray(c.ids) ? c.ids.filter(id => typeof id === 'string').slice(0, COLLAB_MAX) : [],
    mono: !c || c.mono !== false,
  };
}

function saveDraftNow() {
  clearTimeout(saveTimer);
  if (!state.draft) return;
  state.draft.updatedAt = Date.now();
  const list = loadDrafts().filter(d => d.id !== state.draft.id);
  list.unshift(clone(state.draft));
  if (!storeSet(STORE_DRAFTS, list.slice(0, DRAFTS_LIMIT))) {
    // место в localStorage кончилось — выкидываем старые черновики
    storeSet(STORE_DRAFTS, list.slice(0, 10));
  }
}
let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveDraftNow, 500);
}

function deleteDraft(id) {
  storeSet(STORE_DRAFTS, loadDrafts().filter(d => d.id !== id));
  buildDrafts();
}

function buildDrafts() {
  const drafts = loadDrafts();
  el.draftsSection.hidden = !drafts.length;
  el.draftsRow.innerHTML = '';
  for (const raw of drafts) {
    const d = normalizeDraft(raw);
    const tpl = templateById(d.templateId);
    const card = document.createElement('div');
    card.className = 'draft';
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.innerHTML = '<div class="thumb"><canvas></canvas></div><span class="name"></span><span class="meta"></span>';
    card.querySelector('.name').textContent = d.name;
    const parts = [slideCountText(d.slides.length), timeAgo(d.updatedAt)];
    if (d.name.trim() !== tpl.name) parts.unshift(tpl.name);
    card.querySelector('.meta').textContent = parts.join(' · ');
    const del = btn('trash', 'Удалить черновик', 'icon-btn sm del');
    del.addEventListener('click', e => {
      e.stopPropagation();
      if (confirm(`Удалить черновик «${d.name}»?`)) deleteDraft(d.id);
    });
    card.appendChild(del);
    const open = () => openEditor(d, { restored: true });
    card.addEventListener('click', open);
    card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    el.draftsRow.appendChild(card);
    if (state.fontsReady) {
      paintCanvas(card.querySelector('canvas'), d.slides[0], 0, d.slides, tpl, fitWidth(d.slides[0], 176, 150), { media: {}, collab: d.collab });
    }
  }
}

/* ================================================================= редактор */

function startDraft(tpl, mode, season = '') {
  const draft = {
    id: uid(), templateId: tpl.id, name: tpl.name, mode,
    updatedAt: Date.now(), slides: buildSlidesFrom(tpl, mode, season),
    collab: normalizeCollab(null),
  };
  closeTemplate();
  openEditor(draft, { fresh: true });
  saveDraftNow();
}

function openEditor(draft, opts = {}) {
  stopAllPreviews();
  state.draft = draft;
  state.media = {};
  state.current = 0;
  state.focusMedia = null;
  undoStack.length = 0;
  redoStack.length = 0;
  syncUndoButtons();
  el.picker.hidden = true;
  el.editor.hidden = false;
  el.exportPop.hidden = true;
  el.addMenu.hidden = true;
  if (!history.state || history.state.screen !== 'editor') history.pushState({ screen: 'editor' }, '', '#edit');
  el.docName.value = draft.name;
  const fmt = FORMATS[KINDS[draft.slides[0].kind].format];
  el.docFormat.textContent = `${templateOf(draft).name} · ${fmt.label}`;
  state.collabOpen = false;
  buildSlidesList();
  buildForm();
  buildCollab();
  el.importCallout.hidden = !templateOf(draft).importer;
  requestAnimationFrame(() => { renderStage(); paintThumbs(); });
  window.scrollTo(0, 0);
  if (opts.restored) say('Черновик открыт. Фото и видео не сохраняются между сессиями — добавь их заново');
}

function closeEditor(fromHistory = false) {
  if (!state.draft) return;
  stopAllPreviews();
  saveDraftNow();
  state.draft = null;
  state.media = {};
  el.editor.hidden = true;
  el.picker.hidden = false;
  buildDrafts();
  requestAnimationFrame(() => paintTiles());
  if (!fromHistory && history.state && history.state.screen === 'editor') history.back();
}

function selectSlide(i) {
  if (!state.draft) return;
  const n = state.draft.slides.length;
  i = clamp(i, 0, n - 1);
  if (i !== state.current) stopAllPreviews();
  state.current = i;
  state.focusMedia = null;
  syncSlidesSelection();
  buildForm();
  renderStage();
}

/* Любая правка содержимого: перерисовать сцену сразу, миниатюры — чуть погодя, сохранить. */
let stageRaf = null;
function changed() {
  if (!stageRaf) stageRaf = requestAnimationFrame(() => { stageRaf = null; renderStage(); });
  scheduleThumbs();
  scheduleSave();
}

/* ---------------------------------------------------- список слайдов */

function buildSlidesList() {
  const d = state.draft;
  const tpl = templateOf(d);
  el.slidesList.innerHTML = '';
  d.slides.forEach((s, i) => {
    const item = document.createElement('div');
    item.className = 'slide-item';
    item.tabIndex = 0;
    item.setAttribute('role', 'button');
    item.draggable = true;
    item.dataset.index = i;
    item.innerHTML = '<div class="thumb"><canvas></canvas></div><div class="cap"><span class="num"></span><span class="kname"></span></div><div class="tools"></div>';
    item.querySelector('.num').textContent = i + 1;
    item.querySelector('.kname').textContent = KINDS[s.kind].name;
    const tools = item.querySelector('.tools');
    const bUp = btn('arrow-up', 'Переместить раньше');
    const bDown = btn('arrow-down', 'Переместить позже');
    const bDup = btn('copy', 'Дублировать слайд');
    const bDel = btn('trash', 'Удалить слайд');
    bUp.disabled = i === 0;
    bDown.disabled = i === d.slides.length - 1;
    bDup.disabled = d.slides.length >= tpl.max;
    bDel.disabled = d.slides.length <= 1;
    bUp.addEventListener('click', e => { e.stopPropagation(); moveSlide(i, i - 1); });
    bDown.addEventListener('click', e => { e.stopPropagation(); moveSlide(i, i + 1); });
    bDup.addEventListener('click', e => { e.stopPropagation(); duplicateSlide(i); });
    bDel.addEventListener('click', e => { e.stopPropagation(); deleteSlide(i); });
    tools.append(bUp, bDown, bDup, bDel);
    item.addEventListener('click', () => selectSlide(i));
    item.addEventListener('keydown', e => {
      if (e.target !== item) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectSlide(i); }
    });
    item.addEventListener('dragstart', e => {
      item.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/x-slide', String(i));
    });
    item.addEventListener('dragend', () => item.classList.remove('dragging'));
    item.addEventListener('dragover', e => {
      if (![...e.dataTransfer.types].includes('text/x-slide')) return;
      e.preventDefault();
      item.classList.add('drag-over');
    });
    item.addEventListener('dragleave', () => item.classList.remove('drag-over'));
    item.addEventListener('drop', e => {
      item.classList.remove('drag-over');
      const from = Number(e.dataTransfer.getData('text/x-slide'));
      if (Number.isNaN(from) || e.dataTransfer.files.length) return;
      e.preventDefault();
      moveSlide(from, i);
    });
    el.slidesList.appendChild(item);
  });
  el.btnAddSlide.disabled = d.slides.length >= tpl.max;
  el.btnAddSlide.title = d.slides.length >= tpl.max ? `В этом шаблоне до ${slideCountText(tpl.max)}` : 'Добавить слайд';
  syncSlidesSelection();
  scheduleThumbs();
}

function syncSlidesSelection() {
  [...el.slidesList.children].forEach((item, i) => item.classList.toggle('on', i === state.current));
  const active = el.slidesList.children[state.current];
  if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const n = state.draft.slides.length;
  el.slideCounter.textContent = `${state.current + 1} / ${n}`;
  el.btnPrev.disabled = state.current === 0;
  el.btnNext.disabled = state.current === n - 1;
}

let thumbsTimer = null;
function scheduleThumbs() {
  clearTimeout(thumbsTimer);
  thumbsTimer = setTimeout(paintThumbs, 140);
}
function paintThumbs() {
  if (!state.fontsReady || !state.draft) return;
  const d = state.draft;
  const tpl = templateOf(d);
  [...el.slidesList.children].forEach((item, i) => {
    const s = d.slides[i];
    if (!s) return;
    const thumb = item.querySelector('.thumb');
    const w = Math.max(40, thumb.clientWidth);
    const res = paintCanvas(item.querySelector('canvas'), s, i, d.slides, tpl, w);
    const cap = item.querySelector('.cap');
    let dot = cap.querySelector('.warn-dot');
    if (res.warnings.length && !dot) {
      dot = document.createElement('i');
      dot.className = 'warn-dot';
      cap.appendChild(dot);
    } else if (!res.warnings.length && dot) dot.remove();
    if (dot) dot.title = res.warnings.join('\n');
  });
}

function insertSlide(kind) {
  const d = state.draft;
  const tpl = templateOf(d);
  if (d.slides.length >= tpl.max) { say(`В этом шаблоне до ${slideCountText(tpl.max)}`); return; }
  pushUndo();
  const slide = { id: uid(), kind, data: d.mode === 'empty' ? emptyData(kind) : sampleData(kind), tune: {}, look: {} };
  // новый слайд — в том же новогоднем оформлении, что и текущий
  const season = d.slides[state.current] && (d.slides[state.current].look || {}).season;
  if (season) slide.look.season = season;
  d.slides.splice(state.current + 1, 0, slide);
  state.current += 1;
  el.addMenu.hidden = true;
  buildSlidesList();
  buildForm();
  changed();
}

function duplicateSlide(i) {
  const d = state.draft;
  const tpl = templateOf(d);
  if (d.slides.length >= tpl.max) { say(`В этом шаблоне до ${slideCountText(tpl.max)}`); return; }
  pushUndo();
  const src = d.slides[i];
  const copy = { id: uid(), kind: src.kind, data: clone(src.data), tune: clone(src.tune || {}), look: clone(src.look || {}) };
  d.slides.splice(i + 1, 0, copy);
  const media = state.media[src.id];
  if (media) {
    state.media[copy.id] = {};
    for (const [k, m] of Object.entries(media)) {
      // у <video> одна общая позиция воспроизведения — копии нужен свой элемент на тот же файл
      state.media[copy.id][k] = Object.assign({}, m, { el: m.isVideo ? cloneVideo(m.el) : m.el });
    }
  }
  state.current = i + 1;
  buildSlidesList();
  buildForm();
  changed();
}

function deleteSlide(i) {
  const d = state.draft;
  if (d.slides.length <= 1) return;
  pushUndo();
  const [removed] = d.slides.splice(i, 1);
  stopVideosOf(removed.id);
  if (state.current >= d.slides.length) state.current = d.slides.length - 1;
  else if (i < state.current) state.current -= 1;
  buildSlidesList();
  buildForm();
  changed();
  say('Слайд удалён — ⌘Z вернёт');
}

function moveSlide(from, to) {
  const d = state.draft;
  if (to < 0 || to >= d.slides.length || from === to) return;
  pushUndo();
  const [s] = d.slides.splice(from, 1);
  d.slides.splice(to, 0, s);
  state.current = to;
  buildSlidesList();
  buildForm();
  changed();
}

function buildAddMenu() {
  const tpl = templateOf(state.draft);
  el.addMenu.innerHTML = '';
  for (const kind of tpl.allowed) {
    const b = document.createElement('button');
    b.type = 'button';
    const c = document.createElement('canvas');
    const label = document.createElement('span');
    label.innerHTML = `${KINDS[kind].name}<span class="muted">${FORMATS[KINDS[kind].format].label}</span>`;
    b.append(c, label);
    b.addEventListener('click', () => insertSlide(kind));
    el.addMenu.appendChild(b);
    const s = { id: 'menu', kind, data: sampleData(kind), tune: {} };
    paintCanvas(c, s, 0, [s], tpl, 44, { media: {}, collab: null });
  }
}

/* ---------------------------------------------------------------- сцена */

function renderStage(opts = {}) {
  const slide = currentSlide();
  if (!slide || !state.fontsReady || el.editor.hidden) return;
  const d = state.draft;
  const box = el.stage;
  const cs = getComputedStyle(box);
  const bw = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const bh = box.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  const cssW = fitWidth(slide, bw, bh);
  const res = paintCanvas(el.stageCanvas, slide, state.current, d.slides, templateOf(d), cssW);
  if (state.guides) drawGuides(res.ctx, slide);
  state.stage = { cssW, k: cssW / res.W, slots: res.slots, warnings: res.warnings, W: res.W, H: res.H };
  if (res.elements && lookSig(res) !== state.lookSig) buildLook();
  if (opts.canvasOnly) return;
  updateOverlay();
  updateWarnings(res.warnings);
}

/* Кнопки поверх сцены: «добавить фото» на пустых рамках, управление выбранным фото и видео. */
function updateOverlay() {
  const slide = currentSlide();
  const st = state.stage;
  el.stageOverlay.innerHTML = '';
  if (!slide || !st) return;
  const def = KINDS[slide.kind];
  const seen = new Set();
  for (const s of st.slots) {
    if (seen.has(s.key)) continue;
    seen.add(s.key);
    const field = fieldForKey(def, s.key);
    if (!field) continue;
    const m = mediaOf(slide.id, s.key);
    const cx = (s.x + s.w / 2) * st.k;
    const cy = (s.y + s.h / 2) * st.k;
    if (!m) {
      const compact = s.w * st.k < 150 || s.h * st.k < 60;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'slot-hint' + (compact ? ' compact' : '');
      b.innerHTML = iconSvg('image') + (compact ? '' : `<span>${field.video ? 'Фото или видео' : field.fit === 'contain' ? 'Логотип' : 'Фото'}</span>`);
      b.title = `${field.label}: перетащи файл сюда или нажми, чтобы выбрать`;
      b.style.left = cx + 'px';
      b.style.top = cy + 'px';
      b.addEventListener('click', () => pickFile(slide.id, s.key));
      el.stageOverlay.appendChild(b);
      continue;
    }
    // заменить и убрать файл — только в панели справа; на превью — лишь управление видео
    if (!m.isVideo) continue;
    const tools = document.createElement('div');
    tools.className = 'media-tools';
    const bottom = Math.min((s.y + s.h) * st.k, st.H * st.k) - 52;
    tools.style.left = cx + 'px';
    tools.style.top = Math.max(8, bottom) + 'px';
    const add = (icon, text, title, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.title = title;
      b.innerHTML = iconSvg(icon) + (text ? `<span>${text}</span>` : '');
      b.addEventListener('click', e => { e.stopPropagation(); fn(); });
      tools.appendChild(b);
      return b;
    };
    if (m.isVideo) {
      add(m.el.paused ? 'play' : 'pause', '', m.el.paused ? 'Проиграть фрагмент' : 'Пауза', () => togglePlay(slide.id, s.key));
      add('scissors', '', 'Обрезать видео', () => trimMedia(slide.id, s.key));
    }
    el.stageOverlay.appendChild(tools);
  }
}

function updateWarnings(warnings) {
  el.warnings.innerHTML = '';
  if (!warnings.length) {
    const ok = document.createElement('span');
    ok.className = 'ok';
    ok.textContent = 'Всё помещается';
    el.warnings.appendChild(ok);
    return;
  }
  for (const w of warnings) {
    const chip = document.createElement('span');
    chip.className = 'warn';
    chip.innerHTML = iconSvg('warning');
    chip.appendChild(document.createTextNode(w));
    el.warnings.appendChild(chip);
  }
  const slide = currentSlide();
  if (slide && KINDS[slide.kind].tune && warnings.some(isTextWarning)) {
    const fit = document.createElement('button');
    fit.type = 'button';
    fit.className = 'btn btn-outline btn-sm';
    fit.innerHTML = iconSvg('magic-wand') + '<span>Уместить</span>';
    fit.title = 'Уменьшить кегль, пока текст не поместится';
    fit.addEventListener('click', autoFit);
    el.warnings.appendChild(fit);
  }
}

/* Предупреждения про текст (а не про фото) — их лечит «Уместить». */
function isTextWarning(w) { return !/мыльно|Ошибка/.test(w); }

/* Уменьшает кегль всех ролей слайда шагами по 3%, пока предупреждения о тексте не исчезнут (не ниже 70%). */
function autoFit() {
  const slide = currentSlide();
  const def = KINDS[slide.kind];
  if (!def.tune) return;
  const d = state.draft;
  const tpl = templateOf(d);
  const textIssue = ws => ws.filter(isTextWarning);
  pushUndo();
  const roles = Object.keys(def.tune);
  slide.tune = slide.tune || {};
  let size = Math.min(...roles.map(r => (slide.tune[r] && slide.tune[r].size) || 100));
  let ok = !textIssue(checkSlide(slide, state.current, d.slides, tpl)).length;
  while (!ok && size > 70) {
    size = Math.max(70, size - 3);
    for (const r of roles) slide.tune[r] = Object.assign({ lh: 100 }, slide.tune[r], { size });
    ok = !textIssue(checkSlide(slide, state.current, d.slides, tpl)).length;
  }
  buildTune();
  changed();
  say(ok ? `Уместилось: кегль ${size}%` : 'Даже при 70% не помещается — сократи текст');
}

/* -------------------------------------- перетаскивание и масштаб фото на сцене */

function canvasPoint(e) {
  const r = el.stageCanvas.getBoundingClientRect();
  const k = state.stage ? state.stage.k : 1;
  return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k };
}

/* Рамка под точкой: самая маленькая из подходящих (аватар поверх фона). */
function slotAt(p) {
  if (!state.stage) return null;
  let best = null;
  for (const s of state.stage.slots) {
    if (p.x < s.x || p.y < s.y || p.x > s.x + s.w || p.y > s.y + s.h) continue;
    if (!best || s.w * s.h < best.w * best.h) best = s;
  }
  return best;
}

const pointers = new Map();
let drag = null;   // { slot, m, start: {x, y}, moved, pinch }

function panBy(slot, m, dx, dy) {
  const g = mediaGeometry(m, slot.w, slot.h, slot.opts.fit);
  if (!g) return;
  if (g.dw - slot.w > 0.5) m.panX = clamp((m.panX || 0) + 2 * dx / (g.dw - slot.w), -1, 1);
  if (g.dh - slot.h > 0.5) m.panY = clamp((m.panY || 0) + 2 * dy / (g.dh - slot.h), -1, 1);
}

function setZoom(m, zoom) {
  m.zoom = clamp(zoom, ZOOM_MIN, ZOOM_MAX);
  const slide = currentSlide();
  const input = el.form.querySelector(`[data-zoom-for="${slide.id}:${state.focusMedia && state.focusMedia.key}"]`);
  if (input) { input.value = Math.round(m.zoom * 100); input.nextElementSibling.value = Math.round(m.zoom * 100) + '%'; }
}

function focusMediaSlot(key) {
  const slide = currentSlide();
  state.focusMedia = { slideId: slide.id, key };
  el.form.querySelectorAll('.field[data-media-key]').forEach(f => f.classList.toggle('focus-media', f.dataset.mediaKey === key));
}

function wireStage() {
  const cv = el.stageCanvas;
  cv.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const slide = currentSlide();
    if (pointers.size === 2 && drag && drag.m) {
      const [a, b] = [...pointers.values()];
      drag.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: drag.m.zoom || 1 };
      return;
    }
    const p = canvasPoint(e);
    const slot = slotAt(p);
    if (!slot) { drag = null; return; }
    const m = mediaOf(slide.id, slot.key);
    drag = { slot, m, last: p, start: p, moved: false, undo: false };
    cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener('pointermove', e => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const p = canvasPoint(e);
    if (!drag) {
      const s = slotAt(p);
      cv.style.cursor = !s ? 'default' : (mediaOf(currentSlide().id, s.key) ? 'grab' : 'pointer');
      return;
    }
    if (!drag.m) return;
    if (drag.pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (!drag.undo) { pushUndo('zoom'); drag.undo = true; }
      setZoom(drag.m, drag.pinch.zoom * dist / drag.pinch.dist);
      drag.moved = true;
      changed();
      return;
    }
    const dx = p.x - drag.last.x, dy = p.y - drag.last.y;
    if (!drag.moved && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) < 4 / state.stage.k) return;
    if (!drag.undo) { pushUndo('pan'); drag.undo = true; }
    drag.moved = true;
    cv.style.cursor = 'grabbing';
    panBy(drag.slot, drag.m, dx, dy);
    drag.last = p;
    changed();
  });
  const end = e => {
    pointers.delete(e.pointerId);
    if (!drag) return;
    if (pointers.size > 0) { drag.pinch = null; return; }
    const { slot, m, moved } = drag;
    drag = null;
    cv.style.cursor = m ? 'grab' : 'pointer';
    if (moved) return;
    if (!m) pickFile(currentSlide().id, slot.key);
    else { focusMediaSlot(slot.key); updateOverlay(); }
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);

  cv.addEventListener('wheel', e => {
    const slot = slotAt(canvasPoint(e));
    const m = slot && mediaOf(currentSlide().id, slot.key);
    if (!m) return;
    e.preventDefault();
    pushUndo('zoom');
    if (!state.focusMedia || state.focusMedia.key !== slot.key) focusMediaSlot(slot.key);
    setZoom(m, (m.zoom || 1) * Math.exp(-e.deltaY * 0.0015));
    changed();
  }, { passive: false });

  // перетаскивание файла на сцену — в рамку под курсором или в первую рамку слайда
  const inner = el.stageInner;
  el.stage.addEventListener('dragover', e => {
    if (![...e.dataTransfer.types].includes('Files')) return;
    e.preventDefault();
    inner.classList.add('drop');
  });
  el.stage.addEventListener('dragleave', e => { if (!el.stage.contains(e.relatedTarget)) inner.classList.remove('drop'); });
  el.stage.addEventListener('drop', e => {
    inner.classList.remove('drop');
    const file = [...e.dataTransfer.files].find(isMediaFile);
    if (!file) return;
    e.preventDefault();
    const slot = slotAt(canvasPoint(e));
    const key = slot ? slot.key : firstMediaKey(currentSlide());
    if (key) setMedia(currentSlide().id, key, file);
    else say('На этом слайде нет места для фото');
  });

  if (window.ResizeObserver) new ResizeObserver(() => renderStage()).observe(el.stage);
  else window.addEventListener('resize', () => renderStage());
}

function firstMediaKey(slide, onlyEmpty = false) {
  const fields = KINDS[slide.kind].fields.filter(f => f.type === 'media');
  const pick = fields.find(f => !mediaOf(slide.id, f.key)) || (onlyEmpty ? null : fields[0]);
  return pick ? pick.key : null;
}

/* ================================================================ форма */

function buildForm() {
  const slide = currentSlide();
  if (!slide) return;
  const def = KINDS[slide.kind];
  const n = state.draft.slides.length;
  el.formEyebrow.textContent = `Слайд ${state.current + 1} из ${n} · ${FORMATS[def.format].label}`;
  el.formTitle.textContent = def.name;
  el.form.innerHTML = '';
  for (const f of def.fields) {
    if (f.showIf && !f.showIf(slide.data)) continue;
    el.form.appendChild(fieldNode(slide, f));
  }
  buildLook();
  buildTune();
}

/* Пересобирает форму, не теряя прокрутку — когда выбор меняет набор полей (число спикеров). */
function rebuildFormKeepScroll() {
  const panel = el.form.parentElement;
  const top = panel.scrollTop;
  buildForm();
  panel.scrollTop = top;
}

function fieldWrap(f, labelFor) {
  const wrap = document.createElement('div');
  wrap.className = 'field';
  const label = document.createElement(labelFor ? 'label' : 'span');
  label.className = labelFor ? '' : 'flabel';
  if (labelFor) label.htmlFor = labelFor;
  label.textContent = f.label;
  wrap.appendChild(label);
  return wrap;
}
function addHint(wrap, text) {
  if (!text) return;
  const h = document.createElement('span');
  h.className = 'hint';
  h.textContent = text;
  wrap.appendChild(h);
}

function autoGrow(ta) {
  ta.style.height = 'auto';
  ta.style.height = Math.min(320, ta.scrollHeight + 2) + 'px';
}

function textInput(slide, value, multiline, onValue, tag) {
  const input = document.createElement(multiline ? 'textarea' : 'input');
  if (!multiline) input.type = 'text';
  input.value = value ?? '';
  input.spellcheck = true;
  if (multiline) {
    input.rows = 2;
    requestAnimationFrame(() => autoGrow(input));
  }
  input.addEventListener('input', () => {
    pushUndo(tag);
    onValue(input.value);
    if (multiline) autoGrow(input);
    changed();
  });
  return input;
}

/* Цвет образца фона: фоны постов, палитра обложки Telegram, «По рубрике» — цвет рубрики. */
function swatchColor(value, d) {
  if (SURFACES[value]) return SURFACES[value].bg;
  if (TG_BG[value]) return TG_BG[value];
  return tgTheme(d.rubric || 'news', 'auto').bg;
}

function fieldNode(slide, f) {
  const d = slide.data;
  const id = `f-${slide.id}-${f.key}`;
  const tag = `field:${slide.id}:${f.key}`;
  let wrap;
  switch (f.type) {
    case 'text':
    case 'textarea': {
      wrap = fieldWrap(f, id);
      const input = textInput(slide, d[f.key], f.type === 'textarea', v => { d[f.key] = v; }, tag);
      input.id = id;
      if (f.sample && state.draft.mode === 'empty') input.placeholder = String(f.sample).split('\n')[0];
      wrap.appendChild(input);
      addHint(wrap, f.hint);
      break;
    }
    case 'select': {
      wrap = fieldWrap(f, f.key === 'bg' ? null : id);
      if (f.key === 'bg') {
        const row = document.createElement('div');
        row.className = 'swatches';
        for (const [value, name] of f.options) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'swatch' + (d[f.key] === value ? ' on' : '');
          b.innerHTML = `<i style="background:${swatchColor(value, d)}"></i>${name}`;
          b.addEventListener('click', () => {
            pushUndo();
            d[f.key] = value;
            row.querySelectorAll('.swatch').forEach(x => x.classList.toggle('on', x === b));
            changed();
          });
          row.appendChild(b);
        }
        wrap.appendChild(row);
      } else {
        const sel = document.createElement('select');
        sel.id = id;
        for (const [value, name] of f.options) sel.add(new Option(name, value, false, d[f.key] === value));
        sel.addEventListener('change', () => {
          pushUndo();
          d[f.key] = sel.value;
          if (f.rebuild) rebuildFormKeepScroll();
          changed();
        });
        wrap.appendChild(sel);
      }
      addHint(wrap, f.hint);
      break;
    }
    case 'toggle': {
      wrap = document.createElement('div');
      wrap.className = 'field';
      const label = document.createElement('label');
      label.className = 'toggle';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = d[f.key] !== false && Boolean(d[f.key]);
      cb.addEventListener('change', () => { pushUndo(); d[f.key] = cb.checked; changed(); });
      label.append(cb, document.createTextNode(f.label));
      wrap.appendChild(label);
      addHint(wrap, f.hint);
      break;
    }
    case 'flag': {
      wrap = fieldWrap(f, id);
      const row = document.createElement('div');
      row.className = 'flag-row';
      const img = document.createElement('img');
      img.alt = '';
      const sel = document.createElement('select');
      sel.id = id;
      if (f.optional) sel.add(new Option('— без флага —', ''));
      for (const [code, name] of COUNTRIES) sel.add(new Option(name, code, false, d[f.key] === code));
      if (f.optional && !d[f.key]) sel.value = '';
      const sync = () => { img.src = sel.value ? FLAGS[sel.value] : ''; img.style.visibility = sel.value ? 'visible' : 'hidden'; };
      sel.addEventListener('change', () => { pushUndo(); d[f.key] = sel.value; sync(); changed(); });
      sync();
      row.append(img, sel);
      wrap.appendChild(row);
      addHint(wrap, f.hint);
      break;
    }
    case 'flags': {
      wrap = fieldWrap(f, id);
      const list = Array.isArray(d[f.key]) ? d[f.key] : (d[f.key] = []);
      const row = document.createElement('div');
      row.className = 'flag-chips';
      const names = Object.fromEntries(COUNTRIES);
      const rebuild = () => { wrap.replaceWith(fieldNode(slide, f)); changed(); };
      list.forEach((code, i) => {
        const chip = document.createElement('span');
        chip.className = 'flag-chip';
        chip.innerHTML = `<img src="${FLAGS[code] || ''}" alt="">`;
        chip.appendChild(document.createTextNode(names[code] || code));
        const x = btn('x', 'Убрать флаг', 'icon-btn sm');
        x.addEventListener('click', () => { pushUndo(); list.splice(i, 1); rebuild(); });
        chip.appendChild(x);
        row.appendChild(chip);
      });
      if (list.length < (f.max || 3)) {
        const sel = document.createElement('select');
        sel.id = id;
        sel.className = 'flag-add';
        sel.add(new Option(list.length ? '+ Ещё страна' : '+ Добавить страну', ''));
        for (const [code, name] of COUNTRIES) if (!list.includes(code)) sel.add(new Option(name, code));
        sel.addEventListener('change', () => {
          if (!sel.value) return;
          pushUndo();
          list.push(sel.value);
          rebuild();
        });
        row.appendChild(sel);
      }
      wrap.appendChild(row);
      addHint(wrap, f.hint);
      break;
    }
    case 'icon': {
      wrap = fieldWrap(f);
      const grid = document.createElement('div');
      grid.className = 'icon-grid';
      for (const [name, title] of f.options) {
        const b = document.createElement('button');
        b.type = 'button';
        b.title = title;
        b.setAttribute('aria-label', title);
        b.className = d[f.key] === name ? 'on' : '';
        b.innerHTML = glyphSvg(name);
        b.addEventListener('click', () => {
          pushUndo();
          d[f.key] = name;
          grid.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
          changed();
        });
        grid.appendChild(b);
      }
      wrap.appendChild(grid);
      break;
    }
    case 'media':
      wrap = mediaField(slide, f);
      break;
    case 'list':
      wrap = listField(slide, f);
      break;
    default:
      wrap = document.createElement('div');
  }
  return wrap;
}

function mediaField(slide, f) {
  const wrap = fieldWrap(f);
  wrap.dataset.mediaKey = f.key;
  if (state.focusMedia && state.focusMedia.slideId === slide.id && state.focusMedia.key === f.key) wrap.classList.add('focus-media');
  const m = mediaOf(slide.id, f.key);
  const box = document.createElement('div');
  box.className = 'media-box';
  const thumb = document.createElement('div');
  thumb.className = 'mthumb';
  if (m) {
    if (m.isVideo) {
      const c = document.createElement('canvas');
      const [vw, vh] = mediaSize(m.el);
      c.width = 144; c.height = 144;
      try {
        const s = Math.max(144 / vw, 144 / vh);
        c.getContext('2d').drawImage(m.el, (144 - vw * s) / 2, (144 - vh * s) / 2, vw * s, vh * s);
      } catch { /* кадр не готов — останется штриховка */ }
      thumb.appendChild(c);
    } else {
      const img = document.createElement('img');
      img.src = m.el.src;
      img.alt = '';
      if (f.fit === 'contain') img.style.objectFit = 'contain';
      thumb.appendChild(img);
    }
  }
  const body = document.createElement('div');
  body.className = 'mbody';
  const name = document.createElement('span');
  name.className = 'mname';
  name.textContent = m ? m.name : (f.hint || (f.video ? 'Фото или видео' : 'Фото'));
  if (!m) name.style.whiteSpace = 'normal';
  const actions = document.createElement('div');
  actions.className = 'mactions';
  const up = document.createElement('button');
  up.type = 'button';
  up.className = 'btn btn-primary btn-sm';
  up.innerHTML = iconSvg('upload-simple') + `<span>${m ? 'Заменить' : 'Загрузить'}</span>`;
  up.addEventListener('click', () => pickFile(slide.id, f.key));
  actions.appendChild(up);
  if (m) {
    if (m.isVideo) {
      const tr = document.createElement('button');
      tr.type = 'button';
      tr.className = 'btn btn-ghost btn-sm';
      tr.innerHTML = iconSvg('scissors') + '<span>Обрезать</span>';
      tr.addEventListener('click', () => trimMedia(slide.id, f.key));
      actions.appendChild(tr);
    }
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'btn btn-ghost btn-sm';
    rm.innerHTML = iconSvg('x') + '<span>Убрать</span>';
    rm.addEventListener('click', () => removeMedia(slide.id, f.key));
    actions.appendChild(rm);
  }
  body.append(name, actions);
  box.append(thumb, body);
  wrap.appendChild(box);

  if (m) {
    const row = document.createElement('div');
    row.className = 'range-row';
    row.innerHTML = '<span>Масштаб</span>';
    const range = document.createElement('input');
    range.type = 'range';
    range.min = ZOOM_MIN * 100; range.max = ZOOM_MAX * 100; range.step = 1;
    range.value = Math.round((m.zoom || 1) * 100);
    range.dataset.zoomFor = `${slide.id}:${f.key}`;
    const out = document.createElement('output');
    out.value = range.value + '%';
    range.addEventListener('input', () => {
      pushUndo('zoom-range');
      m.zoom = Number(range.value) / 100;
      out.value = range.value + '%';
      changed();
    });
    row.append(range, out);
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'btn btn-ghost btn-sm';
    reset.textContent = 'Сбросить кадр';
    reset.addEventListener('click', () => {
      pushUndo();
      m.zoom = 1; m.panX = 0; m.panY = 0;
      range.value = 100; out.value = '100%';
      changed();
    });
    wrap.append(row, reset);
    reset.style.alignSelf = 'flex-start';
    addHint(wrap, 'На превью: перетаскивай кадр, колесо мыши или щипок — масштаб');
  }

  box.addEventListener('dragover', e => {
    if (![...e.dataTransfer.types].includes('Files')) return;
    e.preventDefault();
    box.classList.add('drop');
  });
  box.addEventListener('dragleave', () => box.classList.remove('drop'));
  box.addEventListener('drop', e => {
    box.classList.remove('drop');
    const file = [...e.dataTransfer.files].find(isMediaFile);
    if (!file) return;
    e.preventDefault();
    setMedia(slide.id, f.key, file);
  });
  return wrap;
}

function listField(slide, f) {
  const wrap = fieldWrap(f);
  addHint(wrap, f.hint);
  const list = document.createElement('div');
  list.className = 'list';
  const rows = slide.data[f.key] || (slide.data[f.key] = []);
  const texts = f.item.filter(s => s.type === 'text');
  const inline = texts.length > 1 && texts.length <= 3 && !f.item.some(s => s.type === 'textarea');
  const rebuild = () => {
    const fresh = listField(slide, f);
    wrap.replaceWith(fresh);
    changed();
  };
  rows.forEach((row, i) => {
    const r = document.createElement('div');
    r.className = 'list-row' + (f.item.length === 1 ? ' single' : '');
    const cells = document.createElement('div');
    cells.className = 'cells' + (inline ? ' inline' : '');
    if (inline) cells.style.setProperty('--cols', texts.length);
    for (const sub of f.item) {
      if (sub.type === 'media') {
        cells.appendChild(listMediaCell(slide, `${f.key}.${i}.${sub.key}`, sub));
        continue;
      }
      if (sub.type === 'toggle') {
        const label = document.createElement('label');
        label.className = 'toggle';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = Boolean(row[sub.key]);
        cb.addEventListener('change', () => { pushUndo(); row[sub.key] = cb.checked; changed(); });
        label.append(cb, document.createTextNode(sub.label));
        cells.appendChild(label);
        continue;
      }
      const input = textInput(slide, row[sub.key], sub.type === 'textarea', v => { row[sub.key] = v; }, `list:${slide.id}:${f.key}:${i}:${sub.key}`);
      input.placeholder = sub.label;
      input.setAttribute('aria-label', `${sub.label} ${i + 1}`);
      cells.appendChild(input);
    }
    const tools = document.createElement('div');
    tools.className = 'row-tools';
    const bUp = btn('caret-up', 'Выше');
    const bDown = btn('caret-down', 'Ниже');
    const bDel = btn('x', 'Удалить строку');
    bUp.disabled = i === 0;
    bDown.disabled = i === rows.length - 1;
    bDel.disabled = rows.length <= (f.min || 0);
    const order = () => rows.map((_, k) => k);
    bUp.addEventListener('click', () => {
      pushUndo();
      const o = order(); o.splice(i - 1, 0, o.splice(i, 1)[0]);
      rows.splice(i - 1, 0, rows.splice(i, 1)[0]);
      remapListMedia(slide.id, f.key, o);
      rebuild();
    });
    bDown.addEventListener('click', () => {
      pushUndo();
      const o = order(); o.splice(i + 1, 0, o.splice(i, 1)[0]);
      rows.splice(i + 1, 0, rows.splice(i, 1)[0]);
      remapListMedia(slide.id, f.key, o);
      rebuild();
    });
    bDel.addEventListener('click', () => {
      pushUndo();
      const o = order(); o.splice(i, 1);
      rows.splice(i, 1);
      remapListMedia(slide.id, f.key, o);
      rebuild();
    });
    if ((f.max || 99) > 1 && (f.min || 0) !== f.max) tools.append(bUp, bDown, bDel);
    else tools.append(bUp, bDown);
    r.append(cells, tools);
    list.appendChild(r);
  });
  wrap.appendChild(list);
  if (f.min !== f.max) {
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'btn btn-ghost btn-sm list-add';
    add.innerHTML = iconSvg('plus') + '<span>Добавить</span>';
    add.disabled = rows.length >= (f.max || 99);
    if (add.disabled) add.title = `Не больше ${f.max}`;
    add.addEventListener('click', () => {
      pushUndo();
      const item = {};
      for (const sub of f.item) if (sub.type !== 'media') item[sub.key] = sub.type === 'toggle' ? false : '';
      rows.push(item);
      rebuild();
      requestAnimationFrame(() => {
        const inputs = el.form.querySelectorAll(`[aria-label^="${f.item.find(s => s.type !== 'toggle').label} ${rows.length}"]`);
        if (inputs[0]) inputs[0].focus();
      });
    });
    wrap.appendChild(add);
  }
  return wrap;
}

/* Кнопка-миниатюра для фото внутри строки списка (логотип приложения в подборке). */
function listMediaCell(slide, key, sub) {
  const box = document.createElement('div');
  box.className = 'list-media';
  const m = mediaOf(slide.id, key);
  const pick = document.createElement('button');
  pick.type = 'button';
  pick.className = 'lm-thumb';
  pick.title = m ? 'Заменить' : `${sub.label}: загрузить`;
  if (m && !m.isVideo) pick.innerHTML = `<img src="${m.el.src}" alt="">`;
  else pick.innerHTML = iconSvg('image');
  pick.addEventListener('click', () => pickFile(slide.id, key));
  box.appendChild(pick);
  const label = document.createElement('span');
  label.className = 'lm-label';
  label.textContent = m ? sub.label : `${sub.label} — по желанию`;
  box.appendChild(label);
  if (m) {
    const rm = btn('x', 'Убрать', 'icon-btn sm');
    rm.addEventListener('click', () => removeMedia(slide.id, key));
    box.appendChild(rm);
  }
  box.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
  box.addEventListener('drop', e => {
    const file = [...e.dataTransfer.files].find(isMediaFile);
    if (!file) return;
    e.preventDefault();
    setMedia(slide.id, key, file);
  });
  return box;
}

/* Фото строк списка привязаны к номеру строки — при перестановке и удалении переносим их вслед за строками. */
function remapListMedia(slideId, listKey, order) {
  const byKey = state.media[slideId];
  if (!byKey) return;
  const moved = {};
  for (const [k, m] of Object.entries(byKey)) {
    const parts = k.split('.');
    if (parts.length === 3 && parts[0] === listKey) { moved[k] = m; delete byKey[k]; }
  }
  order.forEach((oldIdx, newIdx) => {
    for (const [k, m] of Object.entries(moved)) {
      const [, i, sub] = k.split('.');
      if (Number(i) === oldIdx) byKey[`${listKey}.${newIdx}.${sub}`] = m;
    }
  });
}

/* --------------------------------------------------------- коллаборация */

function logoTileImg(logo) {
  return `<img src="${logo.url}" alt="">`;
}

function toggleCollab(id) {
  const c = state.draft.collab;
  const has = c.ids.includes(id);
  if (!has && c.ids.length >= COLLAB_MAX) { say(`По брендбуку — не больше ${COLLAB_MAX} партнёров рядом с логотипом`); return; }
  pushUndo();
  c.ids = has ? c.ids.filter(x => x !== id) : c.ids.concat(id);
  buildCollab();
  changed();
}

function buildCollab() {
  if (!state.draft) return;
  const c = state.draft.collab;
  el.collab.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'collab-head';
  head.innerHTML = `${iconSvg('handshake')}<div><b>Коллаборация</b><span>Логотипы партнёров встанут рядом с логотипом edubridge на всех слайдах</span></div>`;
  el.collab.appendChild(head);

  const chips = document.createElement('div');
  chips.className = 'logo-chips';
  for (const id of c.ids) {
    const logo = LOGOS.get(id);
    if (!logo) continue;
    const chip = document.createElement('span');
    chip.className = 'logo-chip';
    chip.innerHTML = `<span class="lc-img">${logoTileImg(logo)}</span>`;
    chip.appendChild(document.createTextNode(logo.name));
    const x = btn('x', 'Убрать партнёра', 'icon-btn sm');
    x.addEventListener('click', () => toggleCollab(id));
    chip.appendChild(x);
    chips.appendChild(chip);
  }
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'btn btn-outline btn-sm';
  add.innerHTML = iconSvg(state.collabOpen ? 'caret-up' : 'plus') + `<span>${state.collabOpen ? 'Свернуть' : (c.ids.length ? 'Партнёры' : 'Добавить партнёра')}</span>`;
  add.addEventListener('click', () => { state.collabOpen = !state.collabOpen; buildCollab(); });
  chips.appendChild(add);
  el.collab.appendChild(chips);

  if (state.collabOpen) {
    const grid = document.createElement('div');
    grid.className = 'logo-grid';
    for (const logo of LOGOS.values()) {
      const t = document.createElement('div');
      t.className = 'logo-tile' + (c.ids.includes(logo.id) ? ' on' : '');
      const b = document.createElement('button');
      b.type = 'button';
      b.title = logo.name;
      b.innerHTML = `<span class="lt-img">${logoTileImg(logo)}</span><span class="lt-name"></span>`;
      b.querySelector('.lt-name').textContent = logo.name;
      b.addEventListener('click', () => toggleCollab(logo.id));
      t.appendChild(b);
      if (!logo.lib) {
        const del = btn('trash', 'Удалить из библиотеки', 'icon-btn sm lt-del');
        del.addEventListener('click', () => {
          if (!confirm(`Удалить логотип «${logo.name}» из библиотеки?`)) return;
          pushUndo();
          deleteUserLogo(logo.id);
          buildCollab();
          changed();
        });
        t.appendChild(del);
      }
      grid.appendChild(t);
    }
    const up = document.createElement('button');
    up.type = 'button';
    up.className = 'logo-tile upload';
    up.innerHTML = `${iconSvg('upload-simple')}<span class="lt-name">Загрузить свой</span>`;
    up.title = 'PNG или SVG на прозрачном фоне';
    up.addEventListener('click', () => { el.logoInput.value = ''; el.logoInput.click(); });
    grid.appendChild(up);
    el.collab.appendChild(grid);
    const note = document.createElement('p');
    note.className = 'hint';
    note.textContent = 'Свои логотипы — PNG или SVG на прозрачном фоне. Они сохраняются в этом браузере и доступны во всех материалах.';
    el.collab.appendChild(note);
  }

  if (c.ids.length) {
    const label = document.createElement('label');
    label.className = 'toggle';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = c.mono !== false;
    cb.addEventListener('change', () => { pushUndo(); c.mono = cb.checked; changed(); });
    label.append(cb, document.createTextNode('Оба логотипа в монохроме — по брендбуку'));
    el.collab.appendChild(label);
  }
}

/* ------------------------------------------------ текст поста → слайды */

function openImport() {
  const tpl = state.draft && templateOf(state.draft);
  if (!tpl || !tpl.importer) return;
  el.importHint.textContent = tpl.importHint || '';
  el.importText.value = '';
  el.importModal.hidden = false;
  el.importText.focus();
}

function doImport() {
  const tpl = templateOf(state.draft);
  const specs = tpl.importer(el.importText.value);
  if (!specs || specs.filter(s => s.kind === 'resGroup').length < 1) {
    say('Не нашёл ни одного пункта «Название — описание». Проверь, что пункты отделены тире');
    return;
  }
  pushUndo();
  stopAllPreviews();
  state.draft.slides = specs.map(sp => ({ id: uid(), kind: sp.kind, data: sampleData(sp.kind, sp.data), tune: {} }));
  state.media = {};
  state.current = 0;
  el.importModal.hidden = true;
  buildSlidesList();
  buildForm();
  changed();
  say(`Готово: ${slideCountText(state.draft.slides.length)}. Проверь категории и добавь логотипы приложений, если нужно`);
}

/* -------------------------------------------- форматирование текста */

/*
 * Панель над полем ввода: выдели слова и нажми кнопку — вокруг встанут
 * значки разметки (*акцент*, **жирный**, ==маркер==, {coral}цвет{/}).
 * Панель одна на всю форму и встаёт над тем полем, где курсор.
 */
const FMT_COLORS = [['blue', 'Bridge Blue', '#0A34F5'], ['lime', 'Lime', '#C8F169'], ['coral', 'Coral', '#FF5A36'],
  ['sky', 'Sky', '#9DB0FF'], ['ink', 'Ink', '#121418'], ['white', 'Белый', '#FFFFFF']];
let fmtTarget = null;

function fmtEligible(node) {
  return Boolean(node && node.closest && node.closest('#form') &&
    (node.tagName === 'TEXTAREA' || (node.tagName === 'INPUT' && node.type === 'text')));
}

function buildFmtBar() {
  const bar = el.fmtBar;
  bar.innerHTML = '';
  const btn = (label, title, onClick, cls = '') => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.innerHTML = label;
    b.title = title;
    // кнопка не забирает фокус — выделение в поле остаётся
    b.addEventListener('mousedown', e => e.preventDefault());
    b.addEventListener('click', onClick);
    bar.appendChild(b);
    return b;
  };
  btn('<span class="fmt-acc">А</span> Акцент', 'Акцент цветом по брендбуку: Lime на тёмном, синий на светлом', () => fmtWrap('*', '*'));
  btn('<b>Ж</b>', 'Жирный (⌘B)', () => fmtWrap('**', '**'));
  btn('<span class="fmt-mark">М</span>', 'Маркер: слово на подложке Lime', () => fmtWrap('==', '=='));
  const colorBtn = btn('<span class="fmt-dot"></span>Цвет', 'Цвет из палитры брендбука', () => { colors.hidden = !colors.hidden; });
  colorBtn.setAttribute('aria-haspopup', 'true');
  btn('Сбросить', 'Убрать форматирование из выделения (или из всего поля)', fmtClear, 'fmt-clear');
  const colors = document.createElement('div');
  colors.className = 'fmt-colors';
  colors.hidden = true;
  for (const [key, name, hex] of FMT_COLORS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.title = name;
    b.innerHTML = `<i style="background:${hex}"></i>`;
    b.addEventListener('mousedown', e => e.preventDefault());
    b.addEventListener('click', () => { colors.hidden = true; fmtWrap(`{${key}}`, '{/}', true); });
    colors.appendChild(b);
  }
  bar.appendChild(colors);
}

function showFmtBar(input) {
  fmtTarget = input;
  const bar = el.fmtBar;
  const panel = el.form.closest('.form-panel');
  bar.hidden = false;
  bar.querySelector('.fmt-colors').hidden = true;
  const pr = panel.getBoundingClientRect();
  const ir = input.getBoundingClientRect();
  let top = ir.top - pr.top + panel.scrollTop - bar.offsetHeight - 6;
  if (top < panel.scrollTop + 4) top = ir.bottom - pr.top + panel.scrollTop + 6;
  bar.style.top = top + 'px';
  bar.style.left = Math.max(8, ir.left - pr.left) + 'px';
}

function hideFmtBar() {
  el.fmtBar.hidden = true;
  fmtTarget = null;
}

/* Применяет правку к полю и сообщает форме, как будто это ввод с клавиатуры. */
function fmtApply(input, value, selStart, selEnd) {
  input.value = value;
  input.setSelectionRange(selStart, selEnd);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.focus();
}

function fmtSelection(input) {
  const v = input.value;
  let s = input.selectionStart, e = input.selectionEnd;
  if (s === e) {
    // без выделения — слово под курсором
    s = v.slice(0, s).search(/\S*$/);
    e = e + v.slice(e).match(/^\S*/)[0].length;
  }
  while (s < e && /\s/.test(v[s])) s++;
  while (e > s && /\s/.test(v[e - 1])) e--;
  return [s, e];
}

function fmtWrap(open, close, anyColor = false) {
  const input = fmtTarget;
  if (!input) return;
  const v = input.value;
  const [s, e] = fmtSelection(input);
  if (s === e) { say('Выдели слова, которые нужно оформить'); return; }
  const before = v.slice(0, s), sel = v.slice(s, e), after = v.slice(e);
  // уже оформлено так же — снимаем
  const openRe = anyColor ? /\{[a-z]+\}$/ : null;
  const wrappedOpen = anyColor ? (before.match(openRe) || [''])[0] : (before.endsWith(open) && !(open === '*' && before.endsWith('**')) ? open : '');
  if (wrappedOpen && after.startsWith(close) && !(close === '*' && after.startsWith('**') && !before.endsWith('***'))) {
    const nb = before.slice(0, before.length - wrappedOpen.length);
    const na = after.slice(close.length);
    if (!anyColor || wrappedOpen === open) {
      fmtApply(input, nb + sel + na, nb.length, nb.length + sel.length);
      return;
    }
    // другой цвет — меняем цвет
    fmtApply(input, nb + open + sel + close + na, nb.length + open.length, nb.length + open.length + sel.length);
    return;
  }
  // разметка работает внутри абзаца — каждую строку выделения оформляем отдельно
  const wrapped = sel.split('\n').map(line => (line.trim() ? line.replace(/^(\s*)(.*?)(\s*)$/, `$1${open}$2${close}$3`) : line)).join('\n');
  fmtApply(input, before + wrapped + after, s, s + wrapped.length);
}

function fmtClear() {
  const input = fmtTarget;
  if (!input) return;
  const v = input.value;
  let s = input.selectionStart, e = input.selectionEnd;
  if (s === e) { s = 0; e = v.length; }
  // захватываем значки вплотную к выделению, чтобы не остались «осиротевшие»
  while (s > 0 && /[*={}a-z/]/.test(v[s - 1]) && /(\*|=|\{[a-z/]*\}?)$/.test(v.slice(0, s))) s--;
  while (e < v.length && /[*={}a-z/]/.test(v[e]) && /^(\*|=|\{?[a-z/]*\})/.test(v.slice(e))) e++;
  const cleaned = v.slice(s, e).replace(RICH_TOKEN, '');
  fmtApply(input, v.slice(0, s) + cleaned + v.slice(e), s, s + cleaned.length);
}

/* ------------------------------------------------------------ оформление */

/* Элементы дизайна, которые можно скрыть (шаблон отмечает их через env.show). */
const LOOK_ELEMENTS = [
  ['sub', 'Подзаголовок'], ['counter', 'Счётчик и прогресс'], ['meta', 'Подписи: дата, источник, ник'],
  ['decor', 'Декор: дуги и узоры'], ['cta', 'Кнопка'], ['avatar', 'Аватар'], ['hero', 'Имя и вуз'],
  ['season', 'Новогодний декор'],
];
const LOGO_CHOICES = [['auto', 'По макету'], ['none', 'Скрыть'], ['free', 'В свободный угол'], ['tl', '↖'], ['tr', '↗'], ['bl', '↙'], ['br', '↘']];
let lookScratch = null;

/* Какие элементы есть на слайде: рисуем его в холст 1×1 и смотрим, что отметил шаблон. */
function slideElements(slide) {
  if (!lookScratch) { lookScratch = document.createElement('canvas'); lookScratch.width = lookScratch.height = 1; }
  const ctx = lookScratch.getContext('2d', { willReadFrequently: true });
  const res = renderSlide(ctx, slide, state.current, state.draft.slides, templateOf(state.draft), { media: state.media[slide.id] || {} });
  return res;
}

function lookSig(res) { return res.elements.slice().sort().join(',') + (res.builtinLogo ? '+L' : ''); }

function buildLook() {
  const slide = currentSlide();
  const def = KINDS[slide.kind];
  const look = slide.look = slide.look || {};
  const res = slideElements(slide);
  state.lookSig = lookSig(res);
  const has = new Set(res.elements);
  el.look.innerHTML = '';

  const head = document.createElement('div');
  head.className = 'tune-head';
  head.innerHTML = '<h3>Оформление</h3>';
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'btn btn-ghost btn-sm';
  reset.textContent = 'Как в макете';
  reset.addEventListener('click', () => { pushUndo(); slide.look = look.season ? { season: look.season } : {}; buildLook(); changed(); });
  head.appendChild(reset);
  el.look.appendChild(head);

  const set = (key, value) => {
    pushUndo();
    if (value === undefined || value === '' || value === 'auto') delete look[key]; else look[key] = value;
    changed();
  };
  const group = (title, hint) => {
    const g = document.createElement('div');
    g.className = 'look-group';
    g.innerHTML = `<span class="flabel">${title}</span>`;
    el.look.appendChild(g);
    if (hint) addHint(g, hint);
    return g;
  };
  const segmented = (g, options, current, onPick) => {
    const row = document.createElement('div');
    row.className = 'seg look-seg';
    for (const [value, name] of options) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = name;
      b.classList.toggle('on', value === current);
      b.addEventListener('click', () => {
        row.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
        onPick(value);
      });
      row.appendChild(b);
    }
    g.insertBefore(row, g.querySelector('.hint'));
    return row;
  };
  const swatchRow = (g, options, current, color, onPick) => {
    const row = document.createElement('div');
    row.className = 'swatches';
    for (const [value, name] of options) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch' + (value === current ? ' on' : '');
      b.innerHTML = `<i style="${color(value)}"></i>${name}`;
      b.addEventListener('click', () => {
        row.querySelectorAll('.swatch').forEach(x => x.classList.toggle('on', x === b));
        onPick(value);
      });
      row.appendChild(b);
    }
    g.appendChild(row);
  };

  // новогоднее оформление — сразу на всю карусель
  if (templateOf(state.draft).seasons) {
    const g = group('Новогоднее оформление', 'Меняется на всех слайдах сразу. Убрать декор на одном слайде — ниже, в «Показывать»');
    const row = document.createElement('div');
    row.className = 'seg look-seg season-seg';
    g.insertBefore(row, g.querySelector('.hint'));
    seasonSeg(row, SEASONS[look.season] ? look.season : '', id => {
      pushUndo();
      for (const s of state.draft.slides) {
        s.look = s.look || {};
        if (id) s.look.season = id; else delete s.look.season;
      }
      buildLook();
      changed();
    });
  }

  // фон — у обложек, по палитре брендбука
  if (def.bg) {
    const g = group('Фон');
    const opts = [['auto', 'По макету'], ...COVER_BG_CHOICES];
    swatchRow(g, opts, look.bg || 'auto',
      v => `background:${(SURFACES[v === 'auto' ? (SEASONS[look.season] && def.season ? SEASONS[look.season][def.seasonBg || 'quote'] : def.bg) : v]).bg}`,
      v => set('bg', v));
  }

  // логотип: по макету, скрыть или в угол
  {
    const g = group('Логотип edubridge', res.builtinLogo
      ? 'Можно перенести логотип (с партнёрами) в угол: «В свободный угол» сам найдёт место, где он ничего не накроет'
      : 'В этом макете логотипа нет — «В свободный угол» поставит его туда, где пусто, или выбери угол сам');
    const opts = res.builtinLogo ? LOGO_CHOICES : LOGO_CHOICES.filter(([v]) => v !== 'none');
    const row = segmented(g, opts, look.logo || 'auto', v => set('logo', v));
    // слова — первым рядом, стрелки углов — вторым
    row.classList.add('logo-seg', opts.length === 7 ? 'w3' : 'w2');
    row.querySelectorAll('button').forEach((b, i) => b.classList.toggle('word', i < opts.length - 4));
  }

  // расположение и выравнивание текста
  if (has.has('place') || has.has('align')) {
    const full = has.has('place');
    const g = group(full ? 'Расположение текста' : 'Выравнивание текста',
      full ? 'Где стоит текстовый блок и как выровнены строки. Поля и безопасные зоны соблюдаются' : 'Как выровнены строки заголовка и текста');
    const probe = renderSlide(lookScratch.getContext('2d'), Object.assign({}, slide, { look: look.season ? { season: look.season } : {} }), state.current, state.draft.slides, templateOf(state.draft), { media: state.media[slide.id] || {} });
    const cur = (full ? (look.vpos || probe.place[0]) : '') + (look.align || probe.place[probe.place.length - 1]);
    const grid = document.createElement('div');
    grid.className = 'place-grid' + (full ? '' : ' one-row');
    const rows = full ? ['t', 'm', 'b'] : [''];
    const arrows = { tl: '↖', tc: '↑', tr: '↗', ml: '←', mc: '•', mr: '→', bl: '↙', bc: '↓', br: '↘', l: 'По левому краю', c: 'По центру', r: 'По правому краю' };
    for (const r of rows) {
      for (const c of ['l', 'c', 'r']) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = arrows[r + c];
        b.classList.toggle('on', r + c === cur);
        if (r + c === probe.place) b.classList.add('def');
        b.title = r + c === probe.place ? 'Как в макете' : '';
        b.addEventListener('click', () => {
          pushUndo();
          if (full) { if (r === probe.place[0]) delete look.vpos; else look.vpos = r; }
          if (c === probe.place[probe.place.length - 1]) delete look.align; else look.align = c;
          grid.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
          changed();
        });
        grid.appendChild(b);
      }
    }
    g.insertBefore(grid, g.querySelector('.hint'));
  }

  // плашка рубрики
  if (has.has('pill')) {
    const g = group('Плашка');
    const hiddenPill = (look.hide || []).includes('pill');
    const tog = document.createElement('label');
    tog.className = 'check';
    tog.innerHTML = '<input type="checkbox"> Показывать плашку';
    const cb = tog.querySelector('input');
    cb.checked = !hiddenPill;
    cb.addEventListener('change', () => { toggleHidden(slide, 'pill', !cb.checked); buildLook(); });
    g.appendChild(tog);
    if (!hiddenPill) {
      if (!def.fields.some(f => f.key === 'pill')) {
        const input = textInput(slide, look.pillText, false, v => { if (v) look.pillText = v; else delete look.pillText; }, `look:${slide.id}:pill`);
        input.placeholder = 'Текст плашки — как в макете';
        g.appendChild(input);
      }
      swatchRow(g, [['auto', 'По рубрике'], ...PILL_STYLES], look.pillStyle || 'auto', v => {
        if (v === 'auto') return 'background:linear-gradient(135deg,#0A34F5 50%,#C8F169 50%)';
        const st = pillLookStyle(v, false);
        return st.bg ? `background:${st.bg}` : `background:transparent;box-shadow:inset 0 0 0 2px ${st.border}`;
      }, v => set('pillStyle', v));
    }
  }

  // остальные элементы — можно скрыть
  const avail = LOOK_ELEMENTS.filter(([id]) => has.has(id));
  if (avail.length) {
    const g = group('Показывать');
    const box = document.createElement('div');
    box.className = 'look-checks';
    for (const [id, name] of avail) {
      const tog = document.createElement('label');
      tog.className = 'check';
      tog.innerHTML = `<input type="checkbox"> ${name}`;
      const cb = tog.querySelector('input');
      cb.checked = !(look.hide || []).includes(id);
      cb.addEventListener('change', () => toggleHidden(slide, id, !cb.checked));
      box.appendChild(tog);
    }
    g.appendChild(box);
  }

  if (state.draft.slides.length > 1) {
    const all = document.createElement('button');
    all.type = 'button';
    all.className = 'btn btn-outline btn-sm btn-block';
    all.textContent = 'Применить ко всем слайдам';
    all.addEventListener('click', () => {
      pushUndo();
      for (const s of state.draft.slides) if (s !== slide) s.look = clone(slide.look || {});
      changed();
      say('Оформление применено ко всем слайдам');
    });
    el.look.appendChild(all);
  }
}

function toggleHidden(slide, id, hide) {
  pushUndo();
  const look = slide.look = slide.look || {};
  const list = new Set(look.hide || []);
  if (hide) list.add(id); else list.delete(id);
  if (list.size) look.hide = [...list]; else delete look.hide;
  changed();
}

/* ------------------------------------------------------ подстройка кегля */

function buildTune() {
  const slide = currentSlide();
  const def = KINDS[slide.kind];
  el.tune.innerHTML = '';
  const roles = def.tune ? Object.entries(def.tune) : [];
  el.tune.hidden = !roles.length;
  if (!roles.length) return;
  slide.tune = slide.tune || {};
  const head = document.createElement('div');
  head.className = 'tune-head';
  head.innerHTML = '<h3>Подстройка текста</h3>';
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'btn btn-ghost btn-sm';
  reset.textContent = 'Как в брендбуке';
  reset.addEventListener('click', () => { pushUndo(); slide.tune = {}; buildTune(); changed(); });
  head.appendChild(reset);
  el.tune.appendChild(head);
  addHint(el.tune, 'Шрифты, цвета и сетка закреплены брендбуком. Если текст не влезает — уменьши кегль или интерлиньяж, либо нажми «Уместить».');
  el.tune.lastChild.classList.add('hint');
  for (const [role, name] of roles) {
    const box = document.createElement('div');
    box.className = 'tune-role';
    box.innerHTML = `<span class="rname">${name}</span>`;
    const tn = slide.tune[role] || { size: 100, lh: 100 };
    for (const [prop, label, min, max] of [['size', 'Кегль', 60, 130], ['lh', 'Интерлиньяж', 80, 130]]) {
      const row = document.createElement('div');
      row.className = 'range-row';
      row.innerHTML = `<span>${label}</span>`;
      const range = document.createElement('input');
      range.type = 'range';
      range.min = min; range.max = max; range.step = 1;
      range.value = tn[prop] || 100;
      const out = document.createElement('output');
      out.value = range.value + '%';
      range.addEventListener('input', () => {
        pushUndo(`tune:${slide.id}:${role}:${prop}`);
        slide.tune[role] = Object.assign({ size: 100, lh: 100 }, slide.tune[role], { [prop]: Number(range.value) });
        out.value = range.value + '%';
        changed();
      });
      row.append(range, out);
      box.appendChild(row);
    }
    el.tune.appendChild(box);
  }
}

/* ============================================================ фото и видео */

function isVideoFile(file) { return Boolean(file.type) && file.type.startsWith('video/'); }
function isMediaFile(file) { return Boolean(file.type) && (file.type.startsWith('image/') || isVideoFile(file)); }

/* Фото читается через FileReader в data: URL — так canvas не «заражается» чужим источником и экспорт работает. */
function fileToImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('не удалось прочитать изображение'));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error('не удалось прочитать файл'));
    reader.readAsDataURL(file);
  });
}

/* Предпросмотр видео крутится по кругу внутри выбранного фрагмента. */
function wirePreviewLoop(video) {
  video.addEventListener('timeupdate', () => {
    if (!video._previewPlaying) return;
    const end = video.trimEnd ?? video.duration;
    if (isFinite(end) && video.currentTime >= end - 0.02) video.currentTime = video.trimStart || 0;
  });
}

/*
 * Видео — через object URL (не грузится в память строкой base64). Обрезка
 * хранится прямо на элементе: video.trimStart / trimEnd. Звук не глушим —
 * он слышен в предпросмотре и попадает в экспорт.
 */
function fileToVideo(file) {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.playsInline = true;
    video.preload = 'auto';
    let settled = false;
    const finish = (fn, arg) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (fn === reject) URL.revokeObjectURL(video.src);
      fn(arg);
    };
    video.onloadedmetadata = () => {
      video.trimStart = 0;
      video.trimEnd = isFinite(video.duration) ? video.duration : 60;
      video.durationUnknown = !isFinite(video.duration);
    };
    video.onloadeddata = () => finish(resolve, video);
    video.oncanplay = () => finish(resolve, video);
    video.onerror = () => finish(reject, new Error('неподдерживаемый формат или кодек'));
    // HEVC из iPhone в браузерах без его поддержки не присылает ни одного события
    const timer = setTimeout(() => finish(reject, new Error('видео не загружается — возможно, браузер не знает его формат')), 20000);
    wirePreviewLoop(video);
    video.src = URL.createObjectURL(file);
  });
}

function cloneVideo(src) {
  const v = document.createElement('video');
  v.playsInline = true;
  v.preload = 'auto';
  v.src = src.src;
  v.trimStart = src.trimStart;
  v.trimEnd = src.trimEnd;
  v.durationUnknown = src.durationUnknown;
  wirePreviewLoop(v);
  v.addEventListener('loadeddata', () => changed(), { once: true });
  return v;
}

function pickFile(slideId, key) {
  const slide = state.draft.slides.find(s => s.id === slideId);
  const field = fieldForKey(KINDS[slide.kind], key);
  state.pendingFile = { slideId, key };
  el.fileInput.accept = field && field.video ? 'image/*,video/*' : 'image/*';
  el.fileInput.value = '';
  el.fileInput.click();
}

async function setMedia(slideId, key, file) {
  const slide = state.draft && state.draft.slides.find(s => s.id === slideId);
  if (!slide) return;
  const field = fieldForKey(KINDS[slide.kind], key) || {};
  const isVideo = isVideoFile(file);
  if (isVideo && !(field && field.video)) { say('Сюда можно только фото'); return; }
  try {
    const media = isVideo ? await fileToVideo(file) : await fileToImage(file);
    pushUndo();
    const old = state.media[slideId] && state.media[slideId][key];
    if (old && old.isVideo) { old.el._previewPlaying = false; old.el.pause(); }
    (state.media[slideId] || (state.media[slideId] = {}))[key] = {
      el: media, zoom: 1, panX: 0, panY: 0, name: file.name || 'Из буфера обмена', isVideo,
    };
    const idx = state.draft.slides.indexOf(slide);
    if (idx !== state.current) selectSlide(idx);
    state.focusMedia = { slideId, key };
    buildForm();
    changed();
    renderStage();
    const [w, h] = mediaSize(media);
    let msg = isVideo ? 'Видео добавлено' : 'Фото добавлено';
    if (!isVideo && Math.min(w, h) < 1080 && field.fit !== 'contain') msg += ` — ${w}×${h}, по брендбуку нужно от 1080 px по короткой стороне`;
    say(msg);
    if (isVideo) {
      await askVideoTrim(media, {
        label: field.label,
        hint: 'Выбери начало и конец фрагмента — остальное обрежется при экспорте. Поменять можно в любой момент кнопкой с ножницами.',
      });
    }
  } catch (err) {
    say('Не получилось открыть файл: ' + err.message);
  }
}

function removeMedia(slideId, key) {
  const m = state.media[slideId] && state.media[slideId][key];
  if (!m) return;
  pushUndo();
  if (m.isVideo) { m.el._previewPlaying = false; m.el.pause(); }
  delete state.media[slideId][key];
  if (state.focusMedia && state.focusMedia.key === key) state.focusMedia = null;
  buildForm();
  changed();
  renderStage();
  say('Убрано — ⌘Z вернёт');
}

async function pasteMedia(e) {
  if (el.editor.hidden || !state.draft) return;
  if (isTyping(e.target)) return;
  const file = [...(e.clipboardData ? e.clipboardData.files : [])].find(isMediaFile);
  if (!file) return;
  e.preventDefault();
  const slide = currentSlide();
  const key = (state.focusMedia && state.focusMedia.slideId === slide.id && state.focusMedia.key) ||
    firstMediaKey(slide, true) || firstMediaKey(slide);
  if (!key) { say('На этом слайде нет места для фото'); return; }
  setMedia(slide.id, key, file);
}

/* ------------------------------------------------------- предпросмотр видео */

let playRaf = null;
let playLast = 0;
function anyPlaying() {
  for (const byKey of Object.values(state.media)) {
    for (const m of Object.values(byKey)) if (m.isVideo && m.el._previewPlaying && !m.el.paused) return true;
  }
  return false;
}
function ensurePlayLoop() {
  if (playRaf) return;
  const tick = ts => {
    if (!anyPlaying()) { playRaf = null; renderStage(); paintThumbs(); return; }
    if (ts - playLast >= 33) { playLast = ts; renderStage({ canvasOnly: true }); }
    playRaf = requestAnimationFrame(tick);
  };
  playRaf = requestAnimationFrame(tick);
}
function togglePlay(slideId, key) {
  const m = mediaOf(slideId, key);
  if (!m || !m.isVideo) return;
  const v = m.el;
  if (v.paused) {
    const start = v.trimStart || 0;
    const end = v.trimEnd ?? v.duration;
    if (v.currentTime < start || v.currentTime >= end) v.currentTime = start;
    v._previewPlaying = true;
    v.play().then(() => { updateOverlay(); ensurePlayLoop(); }).catch(() => say('Не получилось запустить видео'));
  } else {
    v._previewPlaying = false;
    v.pause();
    updateOverlay();
  }
}
function stopVideosOf(slideId) {
  for (const m of Object.values(state.media[slideId] || {})) {
    if (m.isVideo) { m.el._previewPlaying = false; m.el.pause(); }
  }
}
function stopAllPreviews() {
  for (const id of Object.keys(state.media)) stopVideosOf(id);
}

function formatSeconds(s) {
  s = Math.max(0, Math.round(s));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

async function trimMedia(slideId, key) {
  const m = mediaOf(slideId, key);
  if (!m || !m.isVideo) return;
  stopVideosOf(slideId);
  const slide = state.draft.slides.find(s => s.id === slideId);
  const field = fieldForKey(KINDS[slide.kind], key) || {};
  const before = { s: m.el.trimStart, e: m.el.trimEnd };
  const ok = await askVideoTrim(m.el, { label: field.label });
  if (ok && (before.s !== m.el.trimStart || before.e !== m.el.trimEnd)) say('Фрагмент видео обновлён');
  changed();
  renderStage();
}

/*
 * Окно обрезки видео (перенесено из card-maker). Ползунки и поля сразу
 * пишут в video.trimStart/trimEnd, поэтому «Просмотр» в окне проигрывает
 * ровно то, что уйдёт в экспорт. «Отмена» возвращает исходные значения.
 */
function askVideoTrim(video, opts = {}) {
  return new Promise(resolve => {
    const modal = el.videoTrimModal;
    const body = el.videoTrimBody;
    el.videoTrimHint.textContent = opts.hint || 'Выбери начало и конец фрагмента — остальное обрежется при экспорте.';
    body.innerHTML = '';
    const duration = video.durationUnknown ? 60 : (video.duration || 0);
    const originalStart = video.trimStart || 0;
    const originalEnd = video.trimEnd ?? duration;

    const row = document.createElement('div');
    row.className = 'video-trim-row';
    const label = document.createElement('p');
    label.className = 'muted small';
    label.textContent = (opts.label || 'Видео') +
      (video.durationUnknown ? ' — длительность не определилась, показана минута' : ' — ' + formatSeconds(duration));
    const videoWrap = document.createElement('div');
    videoWrap.className = 'vt-video-wrap';
    video.controls = false;
    videoWrap.appendChild(video);
    const scrubber = document.createElement('div');
    scrubber.className = 'vt-scrubber';
    const fill = document.createElement('div');
    fill.className = 'vt-fill';
    const hs = document.createElement('button');
    hs.type = 'button'; hs.className = 'vt-handle'; hs.setAttribute('aria-label', 'Начало фрагмента');
    const he = document.createElement('button');
    he.type = 'button'; he.className = 'vt-handle'; he.setAttribute('aria-label', 'Конец фрагмента');
    scrubber.append(fill, hs, he);
    const fields = document.createElement('div');
    fields.className = 'vt-fields';
    const makeField = (title, value) => {
      const wrap = document.createElement('label');
      wrap.textContent = title;
      const input = document.createElement('input');
      input.type = 'number'; input.min = '0'; input.max = String(duration); input.step = '0.1';
      input.value = String(Math.round(value * 10) / 10);
      wrap.appendChild(input);
      fields.appendChild(wrap);
      return input;
    };
    const startInput = makeField('Начало, сек', originalStart);
    const endInput = makeField('Конец, сек', originalEnd);
    const previewBtn = document.createElement('button');
    previewBtn.type = 'button';
    previewBtn.className = 'btn btn-outline btn-sm';
    previewBtn.innerHTML = iconSvg('play') + '<span>Просмотр</span>';
    fields.appendChild(previewBtn);
    row.append(label, videoWrap, scrubber, fields);
    body.appendChild(row);

    const pct = t => duration > 0 ? clamp((t / duration) * 100, 0, 100) : 0;
    const layout = () => {
      fill.style.left = pct(video.trimStart) + '%';
      fill.style.right = (100 - pct(video.trimEnd)) + '%';
      hs.style.left = pct(video.trimStart) + '%';
      he.style.left = pct(video.trimEnd) + '%';
    };
    const setStart = t => {
      video.trimStart = Math.round(clamp(t, 0, video.trimEnd - 0.1) * 10) / 10;
      startInput.value = String(video.trimStart);
      layout();
    };
    const setEnd = t => {
      video.trimEnd = Math.round(clamp(t, video.trimStart + 0.1, duration) * 10) / 10;
      endInput.value = String(video.trimEnd);
      layout();
    };
    layout();
    const wireDrag = (handle, isStart) => {
      handle.addEventListener('pointerdown', e => {
        e.preventDefault();
        handle.setPointerCapture(e.pointerId);
        const onMove = ev => {
          const rect = scrubber.getBoundingClientRect();
          const t = clamp((ev.clientX - rect.left) / rect.width, 0, 1) * duration;
          if (isStart) setStart(t); else setEnd(t);
          video.currentTime = isStart ? video.trimStart : video.trimEnd;
        };
        const onUp = () => {
          handle.removeEventListener('pointermove', onMove);
          handle.removeEventListener('pointerup', onUp);
        };
        handle.addEventListener('pointermove', onMove);
        handle.addEventListener('pointerup', onUp);
      });
    };
    wireDrag(hs, true);
    wireDrag(he, false);
    startInput.addEventListener('input', () => { setStart(Number(startInput.value) || 0); video.currentTime = video.trimStart; });
    endInput.addEventListener('input', () => { setEnd(Number(endInput.value) || duration); video.currentTime = video.trimEnd; });
    previewBtn.addEventListener('click', () => {
      if (video.paused) {
        video._previewPlaying = true;
        video.currentTime = video.trimStart;
        video.play().then(() => { previewBtn.innerHTML = iconSvg('pause') + '<span>Стоп</span>'; })
          .catch(() => say('Не получилось запустить просмотр'));
      } else {
        video._previewPlaying = false;
        video.pause();
        previewBtn.innerHTML = iconSvg('play') + '<span>Просмотр</span>';
      }
    });

    const finish = ok => {
      modal.hidden = true;
      el.videoTrimCancel.removeEventListener('click', onCancel);
      el.videoTrimConfirm.removeEventListener('click', onConfirm);
      modal.removeEventListener('click', onBackdrop);
      video._previewPlaying = false;
      video.pause();
      video.remove();   // обратно «за кадр» — он и так рисуется в canvas
      if (!ok) { video.trimStart = originalStart; video.trimEnd = originalEnd; }
      renderStage();
      resolve(ok);
    };
    const onCancel = () => finish(false);
    const onConfirm = () => finish(true);
    const onBackdrop = e => { if (e.target === modal) finish(false); };
    el.videoTrimCancel.addEventListener('click', onCancel);
    el.videoTrimConfirm.addEventListener('click', onConfirm);
    modal.addEventListener('click', onBackdrop);
    modal.hidden = false;
  });
}

/* ================================================================= отмена */

const undoStack = [];
const redoStack = [];
let lastUndoTag = null;
let lastUndoAt = 0;

function snapshot() {
  const media = {};
  for (const [sid, byKey] of Object.entries(state.media)) {
    media[sid] = {};
    for (const [k, m] of Object.entries(byKey)) media[sid][k] = Object.assign({}, m);
  }
  return { slides: clone(state.draft.slides), media, current: state.current, name: state.draft.name, collab: clone(state.draft.collab) };
}

/* tag — для склейки серии одинаковых правок (набор текста, ползунок) в один шаг. */
function pushUndo(tag = null) {
  if (!state.draft) return;
  const now = Date.now();
  if (tag && tag === lastUndoTag && now - lastUndoAt < UNDO_COALESCE_MS) { lastUndoAt = now; return; }
  lastUndoTag = tag;
  lastUndoAt = now;
  undoStack.push(snapshot());
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  redoStack.length = 0;
  syncUndoButtons();
}

function restore(snap) {
  stopAllPreviews();
  state.draft.slides = snap.slides;
  state.media = snap.media;
  state.current = clamp(snap.current, 0, snap.slides.length - 1);
  state.draft.name = snap.name;
  state.draft.collab = snap.collab || normalizeCollab(null);
  el.docName.value = snap.name;
  buildCollab();
  state.focusMedia = null;
  lastUndoTag = null;
  buildSlidesList();
  buildForm();
  changed();
  syncUndoButtons();
}
function undo() {
  if (!undoStack.length) return;
  redoStack.push(snapshot());
  restore(undoStack.pop());
}
function redo() {
  if (!redoStack.length) return;
  undoStack.push(snapshot());
  restore(redoStack.pop());
}
function syncUndoButtons() {
  el.btnUndo.disabled = !undoStack.length;
  el.btnRedo.disabled = !redoStack.length;
}

/* ================================================================= экспорт */

function canvasToBlob(canvas, type, quality) {
  return new Promise(resolve => canvas.toBlob(resolve, type, quality));
}

function downloadBlob(blob, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

/* ZIP без сжатия (store) — перенесено из card-maker: PNG/JPG и так сжаты. */
function crc32(bytes) {
  if (!crc32.table) {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c >>> 0;
    }
    crc32.table = table;
  }
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) crc = crc32.table[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function buildZip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  const now = new Date();
  const time = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
  const date = (((now.getFullYear() - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0xf) << 5) | (now.getDate() & 0x1f);
  for (const file of files) {
    const nameBytes = new TextEncoder().encode(file.name);
    const data = file.data;
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);   // имена в UTF-8
    local.setUint16(8, 0, true);
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), nameBytes, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true);
    ch.setUint16(4, 20, true);
    ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true);
    ch.setUint16(10, 0, true);
    ch.setUint16(12, time, true);
    ch.setUint16(14, date, true);
    ch.setUint32(16, crc, true);
    ch.setUint32(20, data.length, true);
    ch.setUint32(24, data.length, true);
    ch.setUint16(28, nameBytes.length, true);
    ch.setUint16(30, 0, true);
    ch.setUint16(32, 0, true);
    ch.setUint16(34, 0, true);
    ch.setUint16(36, 0, true);
    ch.setUint32(38, 0, true);
    ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const centralSize = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const all = parts.concat(central, [new Uint8Array(end.buffer)]);
  const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
  let pos = 0;
  for (const chunk of all) { out.set(chunk, pos); pos += chunk.length; }
  return out;
}

function seekTo(video, t) {
  return new Promise(resolve => {
    if (Math.abs(video.currentTime - t) < 0.01) { resolve(); return; }
    const onSeeked = () => { video.removeEventListener('seeked', onSeeked); resolve(); };
    video.addEventListener('seeked', onSeeked);
    video.currentTime = t;
  });
}

/* Кандидаты MediaRecorder: сначала настоящий MP4, иначе WebM (см. CLAUDE.md). */
const VIDEO_EXPORT_CANDIDATES = [
  { mime: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
  { mime: 'video/mp4;codecs=h264', ext: 'mp4' },
  { mime: 'video/mp4', ext: 'mp4' },
  { mime: 'video/webm;codecs=vp9', ext: 'webm' },
  { mime: 'video/webm;codecs=vp8', ext: 'webm' },
  { mime: 'video/webm', ext: 'webm' },
];
const VIDEO_EXPORT_CANDIDATES_WITH_AUDIO = [
  { mime: 'video/mp4', ext: 'mp4' },
  { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
  { mime: 'video/webm;codecs=vp8,opus', ext: 'webm' },
  { mime: 'video/webm', ext: 'webm' },
];

function slideVideo(slide) {
  const byKey = state.media[slide.id] || {};
  const m = Object.values(byKey).find(x => x.isVideo && x.el);
  return m ? m.el : null;
}

/*
 * Записывает слайд с видео: renderSlide() рисуется на каждом кадре, пока
 * ролик играет от trimStart до trimEnd, canvas.captureStream() + MediaRecorder.
 * Звук берём с самого <video> (captureStream) ДО того, как приглушить его, и
 * на время записи подключаем элемент к DOM — иначе Safari теряет звук
 * (подробности — в CLAUDE.md card-maker, перенесено как есть).
 */
async function exportVideoSlide(slide, index, onProgress) {
  if (!HTMLCanvasElement.prototype.captureStream || !window.MediaRecorder) {
    throw new Error('браузер не умеет записывать видео с canvas');
  }
  const video = slideVideo(slide);
  video._previewPlaying = false;
  const d = state.draft;
  const tpl = templateOf(d);
  const fmt = formatOf(slide);
  const scale = state.exportScale;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(fmt.w * scale);
  canvas.height = Math.round(fmt.h * scale);
  const ctx = canvas.getContext('2d');
  const duration = video.durationUnknown ? 60 : (video.duration || 0);
  const start = clamp(video.trimStart || 0, 0, duration);
  const end = Math.max(start + 0.1, Math.min(video.trimEnd ?? duration, duration));
  const attachedHere = !video.isConnected;
  if (attachedHere) {
    Object.assign(video.style, { position: 'fixed', left: '-9999px', width: '2px', height: '2px' });
    document.body.appendChild(video);
  }
  try {
    let audioTracks = [];
    const capture = video.captureStream || video.mozCaptureStream;
    if (capture) {
      try { audioTracks = capture.call(video).getAudioTracks(); } catch { /* пишем без звука */ }
    }
    const hasAudio = audioTracks.length > 0;
    const wasMuted = video.muted;
    video.muted = true;
    await seekTo(video, start);
    const canvasStream = canvas.captureStream(30);
    const stream = hasAudio ? new MediaStream([...canvasStream.getVideoTracks(), ...audioTracks]) : canvasStream;
    const picked = (hasAudio ? VIDEO_EXPORT_CANDIDATES_WITH_AUDIO : VIDEO_EXPORT_CANDIDATES)
      .find(c => MediaRecorder.isTypeSupported(c.mime));
    if (!picked) throw new Error('браузер не поддерживает запись видео');
    const recorder = new MediaRecorder(stream, { mimeType: picked.mime, videoBitsPerSecond: 10_000_000 });
    const chunks = [];
    recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    const blob = await new Promise((resolve, reject) => {
      let raf = null;
      const hardStopAt = performance.now() + 5 * 60 * 1000;
      const stop = () => {
        cancelAnimationFrame(raf);
        video.removeEventListener('timeupdate', onTick);
        video.pause();
        if (recorder.state !== 'inactive') recorder.stop();
      };
      const onTick = () => {
        if (onProgress) onProgress(clamp((video.currentTime - start) / (end - start), 0, 1));
        if (video.currentTime >= end) stop();
      };
      const draw = () => {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        try { renderSlide(ctx, slide, index, d.slides, tpl, { exporting: true }); } catch { /* следующий кадр */ }
        if (video.currentTime >= end || video.ended || performance.now() > hardStopAt) { stop(); return; }
        raf = requestAnimationFrame(draw);
      };
      recorder.onstop = () => {
        video.muted = wasMuted;
        if (onProgress) onProgress(1);
        resolve(new Blob(chunks, { type: picked.mime.split(';')[0] }));
      };
      recorder.onerror = e => { video.muted = wasMuted; reject(e.error || new Error('ошибка записи видео')); };
      video.addEventListener('timeupdate', onTick);
      // первый кадр — на холст до старта записи, воспроизведение — только когда
      // запись реально пошла: иначе кодировщик теряет начало ролика
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      try { renderSlide(ctx, slide, index, d.slides, tpl, { exporting: true }); } catch { /* нарисуем в цикле */ }
      recorder.onstart = () => {
        setTimeout(() => video.play().then(() => { raf = requestAnimationFrame(draw); }).catch(reject), 120);
      };
      recorder.start(1000);
    });
    return { blob, ext: picked.ext };
  } finally {
    if (attachedHere) video.remove();
  }
}

/*
 * Простой PDF без библиотек: каждая страница — JPEG-картинка слайда во весь
 * лист (размер листа — пиксели × 0,75 pt). Для презентаций и каруселей.
 */
function buildPdf(pages) {
  const enc = new TextEncoder();
  const chunks = [];
  let length = 0;
  const offsets = [];
  const push = part => { const b = typeof part === 'string' ? enc.encode(part) : part; chunks.push(b); length += b.length; };
  const obj = (n, body) => { offsets[n] = length; push(`${n} 0 obj\n`); body(); push('\nendobj\n'); };
  push('%PDF-1.4\n%âãÏÓ\n');
  const n = pages.length;
  const pageIds = pages.map((_, i) => 3 + i * 3);
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => push(`<< /Type /Pages /Kids [${pageIds.map(id => id + ' 0 R').join(' ')}] /Count ${n} >>`));
  pages.forEach((p, i) => {
    const id = pageIds[i];
    const pw = (p.pw).toFixed(2), ph = (p.ph).toFixed(2);
    obj(id, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`));
    const content = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`;
    obj(id + 1, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
    obj(id + 2, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
      push(p.jpeg);
      push('\nendstream');
    });
  });
  const total = 3 + n * 3;
  const xref = length;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let i = 1; i < total; i++) push(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(length);
  let pos = 0;
  for (const c of chunks) { out.set(c, pos); pos += c.length; }
  return out;
}

/* Все слайды одним PDF; слайды с видео — первым кадром. */
async function exportPdf() {
  if (exporting || !state.draft) return;
  exporting = true;
  stopAllPreviews();
  const d = state.draft;
  el.exportProgress.hidden = false;
  try {
    const pages = [];
    for (let i = 0; i < d.slides.length; i++) {
      const slide = d.slides[i];
      const fmt = formatOf(slide);
      const scale = state.exportScale;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(fmt.w * scale);
      canvas.height = Math.round(fmt.h * scale);
      const ctx = canvas.getContext('2d');
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      fillRect(ctx, 0, 0, fmt.w, fmt.h, '#FFFFFF');
      renderSlide(ctx, slide, i, d.slides, templateOf(d), { exporting: true });
      const blob = await canvasToBlob(canvas, 'image/jpeg', 0.92);
      pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), w: canvas.width, h: canvas.height, pw: fmt.w * 0.75, ph: fmt.h * 0.75 });
      el.exportProgressBar.style.width = Math.round((i + 1) / d.slides.length * 100) + '%';
    }
    downloadBlob(new Blob([buildPdf(pages)], { type: 'application/pdf' }), `edubridge-${slug(d.name)}.pdf`);
    el.exportPop.hidden = true;
    say(`PDF готов: ${pages.length} ${plural(pages.length, 'страница', 'страницы', 'страниц')}`);
  } catch (err) {
    console.error(err);
    say('Не получилось собрать PDF: ' + err.message);
  } finally {
    el.exportProgress.hidden = true;
    exporting = false;
  }
}

function exportName(slide, i) {
  const def = KINDS[slide.kind];
  const label = slide.kind === 'highlight' && slide.data.label ? stripRich(slide.data.label) : def.name;
  return `${String(i + 1).padStart(2, '0')}-${slug(label)}`;
}

/* Слайды без фона (титры) — всегда PNG с прозрачностью, если под ними нет видео или фото. */
function isTransparent(slide) {
  const key = KINDS[slide.kind].transparentWhenEmpty;
  return Boolean(key) && !mediaOf(slide.id, key);
}

async function renderStill(slide, i) {
  const d = state.draft;
  const fmt = formatOf(slide);
  const scale = state.exportScale;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(fmt.w * scale);
  canvas.height = Math.round(fmt.h * scale);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  const transparent = isTransparent(slide);
  const png = transparent || state.exportFormat === 'png';
  if (!png) fillRect(ctx, 0, 0, fmt.w, fmt.h, '#FFFFFF');
  renderSlide(ctx, slide, i, d.slides, templateOf(d), { exporting: true });
  const blob = await canvasToBlob(canvas, png ? 'image/png' : 'image/jpeg', 0.95);
  return { blob, ext: png ? 'png' : 'jpg' };
}

let exporting = false;
async function exportSlides(mode) {
  if (exporting || !state.draft) return;
  exporting = true;
  stopAllPreviews();
  const d = state.draft;
  const indices = mode === 'one' ? [state.current] : d.slides.map((_, i) => i);
  const slots = new Array(indices.length).fill(null);
  const progress = new Array(indices.length).fill(0);
  let failed = 0;
  el.exportProgress.hidden = false;
  const update = () => { el.exportProgressBar.style.width = Math.round(progress.reduce((a, b) => a + b, 0) / indices.length * 100) + '%'; };
  update();
  const videoJobs = [];
  const jobs = indices.map((i, pos) => {
    const slide = d.slides[i];
    if (slideVideo(slide)) { videoJobs.push({ slide, i, pos }); return null; }
    return (async () => {
      try {
        const r = await renderStill(slide, i);
        slots[pos] = { name: exportName(slide, i), ext: r.ext, blob: r.blob };
      } catch (err) { console.error(err); failed++; }
      progress[pos] = 1;
      update();
    })();
  }).filter(Boolean);
  if (videoJobs.length) say(videoJobs.length === 1 ? 'Записываю видео…' : `Записываю видео: ${videoJobs.length} шт.…`);
  // видео пишутся в реальном времени и по одному: одновременная запись с одного ролика невозможна,
  // а с разных — нагружает слабые устройства
  const videoRun = (async () => {
    for (const { slide, i, pos } of videoJobs) {
      try {
        const r = await exportVideoSlide(slide, i, p => { progress[pos] = p; update(); });
        slots[pos] = { name: exportName(slide, i), ext: r.ext, blob: r.blob };
      } catch (err) { console.error(err); failed++; say('Видео: ' + err.message); }
      progress[pos] = 1;
      update();
    }
  })();
  await Promise.all([...jobs, videoRun]);
  el.exportProgress.hidden = true;
  exporting = false;
  const files = slots.filter(Boolean);
  if (!files.length) { say('Не удалось подготовить файлы'); return; }
  const base = `edubridge-${slug(d.name)}`;
  if (mode === 'zip' && files.length > 1) {
    const entries = await Promise.all(files.map(async f => ({ name: `${f.name}.${f.ext}`, data: new Uint8Array(await f.blob.arrayBuffer()) })));
    downloadBlob(new Blob([buildZip(entries)], { type: 'application/zip' }), base + '.zip');
  } else {
    for (const f of files) {
      // в отдельных файлах — только номер: название материала уже в имени
      downloadBlob(f.blob, `${base}-${f.name.slice(0, 2)}.${f.ext}`);
      await new Promise(r => setTimeout(r, 350));
    }
  }
  el.exportPop.hidden = true;
  say(failed ? `Скачано: ${files.length}, не получилось: ${failed}` : `Скачано: ${files.length} ${plural(files.length, 'файл', 'файла', 'файлов')}`);
}

function syncExportControls() {
  el.segFormat.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.value === state.exportFormat));
  el.segScale.querySelectorAll('button').forEach(b => b.classList.toggle('on', Number(b.dataset.value) === state.exportScale));
  if (!state.draft) return;
  const fmt = formatOf(currentSlide());
  const notes = [`${fmt.w * state.exportScale}×${fmt.h * state.exportScale} px`];
  if (state.draft.slides.some(s => slideVideo(s))) notes.push('слайды с видео — в MP4 или WEBM');
  if (state.draft.slides.some(isTransparent)) notes.push('титры без фона — PNG с прозрачностью');
  el.exportNote.textContent = notes.join(' · ');
  el.btnExportZip.hidden = state.draft.slides.length < 2;
  // PDF — главное для презентаций, для остальных — лишняя кнопка внизу
  const deck = templateOf(state.draft).group === 'deck';
  el.btnExportPdf.className = 'btn btn-block ' + (deck ? 'btn-primary' : 'btn-outline');
  el.btnExportZip.className = 'btn btn-block ' + (deck ? 'btn-outline' : 'btn-primary');
  el.exportActions.prepend(...(deck ? [el.btnExportPdf] : []));
  if (!deck) el.exportActions.append(el.btnExportPdf);
  el.btnExportAll.hidden = state.draft.slides.length < 2;
  el.btnExportOne.textContent = state.draft.slides.length < 2 ? 'Скачать' : 'Только текущий слайд';
  el.btnExportOne.className = 'btn btn-block ' + (state.draft.slides.length < 2 ? 'btn-primary' : 'btn-ghost');
}

/* ================================================================== справка */

const HELP = `
<p>Конструктор собирает посты, Stories, обложки Reels, Telegram и YouTube, презентации и фон для Zoom строго по брендбуку edubridge. Цвета, шрифты и сетка уже на месте — остаётся текст и фото.</p>
<h3>1. Выбери шаблон</h3>
<ul>
<li>На первом экране — все шаблоны с живым превью. Фильтры сверху — по каналам.</li>
<li>Нажми на шаблон: увидишь все его слайды, главное правило, структуру и объём из Tone of Voice.</li>
<li><b>Начать с примером</b> — слайды с текстами-образцами из брендбука, их удобно просто переписать. <b>Пустой шаблон</b> — то же без текстов.</li>
</ul>
<h3>2. Заполни слайды</h3>
<ul>
<li>Слева — слайды: добавляй кнопкой <b>+ Слайд</b>, дублируй, переставляй (стрелками или перетаскиванием), удаляй.</li>
<li>Справа — поля текущего слайда. Изменения сразу видны на превью.</li>
<li>В тексте строка, которая начинается с «- », становится пунктом списка с дугой-маркером.</li>
<li>Счётчики «4/9», прогресс карусели и номера шагов гайда ставятся сами.</li>
</ul>
<h3>3. Фото и видео</h3>
<ul>
<li>Перетащи файл прямо на рамку на превью, нажми на пустую рамку или на кнопку «Загрузить». <kbd>⌘V</kbd> вставляет картинку из буфера.</li>
<li>Кадр двигается перетаскиванием, масштаб — колесом мыши, щипком или ползунком.</li>
<li>Видео можно поставить на обложки, Reels и титры: после загрузки откроется обрезка. Экспорт — MP4 (или WEBM, если браузер не умеет MP4), со звуком.</li>
<li>На слайдах без обязательного фото есть поле <b>«Фото — по желанию»</b>: пустое — слайд выглядит как в брендбуке, с фото — появится полоса или фон под тонировкой.</li>
<li>Фото и видео не сохраняются между сессиями — только тексты.</li>
</ul>
<h3>4. Коллаборации и флаги</h3>
<ul>
<li>Блок <b>Коллаборация</b> над формой: до 3 логотипов партнёров — из библиотеки WE media group или свои (PNG/SVG на прозрачном фоне). Они встают рядом с логотипом edubridge через разделитель на всех слайдах.</li>
<li>По брендбуку оба логотипа в монохроме — галочка «Оба логотипа в монохроме» включена по умолчанию.</li>
<li>Поле <b>«Флаги — по желанию»</b> есть в каждом шаблоне: до 3 стран, флаги встают в плашку рубрики или в свободный угол.</li>
</ul>
<h3>5. Форматирование текста</h3>
<ul>
<li>Поставь курсор в поле — над ним появится панель. Выдели слова и нажми: <b>Акцент</b> (цвет по брендбуку: Lime на тёмном, синий на светлом), <b>Ж</b> — жирный (<kbd>⌘B</kbd>), <b>М</b> — маркер на подложке Lime, <b>Цвет</b> — любой цвет палитры. Повторное нажатие снимает оформление, «Сбросить» убирает всё.</li>
<li>В поле оформление видно значками: <code>*акцент*</code>, <code>**жирный**</code>, <code>==маркер==</code>, <code>{coral}цвет{/}</code> — их можно писать и руками. На карточке значков нет.</li>
<li>На Lime и Coral по брендбуку текст только Ink — там акцент становится жирным.</li>
</ul>
<h3>6. Оформление слайда</h3>
<ul>
<li>Блок <b>Оформление</b> под полями: фон обложки из палитры брендбука (текст сам становится Ink или белым), логотип edubridge — по макету, скрыть или в угол (<b>«В свободный угол»</b> сам найдёт место, где логотип ничего не накроет).</li>
<li><b>Расположение текста</b> — сетка 3×3: блок вверх, по центру или вниз, строки по левому краю, по центру или по правому. В макетах, где текст привязан к фото или таблице, — только выравнивание строк.</li>
<li><b>Новогоднее оформление</b> в «Истории студента» и «Репосте статьи»: «Снегопад», «Гирлянда» или «Ёлка» — сразу на все слайды. Выбирается в окне шаблона или здесь.</li>
<li>Плашку можно скрыть, переписать и перекрасить. Галочками в «Показывать» убираются подзаголовок, счётчик, подписи, декор и кнопки.</li>
<li>У каждого заголовка есть поле <b>«Подзаголовок — по желанию»</b>. <b>Применить ко всем слайдам</b> переносит оформление на весь материал.</li>
</ul>
<h3>7. Если текст не влезает</h3>
<ul>
<li>Под превью появится предупреждение: «больше 3 строк», «не помещается», «мало пикселей».</li>
<li>В блоке <b>Подстройка текста</b> можно уменьшить кегль и интерлиньяж, кнопка <b>Уместить</b> сделает это сама.</li>
<li>Кнопка с сеткой в верхней панели показывает поля, колонки и безопасные зоны: обрезку 3:4 в профиле, зоны интерфейса Stories, зону обложки Reels.</li>
</ul>
<h3>8. Экспорт</h3>
<ul>
<li><b>Экспорт</b> справа сверху: PNG или JPG, 1× или 2×, все слайды одним ZIP, по одному или только текущий, а также <b>все слайды одним PDF</b> — для презентаций. <kbd>⌘S</kbd> — все слайды.</li>
<li>Титры для Reels и плашка спикера без фона выгружаются в PNG с прозрачностью — для монтажа.</li>
</ul>
<h3>Черновики и офлайн</h3>
<ul>
<li>Всё сохраняется в браузере автоматически, черновики — на первом экране в «Продолжить работу».</li>
<li>Конструктор можно установить на телефон или компьютер и работать без интернета.</li>
<li>В Unbounded нет казахских букв Ә Ғ Қ Ң Ө Ұ Ү Һ — в заголовках они автоматически набираются Onest.</li>
</ul>
<h3>Горячие клавиши</h3>
<ul>
<li><kbd>⌘Z</kbd> — отменить, <kbd>⌘⇧Z</kbd> — повторить, <kbd>⌘S</kbd> — экспорт, <kbd>PageUp</kbd>/<kbd>PageDown</kbd> — соседний слайд, <kbd>Esc</kbd> — закрыть окно.</li>
</ul>`;

function openHelp() {
  el.helpBody.innerHTML = HELP;
  el.helpModal.hidden = false;
  el.helpClose.focus();
}

/* ================================================================== события */

function collectElements() {
  for (const node of document.querySelectorAll('[id]')) el[node.id] = node;
  buildFmtBar();
  el.form.addEventListener('focusin', e => { if (fmtEligible(e.target)) showFmtBar(e.target); });
  el.form.addEventListener('focusout', () => {
    setTimeout(() => { if (!fmtEligible(document.activeElement)) hideFmtBar(); }, 0);
  });
  el.form.addEventListener('keydown', e => {
    if (!fmtEligible(e.target) || !(e.metaKey || e.ctrlKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'b' || k === 'и') { e.preventDefault(); fmtTarget = e.target; fmtWrap('**', '**'); }
  });
}

function closeTopModal() {
  if (!el.videoTrimModal.hidden) { el.videoTrimCancel.click(); return true; }
  if (!el.helpModal.hidden) { el.helpModal.hidden = true; return true; }
  if (!el.importModal.hidden) { el.importModal.hidden = true; return true; }
  if (!el.tplModal.hidden) { closeTemplate(); return true; }
  if (!el.exportPop.hidden) { el.exportPop.hidden = true; return true; }
  if (!el.addMenu.hidden) { el.addMenu.hidden = true; return true; }
  return false;
}

function wireEvents() {
  // выбор шаблона
  el.tplClose.addEventListener('click', closeTemplate);
  el.tplModal.addEventListener('click', e => { if (e.target === el.tplModal) closeTemplate(); });
  el.tplUse.addEventListener('click', () => startDraft(state.preview.tpl, 'sample', state.preview.season));
  el.tplEmpty.addEventListener('click', () => startDraft(state.preview.tpl, 'empty', state.preview.season));
  el.tplFromText.addEventListener('click', () => { startDraft(state.preview.tpl, 'sample'); openImport(); });
  el.btnImport.addEventListener('click', openImport);
  el.importCancel.addEventListener('click', () => { el.importModal.hidden = true; });
  el.importClose.addEventListener('click', () => { el.importModal.hidden = true; });
  el.importModal.addEventListener('click', e => { if (e.target === el.importModal) el.importModal.hidden = true; });
  el.importConfirm.addEventListener('click', doImport);
  el.logoInput.addEventListener('change', async () => {
    const file = el.logoInput.files[0];
    if (!file || !state.draft) return;
    const id = await uploadLogo(file);
    if (!id) return;
    if (state.draft.collab.ids.length < COLLAB_MAX) {
      pushUndo();
      state.draft.collab.ids.push(id);
    }
    buildCollab();
    changed();
    say('Логотип добавлен в библиотеку');
  });
  el.btnHelpPicker.addEventListener('click', openHelp);
  el.btnThemePicker.addEventListener('click', toggleTheme);
  el.helpClose.addEventListener('click', () => { el.helpModal.hidden = true; });
  el.helpModal.addEventListener('click', e => { if (e.target === el.helpModal) el.helpModal.hidden = true; });

  // редактор
  el.btnBack.addEventListener('click', () => closeEditor());
  el.btnUndo.addEventListener('click', undo);
  el.btnRedo.addEventListener('click', redo);
  el.btnTheme.addEventListener('click', toggleTheme);
  el.btnHelp.addEventListener('click', openHelp);
  el.btnGuides.addEventListener('click', () => {
    state.guides = !state.guides;
    el.btnGuides.classList.toggle('active', state.guides);
    renderStage();
  });
  el.btnPrev.addEventListener('click', () => selectSlide(state.current - 1));
  el.btnNext.addEventListener('click', () => selectSlide(state.current + 1));
  el.docName.addEventListener('input', () => {
    pushUndo('name');
    state.draft.name = el.docName.value;
    scheduleSave();
  });
  el.docName.addEventListener('blur', () => {
    if (!el.docName.value.trim()) { el.docName.value = templateOf(state.draft).name; state.draft.name = el.docName.value; scheduleSave(); }
  });
  el.btnAddSlide.addEventListener('click', e => {
    e.stopPropagation();
    if (el.addMenu.hidden) buildAddMenu();
    el.addMenu.hidden = !el.addMenu.hidden;
  });
  el.btnExport.addEventListener('click', e => {
    e.stopPropagation();
    syncExportControls();
    el.exportPop.hidden = !el.exportPop.hidden;
  });
  el.exportPop.addEventListener('click', e => e.stopPropagation());
  el.addMenu.addEventListener('click', e => e.stopPropagation());
  document.addEventListener('click', () => { el.exportPop.hidden = true; el.addMenu.hidden = true; });
  el.segFormat.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    state.exportFormat = b.dataset.value;
    storeSet(STORE_EXPORT, { format: state.exportFormat, scale: state.exportScale });
    syncExportControls();
  });
  el.segScale.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    state.exportScale = Number(b.dataset.value);
    storeSet(STORE_EXPORT, { format: state.exportFormat, scale: state.exportScale });
    syncExportControls();
  });
  el.btnExportZip.addEventListener('click', () => exportSlides('zip'));
  el.btnExportPdf.addEventListener('click', exportPdf);
  el.btnExportAll.addEventListener('click', () => exportSlides('all'));
  el.btnExportOne.addEventListener('click', () => exportSlides('one'));

  el.fileInput.addEventListener('change', () => {
    const file = el.fileInput.files[0];
    const target = state.pendingFile;
    state.pendingFile = null;
    if (file && target) setMedia(target.slideId, target.key, file);
  });
  document.addEventListener('paste', pasteMedia);

  document.addEventListener('keydown', e => {
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === 'Escape') { if (closeTopModal()) e.preventDefault(); return; }
    if (!el.tplModal.hidden) {
      const p = state.preview;
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        p.index = clamp(p.index + (e.key === 'ArrowRight' ? 1 : -1), 0, p.slides.length - 1);
        paintTemplatePreview();
      } else if (e.key === 'Enter' && !e.target.closest('button')) {
        e.preventDefault();
        startDraft(p.tpl, 'sample', p.season);
      }
      return;
    }
    if (el.editor.hidden || !el.videoTrimModal.hidden) return;
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); exportSlides(state.draft.slides.length > 1 ? 'zip' : 'one'); return; }
    if (isTyping(e.target)) return;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (e.key === 'PageDown') { e.preventDefault(); selectSlide(state.current + 1); }
    if (e.key === 'PageUp') { e.preventDefault(); selectSlide(state.current - 1); }
  });

  window.addEventListener('popstate', () => {
    if (!el.editor.hidden) closeEditor(true);
  });
  window.addEventListener('beforeunload', e => {
    if (state.draft) saveDraftNow();
    const hasMedia = Object.values(state.media).some(byKey => Object.keys(byKey).length);
    if (hasMedia) { e.preventDefault(); e.returnValue = ''; }
  });
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!el.picker.hidden) paintTiles();
      if (state.preview) paintTemplatePreview(true);
      if (state.draft) paintThumbs();
    }, 150);
  });
  wireStage();
}

async function loadFonts() {
  if (!document.fonts || !document.fonts.load) return;
  const specs = [400, 500, 600, 700, 800].map(w => `${w} 40px EBOnest`)
    .concat([500, 600, 700].map(w => `${w} 40px EBUnbounded`));
  try { await Promise.all(specs.map(s => document.fonts.load(s, 'AaЯяӘә₸0'))); } catch { /* нарисуем тем, что есть */ }
}

async function start() {
  collectElements();
  el.brandLogo.innerHTML = logoSvg();
  paintIcons();
  syncThemeButtons();
  const saved = storeGet(STORE_EXPORT, null);
  if (saved) {
    if (saved.format === 'png' || saved.format === 'jpeg') state.exportFormat = saved.format;
    if (saved.scale === 1 || saved.scale === 2) state.exportScale = saved.scale;
  }
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    if (mq.addEventListener) mq.addEventListener('change', syncThemeButtons);
  }
  wireEvents();
  wireInstallBanner();
  buildFilters();
  buildGallery();
  buildDrafts();
  history.replaceState({ screen: 'picker' }, '', location.pathname + location.search);
  await Promise.all([loadFonts(), loadFlags(), loadLogos()]);
  state.fontsReady = true;
  paintTiles();
  buildDrafts();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('service-worker.js').catch(() => { /* офлайн не заработает — не критично */ });
  }
}

start();
