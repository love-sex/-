/* ===========================================================
   旅行票根 · DIY 画布编辑器 v3（ticket.js）
   -----------------------------------------------------------
   · 一张 1080×1440 的 Canvas 上，所有元素都能单独动：
     照片（可多张、可旋转、多种形态）+ 文字（可旋转、多行、对齐）
   · 选中后有「虚线框 + 右下缩放手柄 + 上方旋转手柄」，
     手机可双指同时缩放与旋转
   · 照片形态：圆角 / 圆形 / 拱形 / 拍立得 / 胶片 / 撕纸
   · 8 套版式（含双图、四格），一键整理版面
   · 纸色 / 墨色 / 点缀色 / 背景纹理 / 装饰开关 / 贴纸都能改
   · 静态部分（纸、撕口、齿孔、条码、邮戳、噪点）画在离屏图层缓存
   · 照片存 IndexedDB，设计稿存本机，纯前端、零上传
   =========================================================== */
(function () {
  'use strict';

  const W = 1080, H = 1440;

  const FAM = {
    sans: '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif',
    serif: '"Songti SC","STSong","SimSun","Noto Serif SC",serif',
    mono: 'ui-monospace,"SF Mono",Menlo,Consolas,monospace'
  };

  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => Array.from(c.querySelectorAll(s));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const pad2 = n => String(n).padStart(2, '0');
  const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
  const dotDate = s => String(s || '').replace(/-/g, '.');
  const uid = p => (p || 'el_') + Math.random().toString(36).slice(2, 9);

  function toast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), 2200);
  }

  /* ---------------- IndexedDB ---------------- */
  const DB_NAME = 'think-ticket';
  let _db = null;
  function db() {
    if (_db) return _db;
    _db = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 2);
      req.onupgradeneeded = () => {
        const d = req.result;
        ['photos', 'thumbs'].forEach(n => { if (!d.objectStoreNames.contains(n)) d.createObjectStore(n); });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return _db;
  }
  const idbPut = (store, key, blob) => db().then(d => new Promise((res, rej) => {
    const tx = d.transaction(store, 'readwrite');
    tx.objectStore(store).put(blob, key);
    tx.oncomplete = () => res(true);
    tx.onerror = () => rej(tx.error);
  }));
  const idbGet = (store, key) => db().then(d => new Promise((res, rej) => {
    const tx = d.transaction(store, 'readonly');
    const r = tx.objectStore(store).get(key);
    r.onsuccess = () => res(r.result || null);
    r.onerror = () => rej(r.error);
  }));
  const idbDel = key => db().then(d => new Promise(res => {
    const tx = d.transaction(['photos', 'thumbs'], 'readwrite');
    tx.objectStore('photos').delete(key);
    tx.objectStore('thumbs').delete(key);
    tx.oncomplete = () => res(true);
    tx.onerror = () => res(false);
  }));

  /* ---------------- 小工具 ---------------- */
  function rr(c, x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r || 0, w / 2, h / 2));
    c.beginPath();
    c.moveTo(x + rad, y);
    c.lineTo(x + w - rad, y);
    c.arcTo(x + w, y, x + w, y + rad, rad);
    c.lineTo(x + w, y + h - rad);
    c.arcTo(x + w, y + h, x + w - rad, y + h, rad);
    c.lineTo(x + rad, y + h);
    c.arcTo(x, y + h, x, y + h - rad, rad);
    c.lineTo(x, y + rad);
    c.arcTo(x, y, x + rad, y, rad);
    c.closePath();
  }

  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function rgba(hex, a) {
    const h = String(hex || '#000').replace('#', '');
    const n = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
    const r = parseInt(n.slice(0, 2), 16) || 0;
    const g = parseInt(n.slice(2, 4), 16) || 0;
    const b = parseInt(n.slice(4, 6), 16) || 0;
    return `rgba(${r},${g},${b},${a})`;
  }
  function toHex(c) {
    if (!c) return '#000000';
    if (c[0] === '#') return c.length === 4 ? '#' + c.slice(1).split('').map(x => x + x).join('') : c;
    const m = String(c).match(/\d+/g);
    if (!m) return '#000000';
    return '#' + m.slice(0, 3).map(n => (+n).toString(16).padStart(2, '0')).join('');
  }
  const noise1 = n => { const s = Math.sin(n * 12.9898) * 43758.5453; return s - Math.floor(s); };

  const DBG = /[?&]dbg=1/.test(location.search);
  const CAN_FILTER = (() => {
    try {
      const c = document.createElement('canvas').getContext('2d');
      c.filter = 'grayscale(1)';
      return c.filter === 'grayscale(1)';
    } catch (e) { return false; }
  })();

  /* ---------------- 文字 ---------------- */
  const measureCtx = document.createElement('canvas').getContext('2d');
  const linesOf = item => String(item.text == null ? '' : item.text).split('\n');

  function rawWidth(item, size, gap) {
    measureCtx.font = `${item.weight || 500} ${size}px ${FAM[item.family] || FAM.sans}`;
    let w = 0;
    linesOf(item).forEach(ln => {
      const chars = Array.from(ln);
      let lw = 0;
      chars.forEach(ch => { lw += measureCtx.measureText(ch).width + gap; });
      lw -= chars.length ? gap : 0;
      w = Math.max(w, lw);
    });
    return w;
  }

  // 字太宽时自动缩字号：长城市名 / 长副标题都不会顶出票面
  function effSize(item) {
    const size = item.size || 20;
    if (!item.text) return size;
    const gap = item.spacing || 0;
    let maxW;
    if (item.align === 'center') maxW = W - 160;
    else if (item.align === 'right') maxW = item.x - 60;
    else maxW = W - item.x - 60;
    const boxH = () => size;
    let s = size;
    for (let i = 0; i < 14; i++) {
      const w = rawWidth(item, s, gap);
      if (w <= maxW || s <= Math.max(11, boxH() * .34)) break;
      s = Math.max(11, Math.floor(s * Math.max(.86, maxW / w)));
    }
    return s;
  }

  function setFont(c, item) {
    c.font = `${item.weight || 500} ${effSize(item)}px ${FAM[item.family] || FAM.sans}`;
  }
  function textMetrics(item) {
    const s = effSize(item);
    const gap = item.spacing || 0;
    const w = rawWidth(item, s, gap);
    const lh = s * 1.28;
    return { w, h: lh * linesOf(item).length, lh };
  }
  function textBox(item) {
    const m = textMetrics(item);
    let x = item.x;
    if (item.align === 'center') x -= m.w / 2;
    else if (item.align === 'right') x -= m.w;
    return { x, y: item.y, w: m.w, h: m.h, lh: m.lh };
  }
  function colorOf(item) {
    if (item.colorKey === 'custom' && item.color) return item.color;
    return design.palette[item.colorKey || 'ink'] || design.palette.ink;
  }

  /* ---------------- 模板库 ---------------- */
  const SLOT1 = [{ x: 72, y: 170, w: 936, h: 640, mask: 'rect', r: 18, rot: 0 }];
  const SLOT2 = [
    { x: 72, y: 168, w: 936, h: 402, mask: 'rect', r: 14, rot: 0 },
    { x: 72, y: 594, w: 936, h: 402, mask: 'rect', r: 14, rot: 0 }
  ];
  const SLOT3 = [
    { x: 72, y: 168, w: 936, h: 260, mask: 'rect', r: 12, rot: 0 },
    { x: 72, y: 452, w: 936, h: 260, mask: 'rect', r: 12, rot: 0 },
    { x: 72, y: 736, w: 936, h: 260, mask: 'rect', r: 12, rot: 0 }
  ];
  const SLOT4 = [
    { x: 72, y: 178, w: 452, h: 396, mask: 'rect', r: 12, rot: 0 },
    { x: 556, y: 178, w: 452, h: 396, mask: 'rect', r: 12, rot: 0 },
    { x: 72, y: 598, w: 452, h: 396, mask: 'rect', r: 12, rot: 0 },
    { x: 556, y: 598, w: 452, h: 396, mask: 'rect', r: 12, rot: 0 }
  ];

  const TPL = {
    retro: {
      name: '车票', sub: '米色纸 · 横撕口',
      palette: { paper: '#f6efe1', ink: '#2d1f15', accent: '#a8833a', sub: '#8a7455' },
      bg: 'paper',
      decor: { tear: 'h', tearY: 1150, tearX: 0, barcode: { x: 620, y: 1226, w: 352, h: 104 }, stamp: { x: 330, y: 1302, r: 70 }, frame: 0, holes: '', grain: true },
      photos: SLOT1,
      items: [
        { k: 'brand', text: 'THINK · TRAVEL', x: 72, y: 96, size: 20, family: 'sans', weight: 700, spacing: 6, colorKey: 'accent' },
        { k: 'no', text: 'NO.0001', x: 1008, y: 96, size: 20, family: 'mono', weight: 600, colorKey: 'sub', align: 'right' },
        { k: 'kicker', text: 'DESTINATION · 目的地', x: 72, y: 862, size: 22, family: 'sans', weight: 600, spacing: 3, colorKey: 'accent' },
        { k: 'city', text: '京都', x: 72, y: 900, size: 96, family: 'serif', weight: 800, colorKey: 'ink' },
        { k: 'date', text: '2026.12.24', x: 72, y: 1052, size: 34, family: 'mono', weight: 500, colorKey: 'sub' },
        { k: 'sub', text: '一个人的秋天，走了 18000 步', x: 72, y: 1104, size: 26, family: 'serif', weight: 400, colorKey: 'sub' },
        { k: 'footer', text: '想想工作台 · 旅行票根', x: 72, y: 1208, size: 19, family: 'sans', weight: 400, colorKey: 'sub' },
        { k: 'stamp', text: '旅程', x: 330, y: 1302, size: 26, family: 'sans', weight: 700, colorKey: 'accent', align: 'center' },
        { k: 'extra', text: '', x: 72, y: 1332, size: 18, family: 'sans', weight: 400, colorKey: 'sub' }
      ]
    },
    board: {
      name: '登机牌', sub: '深墨底 · 竖撕口',
      palette: { paper: '#16242c', ink: '#f1ece2', accent: '#c9a35a', sub: '#93a7ae' },
      bg: 'paper',
      decor: { tear: 'v', tearX: 744, tearY: 0, barcode: { x: 776, y: 1146, w: 212, h: 92 }, stamp: null, frame: 0, holes: '', grain: true },
      photos: [{ x: 64, y: 150, w: 616, h: 606, mask: 'rect', r: 20, rot: 0 }],
      items: [
        { k: 'brand', text: 'BOARDING PASS', x: 64, y: 96, size: 20, family: 'sans', weight: 700, spacing: 6, colorKey: 'accent' },
        { k: 'no', text: 'NO.0001', x: 1008, y: 96, size: 20, family: 'mono', weight: 600, colorKey: 'sub', align: 'right' },
        { k: 'kicker', text: 'FROM · 出发地', x: 64, y: 812, size: 18, family: 'sans', weight: 600, spacing: 3, colorKey: 'accent' },
        { k: 'city', text: '京都', x: 64, y: 846, size: 88, family: 'serif', weight: 800, colorKey: 'ink' },
        { k: 'date', text: '2026.12.24', x: 64, y: 980, size: 30, family: 'mono', weight: 500, colorKey: 'sub' },
        { k: 'sub', text: '京都 · 大阪 · 奈良', x: 64, y: 1032, size: 24, family: 'serif', weight: 400, colorKey: 'sub' },
        { k: 'footer', text: '想想工作台 · 旅行票根', x: 64, y: 1330, size: 18, family: 'sans', weight: 400, colorKey: 'sub' },
        { k: 'stamp', text: '', x: 330, y: 1302, size: 24, family: 'sans', weight: 700, colorKey: 'accent', align: 'center' },
        { k: 'extra', text: 'SEAT 12A', x: 776, y: 1290, size: 17, family: 'mono', weight: 500, colorKey: 'sub' }
      ]
    },
    admit: {
      name: '门票', sub: '深棕金框 · ADMIT ONE',
      palette: { paper: '#2b1c15', ink: '#f6ead6', accent: '#c9a35a', sub: '#b99a6a' },
      bg: 'paper',
      decor: { tear: 'h', tearY: 1150, tearX: 0, barcode: { x: 620, y: 1226, w: 352, h: 104 }, stamp: { x: 330, y: 1302, r: 70 }, frame: 2, holes: '', grain: true },
      photos: [{ x: 96, y: 196, w: 888, h: 604, mask: 'rect', r: 14, rot: 0 }],
      items: [
        { k: 'brand', text: 'ADMIT ONE · TICKET', x: 96, y: 104, size: 20, family: 'sans', weight: 700, spacing: 6, colorKey: 'accent' },
        { k: 'no', text: 'NO.0001', x: 984, y: 104, size: 20, family: 'mono', weight: 600, colorKey: 'sub', align: 'right' },
        { k: 'kicker', text: 'DESTINATION · 目的地', x: 96, y: 852, size: 22, family: 'sans', weight: 600, spacing: 3, colorKey: 'accent' },
        { k: 'city', text: '京都', x: 96, y: 890, size: 92, family: 'serif', weight: 800, colorKey: 'ink' },
        { k: 'date', text: '2026.12.24', x: 96, y: 1030, size: 32, family: 'mono', weight: 500, colorKey: 'sub' },
        { k: 'sub', text: '一个人的秋天，走了 18000 步', x: 96, y: 1082, size: 25, family: 'serif', weight: 400, colorKey: 'sub' },
        { k: 'footer', text: '想想工作台 · 旅行票根', x: 96, y: 1208, size: 19, family: 'sans', weight: 400, colorKey: 'sub' },
        { k: 'stamp', text: '旅程', x: 330, y: 1302, size: 26, family: 'sans', weight: 700, colorKey: 'accent', align: 'center' },
        { k: 'extra', text: '', x: 96, y: 1332, size: 18, family: 'sans', weight: 400, colorKey: 'sub' }
      ]
    },
    perf: {
      name: '齿孔票', sub: '竖版爆款 · 上下齿孔',
      palette: { paper: '#fbf7ef', ink: '#2a2118', accent: '#b8613f', sub: '#8d7c63' },
      bg: 'paper',
      decor: { tear: 'h', tearY: 1150, tearX: 0, barcode: { x: 620, y: 1226, w: 352, h: 104 }, stamp: { x: 330, y: 1302, r: 70 }, frame: 0, holes: 'edge', grain: true },
      photos: [{ x: 104, y: 196, w: 872, h: 624, mask: 'rect', r: 6, rot: 0 }],
      items: [
        { k: 'brand', text: 'ADMIT ONE', x: 104, y: 104, size: 20, family: 'sans', weight: 700, spacing: 8, colorKey: 'accent' },
        { k: 'no', text: 'NO.0001', x: 976, y: 104, size: 20, family: 'mono', weight: 600, colorKey: 'sub', align: 'right' },
        { k: 'kicker', text: 'TO ADMIT ONE · 旅行纪念', x: 104, y: 868, size: 21, family: 'sans', weight: 600, spacing: 2, colorKey: 'accent' },
        { k: 'city', text: '京都', x: 104, y: 902, size: 92, family: 'serif', weight: 800, colorKey: 'ink' },
        { k: 'date', text: '2026.12.24', x: 104, y: 1040, size: 32, family: 'mono', weight: 500, colorKey: 'sub' },
        { k: 'sub', text: '一个人的秋天，走了 18000 步', x: 104, y: 1090, size: 25, family: 'serif', weight: 400, colorKey: 'sub' },
        { k: 'footer', text: '想想工作台 · 旅行票根', x: 104, y: 1208, size: 19, family: 'sans', weight: 400, colorKey: 'sub' },
        { k: 'stamp', text: '旅程', x: 330, y: 1302, size: 26, family: 'sans', weight: 700, colorKey: 'accent', align: 'center' },
        { k: 'extra', text: '', x: 104, y: 1332, size: 18, family: 'sans', weight: 400, colorKey: 'sub' }
      ]
    },
    film: {
      name: '胶片', sub: '黑底 · 三张横构图',
      palette: { paper: '#131110', ink: '#f2ece3', accent: '#d8b26a', sub: '#a2937f' },
      bg: 'paper',
      decor: { tear: null, tearY: 0, tearX: 0, barcode: { x: 620, y: 1206, w: 352, h: 96 }, stamp: null, frame: 0, holes: 'film', grain: true },
      photos: [
        { x: 96, y: 190, w: 888, h: 232, mask: 'rect', r: 4, rot: 0 },
        { x: 96, y: 446, w: 888, h: 232, mask: 'rect', r: 4, rot: 0 },
        { x: 96, y: 702, w: 888, h: 232, mask: 'rect', r: 4, rot: 0 }
      ],
      items: [
        { k: 'brand', text: 'FILM · ROLL 01', x: 96, y: 104, size: 19, family: 'sans', weight: 700, spacing: 7, colorKey: 'accent' },
        { k: 'no', text: 'NO.0001', x: 984, y: 104, size: 19, family: 'mono', weight: 600, colorKey: 'sub', align: 'right' },
        { k: 'kicker', text: 'DESTINATION · 目的地', x: 96, y: 986, size: 20, family: 'sans', weight: 600, spacing: 3, colorKey: 'accent' },
        { k: 'city', text: '京都', x: 96, y: 1020, size: 80, family: 'serif', weight: 800, colorKey: 'ink' },
        { k: 'date', text: '2026.12.24', x: 96, y: 1132, size: 30, family: 'mono', weight: 500, colorKey: 'sub' },
        { k: 'sub', text: '三个胶卷里的秋天', x: 96, y: 1176, size: 24, family: 'serif', weight: 400, colorKey: 'sub' },
        { k: 'footer', text: '想想工作台 · 旅行票根', x: 96, y: 1330, size: 18, family: 'sans', weight: 400, colorKey: 'sub' },
        { k: 'stamp', text: '', x: 330, y: 1302, size: 26, family: 'sans', weight: 700, colorKey: 'accent', align: 'center' },
        { k: 'extra', text: '', x: 96, y: 1280, size: 18, family: 'sans', weight: 400, colorKey: 'sub' }
      ]
    },
    mini: {
      name: '极简', sub: '纯白 · 大留白',
      palette: { paper: '#ffffff', ink: '#1b1b1b', accent: '#b08d57', sub: '#8d8d8d' },
      bg: 'plain',
      decor: { tear: null, tearY: 0, tearX: 0, barcode: null, stamp: null, frame: 1, holes: '', grain: false },
      photos: [{ x: 110, y: 230, w: 860, h: 616, mask: 'rect', r: 2, rot: 0 }],
      items: [
        { k: 'brand', text: 'TRAVEL NOTE', x: 110, y: 116, size: 18, family: 'sans', weight: 700, spacing: 8, colorKey: 'accent' },
        { k: 'no', text: 'NO.0001', x: 970, y: 116, size: 18, family: 'mono', weight: 500, colorKey: 'sub', align: 'right' },
        { k: 'kicker', text: '目的地', x: 110, y: 900, size: 18, family: 'sans', weight: 500, spacing: 3, colorKey: 'sub' },
        { k: 'city', text: '京都', x: 110, y: 936, size: 82, family: 'serif', weight: 700, colorKey: 'ink' },
        { k: 'date', text: '2026.12.24', x: 110, y: 1058, size: 26, family: 'mono', weight: 400, colorKey: 'sub' },
        { k: 'sub', text: '一个人的秋天，走了 18000 步', x: 110, y: 1106, size: 24, family: 'serif', weight: 400, colorKey: 'sub' },
        { k: 'footer', text: '想想工作台 · 旅行票根', x: 110, y: 1338, size: 17, family: 'sans', weight: 400, colorKey: 'sub' },
        { k: 'stamp', text: '', x: 330, y: 1302, size: 26, family: 'sans', weight: 700, colorKey: 'accent', align: 'center' },
        { k: 'extra', text: '', x: 110, y: 1160, size: 18, family: 'sans', weight: 400, colorKey: 'sub' }
      ]
    },
    duo: {
      name: '双图', sub: '上下两张 · 细线分隔',
      palette: { paper: '#f7f1e6', ink: '#2a2118', accent: '#a8833a', sub: '#8a7455' },
      bg: 'paper',
      decor: { tear: null, tearY: 0, tearX: 0, barcode: null, stamp: { x: 900, y: 1290, r: 62 }, frame: 0, holes: '', grain: true },
      photos: SLOT2,
      items: [
        { k: 'brand', text: 'THINK · TRAVEL', x: 72, y: 96, size: 20, family: 'sans', weight: 700, spacing: 6, colorKey: 'accent' },
        { k: 'no', text: 'NO.0001', x: 1008, y: 96, size: 20, family: 'mono', weight: 600, colorKey: 'sub', align: 'right' },
        { k: 'kicker', text: 'DESTINATION · 目的地', x: 72, y: 1024, size: 21, family: 'sans', weight: 600, spacing: 3, colorKey: 'accent' },
        { k: 'city', text: '京都', x: 72, y: 1056, size: 78, family: 'serif', weight: 800, colorKey: 'ink' },
        { k: 'date', text: '2026.12.24', x: 72, y: 1168, size: 30, family: 'mono', weight: 500, colorKey: 'sub' },
        { k: 'sub', text: '两个人的秋天', x: 72, y: 1216, size: 24, family: 'serif', weight: 400, colorKey: 'sub' },
        { k: 'footer', text: '想想工作台 · 旅行票根', x: 72, y: 1340, size: 18, family: 'sans', weight: 400, colorKey: 'sub' },
        { k: 'stamp', text: '旅程', x: 900, y: 1290, size: 24, family: 'sans', weight: 700, colorKey: 'accent', align: 'center' },
        { k: 'extra', text: '', x: 72, y: 1276, size: 18, family: 'sans', weight: 400, colorKey: 'sub' }
      ]
    },
    grid4: {
      name: '四格', sub: '2×2 拼贴 · 适合多图',
      palette: { paper: '#f7f1e6', ink: '#2a2118', accent: '#8a6a3f', sub: '#8a7455' },
      bg: 'paper',
      decor: { tear: null, tearY: 0, tearX: 0, barcode: null, stamp: null, frame: 0, holes: '', grain: true },
      photos: SLOT4,
      items: [
        { k: 'brand', text: 'THINK · TRAVEL', x: 72, y: 96, size: 20, family: 'sans', weight: 700, spacing: 6, colorKey: 'accent' },
        { k: 'no', text: 'NO.0001', x: 1008, y: 96, size: 20, family: 'mono', weight: 600, colorKey: 'sub', align: 'right' },
        { k: 'kicker', text: 'DESTINATION · 目的地', x: 72, y: 1024, size: 21, family: 'sans', weight: 600, spacing: 3, colorKey: 'accent' },
        { k: 'city', text: '京都', x: 72, y: 1056, size: 78, family: 'serif', weight: 800, colorKey: 'ink' },
        { k: 'date', text: '2026.12.24', x: 72, y: 1168, size: 30, family: 'mono', weight: 500, colorKey: 'sub' },
        { k: 'sub', text: '四张照片的秋天', x: 72, y: 1216, size: 24, family: 'serif', weight: 400, colorKey: 'sub' },
        { k: 'footer', text: '想想工作台 · 旅行票根', x: 72, y: 1340, size: 18, family: 'sans', weight: 400, colorKey: 'sub' },
        { k: 'stamp', text: '', x: 330, y: 1302, size: 24, family: 'sans', weight: 700, colorKey: 'accent', align: 'center' },
        { k: 'extra', text: '', x: 72, y: 1276, size: 18, family: 'sans', weight: 400, colorKey: 'sub' }
      ]
    },
    cinema: {
      name: '电影票', sub: '竖分割 · 图占三分之二',
      palette: { paper: '#121010', ink: '#efe7da', accent: '#d7b169', sub: '#9b8f7d' },
      bg: 'paper',
      decor: { tear: 'v', tearX: 792, tearY: 0, barcode: { x: 812, y: 1132, w: 196, h: 74 }, stamp: null, frame: 0, holes: '', grain: true },
      photos: [{ x: 72, y: 168, w: 696, h: 1104, mask: 'rect', r: 8, rot: 0 }],
      items: [
        { k: 'brand', text: 'CINEMA TICKET', x: 812, y: 150, size: 17, family: 'mono', weight: 700, spacing: 3, colorKey: 'accent' },
        { k: 'city', text: '京\n都', x: 812, y: 214, size: 74, family: 'serif', weight: 800, colorKey: 'ink' },
        { k: 'kicker', text: 'DESTINATION', x: 812, y: 520, size: 15, family: 'mono', weight: 600, spacing: 3, colorKey: 'sub' },
        { k: 'date', text: '2026.12.24', x: 812, y: 560, size: 22, family: 'mono', weight: 500, colorKey: 'sub' },
        { k: 'sub', text: '一个人的\n秋天', x: 812, y: 622, size: 24, family: 'serif', weight: 400, colorKey: 'sub' },
        { k: 'no', text: 'NO.0001', x: 812, y: 1060, size: 15, family: 'mono', weight: 600, colorKey: 'sub' },
        { k: 'footer', text: '想想工作台', x: 812, y: 1308, size: 14, family: 'sans', weight: 400, colorKey: 'sub' }
      ]
    },
    receipt: {
      name: '小票', sub: '收据窄条 · 等宽小字',
      palette: { paper: '#fffdf7', ink: '#232019', accent: '#3f6b58', sub: '#8b8578' },
      bg: 'plain',
      decor: { tear: 'h', tearY: 1252, tearX: 0, barcode: { x: 96, y: 1288, w: 300, h: 84 }, stamp: null, frame: 2, holes: '', grain: true },
      photos: [{ x: 96, y: 296, w: 888, h: 496, mask: 'rect', r: 4, rot: 0 }],
      items: [
        { k: 'brand', text: 'TRAVEL RECEIPT', x: 96, y: 104, size: 26, family: 'mono', weight: 700, spacing: 4, colorKey: 'ink' },
        { k: 'no', text: 'NO.0001', x: 984, y: 114, size: 18, family: 'mono', weight: 600, colorKey: 'sub', align: 'right' },
        { k: 'city', text: '京都', x: 96, y: 176, size: 54, family: 'serif', weight: 800, colorKey: 'ink' },
        { k: 'kicker', text: 'CITY OF AUTUMN', x: 96, y: 242, size: 18, family: 'mono', weight: 400, spacing: 3, colorKey: 'sub' },
        { k: 'date', text: 'DATE   2026.12.24', x: 96, y: 832, size: 22, family: 'mono', weight: 400, colorKey: 'sub' },
        { k: 'sub', text: 'NOTE   一个人的秋天，走了 18000 步', x: 96, y: 882, size: 21, family: 'mono', weight: 400, colorKey: 'sub' },
        { k: 'extra', text: 'ITEM .....................  QTY', x: 96, y: 958, size: 20, family: 'mono', weight: 400, colorKey: 'sub' },
        { k: 'extra', text: '照片 .......................   1', x: 96, y: 1002, size: 20, family: 'mono', weight: 400, colorKey: 'sub' },
        { k: 'extra', text: '回忆 ...................  无价', x: 96, y: 1046, size: 20, family: 'mono', weight: 400, colorKey: 'sub' },
        { k: 'extra', text: 'TOTAL ................  ∞', x: 96, y: 1104, size: 24, family: 'mono', weight: 700, colorKey: 'ink' },
        { k: 'footer', text: 'THANK YOU · 想想工作台', x: 96, y: 1174, size: 18, family: 'mono', weight: 400, colorKey: 'sub' }
      ]
    },
    exhibit: {
      name: '展览票', sub: '大字标题 · 单图留白',
      palette: { paper: '#f4f1ea', ink: '#1c1a17', accent: '#7a4b3a', sub: '#7d766b' },
      bg: 'paper',
      decor: { tear: 'h', tearY: 1226, tearX: 0, barcode: null, stamp: { x: 912, y: 1300, r: 58 }, frame: 2, holes: '', grain: true },
      photos: [{ x: 96, y: 404, w: 888, h: 556, mask: 'rect', r: 6, rot: 0 }],
      items: [
        { k: 'brand', text: 'EXHIBITION · 特展', x: 96, y: 108, size: 19, family: 'sans', weight: 700, spacing: 5, colorKey: 'accent' },
        { k: 'no', text: 'NO.0001', x: 984, y: 108, size: 18, family: 'mono', weight: 600, colorKey: 'sub', align: 'right' },
        { k: 'city', text: '京都', x: 96, y: 154, size: 112, family: 'serif', weight: 800, colorKey: 'ink' },
        { k: 'kicker', text: 'THE ART OF AUTUMN · 秋日之庭', x: 96, y: 320, size: 24, family: 'serif', weight: 400, spacing: 1, colorKey: 'sub' },
        { k: 'date', text: '2026.12.24', x: 96, y: 1004, size: 32, family: 'mono', weight: 500, colorKey: 'ink' },
        { k: 'sub', text: '一个人的秋天，走了 18000 步', x: 96, y: 1064, size: 25, family: 'serif', weight: 400, colorKey: 'sub' },
        { k: 'footer', text: '想想工作台 · 旅行票根', x: 96, y: 1300, size: 18, family: 'sans', weight: 400, colorKey: 'sub' }
      ]
    },
    postcard: {
      name: '明信片', sub: '满版图 · 底部信息条',
      palette: { paper: '#fbf8f2', ink: '#26221c', accent: '#9c6b4a', sub: '#847b6d' },
      bg: 'plain',
      decor: { tear: null, tearX: 0, tearY: 0, barcode: null, stamp: { x: 950, y: 1236, r: 50 }, frame: 0, holes: '', grain: true },
      photos: [{ x: 0, y: 0, w: 1080, h: 1048, mask: 'rect', r: 0, rot: 0 }],
      items: [
        { k: 'brand', text: 'THINK · TRAVEL', x: 1008, y: 1086, size: 15, family: 'sans', weight: 700, spacing: 4, colorKey: 'accent', align: 'right' },
        { k: 'no', text: 'NO.0001', x: 1008, y: 1120, size: 15, family: 'mono', weight: 600, colorKey: 'sub', align: 'right' },
        { k: 'city', text: '京都', x: 72, y: 1100, size: 62, family: 'serif', weight: 800, colorKey: 'ink' },
        { k: 'date', text: '2026.12.24', x: 72, y: 1188, size: 25, family: 'mono', weight: 500, colorKey: 'sub' },
        { k: 'sub', text: '一个人的秋天', x: 72, y: 1240, size: 23, family: 'serif', weight: 400, colorKey: 'sub' },
        { k: 'footer', text: '想想工作台 · 旅行票根', x: 1008, y: 1352, size: 14, family: 'sans', weight: 400, colorKey: 'sub', align: 'right' }
      ]
    }
  };

  const TPL_ORDER = ['retro', 'board', 'admit', 'perf', 'cinema', 'receipt', 'exhibit', 'postcard', 'film', 'mini', 'duo', 'grid4'];


  const MASKS = [['rect', '圆角'], ['circle', '圆形'], ['arch', '拱形'], ['polaroid', '拍立得'], ['film', '胶片'], ['torn', '撕纸']];
  const TONES = [['normal', '原图'], ['warm', '暖调'], ['cool', '冷调'], ['mono', '黑白']];
  const INSETS = {
    rect: { l: 0, t: 0, r: 0, b: 0 },
    circle: { l: 0, t: 0, r: 0, b: 0 },
    arch: { l: 0, t: 0, r: 0, b: 0 },
    torn: { l: 0, t: 0, r: 0, b: 0 },
    polaroid: { l: 22, t: 22, r: 22, b: 82 },
    film: { l: 14, t: 46, r: 14, b: 46 }
  };

  const PALETTES = [
    { name: '米纸', paper: '#f6efe1', ink: '#2d1f15', accent: '#a8833a', sub: '#8a7455' },
    { name: '深棕', paper: '#2b1c15', ink: '#f6ead6', accent: '#c9a35a', sub: '#b99a6a' },
    { name: '墨蓝', paper: '#16242c', ink: '#f1ece2', accent: '#c9a35a', sub: '#93a7ae' },
    { name: '砖红', paper: '#fbf1e8', ink: '#3a1d16', accent: '#c8613f', sub: '#8a6a5a' },
    { name: '胶片黑', paper: '#131110', ink: '#f2ece3', accent: '#d8b26a', sub: '#a2937f' },
    { name: '冷白', paper: '#ffffff', ink: '#1b1b1b', accent: '#b08d57', sub: '#8d8d8d' },
    { name: '莫兰迪', paper: '#e9e4dc', ink: '#46413a', accent: '#a8968a', sub: '#857d72' },
    { name: '奶油', paper: '#fdf6e7', ink: '#3b3226', accent: '#d8a86a', sub: '#a4937a' },
    { name: '鼠尾草', paper: '#edf1e9', ink: '#2f3a30', accent: '#7f9a7a', sub: '#8b9686' },
    { name: '雾蓝', paper: '#e9f0f2', ink: '#233038', accent: '#6d99a8', sub: '#8a9aa1' },
    { name: '牛皮', paper: '#d8b98d', ink: '#3a2a17', accent: '#8a5c2e', sub: '#6f5133' },
    { name: '酒红', paper: '#4a1414', ink: '#f6e8dc', accent: '#d8a86a', sub: '#c0968a' }
  ];
  const BGS = [['paper', '纸纹'], ['plain', '纯色'], ['grid', '网格'], ['dots', '点阵'], ['gradient', '渐变'], ['kraft', '牛皮'], ['linen', '布纹']];
  const DECORS = [['tear', '撕口'], ['barcode', '条码'], ['stamp', '邮戳'], ['grain', '噪点'], ['frame', '边框'], ['holes', '齿孔'], ['tape', '胶带'], ['corner', '角标'], ['stitch', '缝线'], ['hole', '挂孔']];
  const STICKERS = ['✈️', '🎫', '🎟️', '🏷️', '🗺️', '📍', '🧭', '🚂', '🚏', '⛵', '🌴', '🗻', '🌅', '🌊', '🍁', '🌸', '⛰️', '☕', '📷', '🧳', '🖋️', '📮', '⭐', '❤️'];

  /* ---------------- 状态 ---------------- */
  let stageEl, canvas, ctx, layer, layerCtx, inlineWrap, inlineEl;
  let design = null;
  let selection = null;        // {kind:'photo'|'text', id}
  let editingId = null;        // 正在就地编辑的文字
  let editingRecordId = null;  // 正在编辑的历史票根
  let layerDirty = true;
  let drag = null, gesture = null;
  const pointers = new Map();
  const IMG = new Map();       // photoId -> HTMLImageElement / ImageBitmap
  const BLOBS = new Map();     // photoId -> Blob
  let undoStack = [];
  let draftTimer = null;

  function userKey() {
    let u = window.__wbUser;
    if (!u) {
      try {
        const k = Object.keys(localStorage).find(x => x.indexOf('think-workbench-') === 0);
        if (k) u = k.slice('think-workbench-'.length);
      } catch (e) { /* 忽略 */ }
    }
    return 'think-ticket-draft-' + (u || 'guest');
  }

  function buildDesign(key) {
    const t = TPL[key] || TPL.retro;
    return {
      v: 3,
      tpl: key in TPL ? key : 'retro',
      palette: { ...t.palette },
      bg: t.bg,
      decor: JSON.parse(JSON.stringify(t.decor)),
      photos: t.photos.map(s => ({
        id: uid('ph_'), x: s.x, y: s.y, w: s.w, h: s.h, r: s.r ?? 14, rot: s.rot || 0,
        mask: s.mask || 'rect', zoom: 1, ox: 0, oy: 0, alpha: 1, tone: 'normal', shadow: true, z: 0, hidden: false
      })),
      items: t.items.map(i => ({ ...i, id: uid('it_'), alpha: 1, rot: 0, hidden: false, spacing: i.spacing || 0 }))
    };
  }

  /* 兼容 v1 / v2 老记录 */
  function migrate(old) {
    if (!old) return buildDesign('retro');
    if (old.v === 3 && Array.isArray(old.photos) && Array.isArray(old.items)) return old;
    const base = buildDesign(TPL[old.tpl] ? old.tpl : 'retro');
    if (Array.isArray(old.items)) {
      base.items = old.items.map(i => ({ ...i, id: i.id || uid('it_'), alpha: i.alpha ?? 1, rot: i.rot || 0, hidden: !!i.hidden }));
    }
    if (old.photo) {
      const p = old.photo;
      base.photos = [{
        id: p.id || uid('ph_'), x: p.x, y: p.y, w: p.w, h: p.h, r: p.r ?? 16, rot: 0,
        mask: 'rect', zoom: p.zoom || 1, ox: p.ox || 0, oy: p.oy || 0, alpha: 1, tone: 'normal', shadow: true, z: 0, hidden: !!p.hidden
      }];
    }
    if (old.palette) base.palette = { ...base.palette, ...old.palette };
    if (old.bg) base.bg = old.bg;
    if (old.decor) base.decor = { ...base.decor, ...old.decor };
    return base;
  }

  /* ---------------- 图层：静态底 ---------------- */
  function paintBg(c) {
    const p = design.palette;
    c.save();
    if (design.bg === 'gradient') {
      const g = c.createLinearGradient(0, 0, W * .35, H);
      g.addColorStop(0, rgba(p.accent, .16));
      g.addColorStop(.55, rgba(p.paper, 0));
      g.addColorStop(1, rgba(p.ink, .10));
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
    } else if (design.bg === 'grid') {
      c.strokeStyle = rgba(p.ink, .09);
      c.lineWidth = 1.6;
      for (let x = 60; x < W; x += 54) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); }
      for (let y = 60; y < H; y += 54) { c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); }
    } else if (design.bg === 'dots') {
      c.fillStyle = rgba(p.ink, .11);
      for (let y = 46; y < H; y += 46) {
        for (let x = 46; x < W; x += 46) { c.beginPath(); c.arc(x, y, 2.4, 0, Math.PI * 2); c.fill(); }
      }
    }
    if (design.bg === 'kraft') {
      const rand = mulberry32(hash(p.paper + 'kraft'));
      c.strokeStyle = rgba(p.ink, .08);
      c.lineWidth = 1.2;
      for (let i = 0; i < 240; i++) {
        const x = rand() * W, y = rand() * H, len = 30 + rand() * 140;
        c.beginPath(); c.moveTo(x, y); c.lineTo(x + len * .6, y + (rand() - .5) * 14); c.stroke();
      }
      for (let i = 0; i < 700; i++) {
        const x = rand() * W, y = rand() * H;
        c.fillStyle = rgba(p.ink, .05 + rand() * .07);
        c.fillRect(x, y, 2 + rand() * 2, 2 + rand() * 2);
      }
    } else if (design.bg === 'linen') {
      c.strokeStyle = rgba(p.ink, .055);
      c.lineWidth = 1;
      for (let d = -H; d < W; d += 7) {
        c.beginPath(); c.moveTo(d, 0); c.lineTo(d + H, H); c.stroke();
        c.beginPath(); c.moveTo(d + H, 0); c.lineTo(d, H); c.stroke();
      }
    }

    if (design.bg === 'paper') {
      // 纸纤维 + 四角压暗
      const rand = mulberry32(hash(p.paper + design.tpl));
      c.strokeStyle = rgba(p.ink, .045);
      c.lineWidth = 1;
      for (let i = 0; i < 90; i++) {
        const x = rand() * W, y = rand() * H, len = 20 + rand() * 90;
        c.beginPath(); c.moveTo(x, y); c.lineTo(x + len, y + (rand() - .5) * 8); c.stroke();
      }
      const vg = c.createRadialGradient(W / 2, H / 2, H * .25, W / 2, H / 2, H * .78);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(1, rgba(p.ink, .07));
      c.fillStyle = vg;
      c.fillRect(0, 0, W, H);
    }
    c.restore();
  }

  function paintHoles(c) {
    const r = 15, gap = 34;
    c.save();
    c.globalCompositeOperation = 'destination-out';
    for (let x = gap; x < W; x += gap) {
      c.beginPath(); c.arc(x, 0, r, 0, Math.PI * 2); c.fill();
      c.beginPath(); c.arc(x, H, r, 0, Math.PI * 2); c.fill();
    }
    for (let y = gap; y < H; y += gap) {
      c.beginPath(); c.arc(0, y, r, 0, Math.PI * 2); c.fill();
      c.beginPath(); c.arc(W, y, r, 0, Math.PI * 2); c.fill();
    }
    c.restore();
  }

  function paintFilmHoles(c) {
    const p = design.palette;
    c.save();
    c.globalCompositeOperation = 'destination-out';
    for (let x = 26; x < W - 20; x += 52) {
      rr(c, x, 8, 30, 22, 5); c.fill();
      rr(c, x, H - 30, 30, 22, 5); c.fill();
    }
    c.restore();
    c.save();
    c.strokeStyle = rgba(p.ink, .18);
    c.lineWidth = 2;
    c.beginPath(); c.moveTo(0, 34); c.lineTo(W, 34); c.stroke();
    c.beginPath(); c.moveTo(0, H - 34); c.lineTo(W, H - 34); c.stroke();
    c.restore();
  }

  function paintTear(c) {
    const p = design.palette, d = design.decor;
    c.save();
    c.strokeStyle = rgba(p.ink, .34);
    c.lineWidth = 2.4;
    c.setLineDash([14, 12]);
    if (d.tear === 'h') {
      const y = d.tearY || 1150;
      c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke();
      c.setLineDash([]);
      c.globalCompositeOperation = 'destination-out';
      c.beginPath(); c.arc(0, y, 26, 0, Math.PI * 2); c.fill();
      c.beginPath(); c.arc(W, y, 26, 0, Math.PI * 2); c.fill();
    } else if (d.tear === 'v') {
      const x = d.tearX || 744;
      c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke();
      c.setLineDash([]);
      c.globalCompositeOperation = 'destination-out';
      c.beginPath(); c.arc(x, 0, 26, 0, Math.PI * 2); c.fill();
      c.beginPath(); c.arc(x, H, 26, 0, Math.PI * 2); c.fill();
    }
    c.restore();
  }

  function paintBarcode(c) {
    const p = design.palette, b = design.decor.barcode;
    const seed = (design.items.find(i => i.k === 'no') || {}).text || 'NO.0001';
    const rand = mulberry32(hash(design.tpl + seed));
    c.save();
    c.fillStyle = rgba(p.ink, .88);
    let x = b.x;
    const end = b.x + b.w;
    while (x < end - 2) {
      const w = 2 + Math.floor(rand() * 7);
      if (rand() > .32) c.fillRect(x, b.y, w, b.h);
      x += w + 2 + Math.floor(rand() * 5);
    }
    c.restore();
  }

  function paintStamp(c) {
    const p = design.palette, st = design.decor.stamp;
    if (!st) return;
    const stampItem = design.items.find(i => i.k === 'stamp' && !i.hidden);
    const dateText = (design.items.find(i => i.k === 'date') || {}).text || '';
    const m = String(dateText).match(/(\d{1,2})[.\-/](\d{1,2})/);
    const short = m ? pad2(m[1]) + '.' + pad2(m[2]) : dotDate(todayStr()).slice(5);
    const label = String((stampItem && stampItem.text) || '').replace(/\n/g, '');
    const R = st.r;

    c.save();
    c.translate(st.x, st.y);
    c.rotate(-8 * Math.PI / 180);
    c.strokeStyle = rgba(p.accent, .8);
    c.fillStyle = rgba(p.accent, .92);

    // 外圈实线 + 内圈虚线，更像真邮戳
    c.lineWidth = 3;
    c.beginPath(); c.arc(0, 0, R, 0, Math.PI * 2); c.stroke();
    c.lineWidth = 1.8;
    c.setLineDash([6, 6]);
    c.beginPath(); c.arc(0, 0, R - 9, 0, Math.PI * 2); c.stroke();
    c.setLineDash([]);

    c.textAlign = 'center';
    c.textBaseline = 'middle';

    if (label) {
      // 城市名自动缩字，长名字也不会顶出圈外
      let size = Math.round(R * .42);
      const maxW = R * 1.32;
      c.font = `700 ${size}px ${FAM.sans}`;
      while (c.measureText(label).width > maxW && size > 10) {
        size -= 1;
        c.font = `700 ${size}px ${FAM.sans}`;
      }
      c.fillText(label, 0, -R * .16);
    }
    // 日期行
    c.font = `600 ${Math.round(R * .26)}px ${FAM.mono || FAM.sans}`;
    c.fillText(short, 0, label ? R * .42 : 0);

    // 上下两条短弧线，模拟邮戳的“齿”
    c.lineWidth = 2;
    c.beginPath(); c.arc(0, 0, R - 9, Math.PI * 1.12, Math.PI * 1.38); c.stroke();
    c.beginPath(); c.arc(0, 0, R - 9, Math.PI * 1.62, Math.PI * 1.88); c.stroke();
    c.restore();
  }

  /* 缝线：内缩一圈虚线 */
  function paintStitch(c) {
    const p = design.palette;
    c.save();
    c.strokeStyle = rgba(p.sub, .55);
    c.lineWidth = 2.4;
    c.setLineDash([11, 11]);
    rr(c, 60, 60, W - 120, H - 120, 14);
    c.stroke();
    c.setLineDash([]);
    c.restore();
  }

  /* 挂孔：顶部中央打一个真孔 */
  function paintPunchHole(c) {
    c.save();
    c.globalCompositeOperation = 'destination-out';
    c.beginPath(); c.arc(W / 2, 46, 26, 0, Math.PI * 2); c.fill();
    c.restore();
    c.save();
    c.strokeStyle = rgba(design.palette.ink, .18);
    c.lineWidth = 2;
    c.beginPath(); c.arc(W / 2, 46, 30, 0, Math.PI * 2); c.stroke();
    c.restore();
  }

  /* 胶带：压在照片左上角的一段和纸胶带 */
  function paintTape(c) {
    const p = design.photos.filter(x => !x.hidden).sort((a, b) => (a.z || 0) - (b.z || 0))[0];
    if (!p) return;
    const acc = design.palette.accent;
    c.save();
    c.translate(p.x + 34, p.y + 8);
    c.rotate(-24 * Math.PI / 180);
    const tw = 210, th = 58;
    c.globalAlpha = .62;
    c.shadowColor = 'rgba(30,18,8,.18)';
    c.shadowBlur = 10;
    c.shadowOffsetY = 4;
    const g = c.createLinearGradient(0, -th / 2, 0, th / 2);
    g.addColorStop(0, rgba(acc, .62));
    g.addColorStop(.5, rgba(acc, .40));
    g.addColorStop(1, rgba(acc, .55));
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(-tw / 2, -th / 2 + 3);
    for (let i = 0; i <= 8; i++) c.lineTo(-tw / 2 + (tw / 8) * i, -th / 2 + (noise1(i * 3.1) - .5) * 4);
    for (let i = 0; i <= 4; i++) c.lineTo(tw / 2 + (noise1(i * 5.7) - .5) * 5, -th / 2 + (th / 4) * i);
    for (let i = 8; i >= 0; i--) c.lineTo(-tw / 2 + (tw / 8) * i, th / 2 + (noise1(i * 2.3 + 7) - .5) * 4);
    for (let i = 4; i >= 0; i--) c.lineTo(-tw / 2 + (noise1(i * 4.9 + 2) - .5) * 5, -th / 2 + (th / 4) * i);
    c.closePath();
    c.fill();
    c.restore();
  }

  /* 角标：四角 L 型对位角 */
  function paintCornerMarks(c) {
    const p = design.palette;
    c.save();
    c.strokeStyle = rgba(p.accent, .9);
    c.lineWidth = 3.5;
    c.lineCap = 'square';
    const pad = 24, len = 36;
    const pts = [
      [pad, pad, 1, 1], [W - pad, pad, -1, 1],
      [pad, H - pad, 1, -1], [W - pad, H - pad, -1, -1]
    ];
    pts.forEach(([x, y, sx, sy]) => {
      c.beginPath();
      c.moveTo(x, y + sy * len);
      c.lineTo(x, y);
      c.lineTo(x + sx * len, y);
      c.stroke();
    });
    c.restore();
  }

  /* 压在照片上面的装饰：邮戳 / 胶带 / 角标 */
  function paintOverlay(c) {
    if (design.decor.stamp) paintStamp(c);
    if (design.decor.tape) paintTape(c);
    if (design.decor.corner) paintCornerMarks(c);
  }

  function paintGrain(c) {
    const p = design.palette;
    const rand = mulberry32(hash(design.tpl + 'grain'));
    c.save();
    for (let i = 0; i < 2600; i++) {
      const x = rand() * W, y = rand() * H;
      c.fillStyle = rgba(p.ink, .035 + rand() * .05);
      c.fillRect(x, y, 1.6, 1.6);
    }
    c.restore();
  }

  function paintBase() {
    const c = layerCtx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = 'source-over';
    c.clearRect(0, 0, W, H);
    const p = design.palette;

    c.fillStyle = p.paper;
    c.fillRect(0, 0, W, H);
    paintBg(c);

    const fr = design.decor.frame || 0;
    if (fr >= 1) { c.strokeStyle = rgba(p.accent, .55); c.lineWidth = 3; c.strokeRect(40, 40, W - 80, H - 80); }
    if (fr >= 2) { c.strokeStyle = rgba(p.accent, .75); c.lineWidth = 5; c.strokeRect(54, 54, W - 108, H - 108); }

    if (design.decor.holes === 'edge') paintHoles(c);
    else if (design.decor.holes === 'film') paintFilmHoles(c);
    if (design.decor.hole) paintPunchHole(c);
    if (design.decor.stitch) paintStitch(c);
    if (design.decor.tear) paintTear(c);
    if (design.decor.barcode) paintBarcode(c);
    if (design.decor.grain) paintGrain(c);

    // 纸边：一圈很淡的描边，导出时更像实物
    c.strokeStyle = rgba(p.ink, .10);
    c.lineWidth = 2;
    c.strokeRect(1, 1, W - 2, H - 2);

    layerDirty = false;
  }

  /* ---------------- 画照片 ---------------- */
  const TONE_FILTER = { normal: '', warm: 'sepia(.22) saturate(1.12)', cool: 'saturate(1.06) hue-rotate(-10deg)', mono: 'grayscale(1) contrast(1.06)' };

  function archPath(c, x, y, w, h) {
    const r = w / 2;
    c.beginPath();
    c.moveTo(x, y + h);
    c.lineTo(x, y + Math.min(r, h));
    c.arc(x + r, y + Math.min(r, h), r, Math.PI, 0);
    c.lineTo(x + w, y + h);
    c.closePath();
  }

  function tornPath(c, x, y, w, h) {
    const step = 26, jitter = 8;
    c.beginPath();
    c.moveTo(x, y);
    for (let px = x; px < x + w - step; px += step) c.lineTo(px + step, y + (noise1(px * .37) - .5) * jitter);
    c.lineTo(x + w, y);
    for (let py = y; py < y + h - step; py += step) c.lineTo(x + w + (noise1(py * .51 + 9) - .5) * jitter, py + step);
    c.lineTo(x + w, y + h);
    for (let px = x + w; px > x + step; px -= step) c.lineTo(px - step, y + h + (noise1(px * .43 + 3) - .5) * jitter);
    c.lineTo(x, y + h);
    for (let py = y + h; py > y + step; py -= step) c.lineTo(x + (noise1(py * .29 + 7) - .5) * jitter, py - step);
    c.closePath();
  }

  function photoOffset(p, ins, iw, ih) {
    const im = IMG.get(p.id);
    if (!im) return null;
    const scale = Math.max(iw / im.width, ih / im.height) * (p.zoom || 1);
    const dw = im.width * scale, dh = im.height * scale;
    const maxX = Math.max(0, (dw - iw) / 2), maxY = Math.max(0, (dh - ih) / 2);
    return { im, dw, dh, maxX, maxY, ox: clamp(p.ox || 0, -maxX, maxX), oy: clamp(p.oy || 0, -maxY, maxY) };
  }

  function drawPhoto(c, p) {
    const w = p.w, h = p.h;
    const cx = p.x + w / 2, cy = p.y + h / 2;
    const ins = INSETS[p.mask] || INSETS.rect;

    c.save();
    c.globalAlpha = p.alpha == null ? 1 : p.alpha;
    c.translate(cx, cy);
    c.rotate((p.rot || 0) * Math.PI / 180);
    const x = -w / 2, y = -h / 2;

    if (p.shadow) {
      c.shadowColor = 'rgba(25,15,8,.30)';
      c.shadowBlur = 26;
      c.shadowOffsetY = 12;
    }

    if (p.mask === 'polaroid') {
      c.fillStyle = '#fdfbf6';
      rr(c, x, y, w, h, 10); c.fill();
    } else if (p.mask === 'film') {
      c.fillStyle = '#0f0d0b';
      rr(c, x, y, w, h, 6); c.fill();
    } else if (p.mask === 'torn') {
      c.fillStyle = '#fffdf7';
      tornPath(c, x - 7, y - 7, w + 14, h + 14); c.fill();
    }
    c.shadowColor = 'transparent';
    c.shadowBlur = 0;
    c.shadowOffsetY = 0;

    const ix = x + ins.l, iy = y + ins.t, iw = w - ins.l - ins.r, ih = h - ins.t - ins.b;

    c.save();
    if (p.mask === 'circle') { c.beginPath(); c.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2); }
    else if (p.mask === 'arch') archPath(c, ix, iy, iw, ih);
    else if (p.mask === 'torn') tornPath(c, ix, iy, iw, ih);
    else rr(c, ix, iy, iw, ih, p.mask === 'polaroid' ? 3 : (p.mask === 'film' ? 2 : (p.r ?? 14)));
    c.clip();

    c.fillStyle = '#ded2bd';
    c.fillRect(ix, iy, iw, ih);

    const info = photoOffset(p, ins, iw, ih);
    if (info) {
      const dx = ix + (iw - info.dw) / 2 + info.ox;
      const dy = iy + (ih - info.dh) / 2 + info.oy;
      const f = TONE_FILTER[p.tone || 'normal'];
      if (f && CAN_FILTER) c.filter = f;
      try { c.drawImage(info.im, dx, dy, info.dw, info.dh); } catch (e) { /* 忽略 */ }
      c.filter = 'none';
    } else {
      c.fillStyle = 'rgba(80,60,40,.45)';
      c.font = `500 ${Math.round(clamp(Math.min(iw, ih) * .06, 16, 34))}px ${FAM.sans}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('点「＋ 照片」放照片', ix + iw / 2, iy + ih / 2);
    }
    c.restore();

    if (p.mask === 'film') {
      c.fillStyle = 'rgba(250,246,238,.92)';
      const n = Math.max(6, Math.round(w / 70));
      const bw = (w - 32) / n;
      for (let i = 0; i < n; i++) {
        const sx = x + 16 + i * bw;
        rr(c, sx, y + 9, bw * .46, 26, 5); c.fill();
        rr(c, sx, y + h - 35, bw * .46, 26, 5); c.fill();
      }
    }

    if (p.mask === 'polaroid' && p.caption) {
      c.fillStyle = rgba(design.palette.ink, .8);
      c.font = `500 ${Math.round(clamp(w * .045, 14, 26))}px ${FAM.sans}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(String(p.caption).slice(0, 24), 0, y + h - 40);
    }

    c.restore();
  }

  /* ---------------- 画文字 ---------------- */
  function drawItem(c, item) {
    if (item.hidden || !item.text || item.id === editingId) return;
    // 邮戳开启时，邮戳文字由 paintStamp 统一绘制，避免重复叠字
    if (item.k === 'stamp' && design.decor.stamp) return;
    const box = textBox(item);
    c.save();
    c.globalAlpha = item.alpha == null ? 1 : item.alpha;
    c.translate(box.x + box.w / 2, box.y + box.h / 2);
    c.rotate((item.rot || 0) * Math.PI / 180);
    setFont(c, item);
    c.textAlign = 'left';
    c.textBaseline = 'top';
    c.fillStyle = colorOf(item);
    const gap = item.spacing || 0;
    const lines = linesOf(item);
    lines.forEach((line, i) => {
      const chars = Array.from(line);
      let lw = 0;
      chars.forEach(ch => { lw += c.measureText(ch).width + gap; });
      if (chars.length) lw -= gap;
      let sx = -box.w / 2;
      if (item.align === 'center') sx = -lw / 2;
      else if (item.align === 'right') sx = box.w / 2 - lw;
      let px = sx;
      const py = -box.h / 2 + i * box.lh;
      chars.forEach(ch => { c.fillText(ch, px, py); px += c.measureText(ch).width + gap; });
    });
    c.restore();
  }

  /* ---------------- 选中框 ---------------- */
  function selectedEl() {
    if (!selection) return null;
    if (selection.kind === 'photo') return design.photos.find(p => p.id === selection.id) || null;
    return design.items.find(i => i.id === selection.id) || null;
  }
  function elBox(el, kind) {
    if (kind === 'photo') return { cx: el.x + el.w / 2, cy: el.y + el.h / 2, w: el.w, h: el.h };
    const b = textBox(el);
    return { cx: b.x + b.w / 2, cy: b.y + b.h / 2, w: b.w, h: b.h };
  }

  function drawSelection(c) {
    const el = selectedEl();
    if (!el || (typeof el.text === 'string' && !el.text)) return;
    const box = elBox(el, selection.kind);
    c.save();
    c.translate(box.cx, box.cy);
    c.rotate((el.rot || 0) * Math.PI / 180);
    c.strokeStyle = 'rgba(201,163,90,.95)';
    c.lineWidth = 3;
    c.setLineDash([13, 9]);
    c.strokeRect(-box.w / 2 - 4, -box.h / 2 - 4, box.w + 8, box.h + 8);
    c.setLineDash([]);

    // 缩放手柄
    c.beginPath(); c.arc(box.w / 2, box.h / 2, 17, 0, Math.PI * 2);
    c.fillStyle = '#fffaf0'; c.fill();
    c.strokeStyle = '#c9a35a'; c.lineWidth = 3.4; c.stroke();
    c.beginPath(); c.arc(box.w / 2, box.h / 2, 6, 0, Math.PI * 2);
    c.fillStyle = '#c9a35a'; c.fill();

    // 旋转手柄
    const ry = -box.h / 2 - 54;
    c.beginPath(); c.moveTo(0, -box.h / 2 - 4); c.lineTo(0, ry + 18);
    c.strokeStyle = 'rgba(201,163,90,.9)'; c.lineWidth = 2.4; c.stroke();
    c.beginPath(); c.arc(0, ry, 19, 0, Math.PI * 2);
    c.fillStyle = '#fffaf0'; c.fill();
    c.strokeStyle = '#c9a35a'; c.lineWidth = 3; c.stroke();
    c.fillStyle = '#a8833a';
    c.font = `600 20px ${FAM.sans}`;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('⟳', 0, ry + 1);
    c.restore();
  }

  /* ---------------- 渲染 ---------------- */
  function render() {
    if (!ctx) return;
    if (layerDirty) paintBase();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(layer, 0, 0);

    design.photos.filter(p => !p.hidden)
      .slice().sort((a, b) => (a.z || 0) - (b.z || 0))
      .forEach(p => drawPhoto(ctx, p));

    paintOverlay(ctx);

    design.items.forEach(it => drawItem(ctx, it));

    if (!design.photos.some(p => !p.hidden)) {
      const s = (TPL[design.tpl] || TPL.retro).photos[0] || SLOT1[0];
      ctx.save();
      ctx.strokeStyle = 'rgba(90,70,50,.35)';
      ctx.lineWidth = 3;
      ctx.setLineDash([16, 12]);
      rr(ctx, s.x, s.y, s.w, s.h, s.r || 14);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(90,70,50,.55)';
      ctx.font = `500 32px ${FAM.sans}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('点「＋ 照片」放一张旅行照', s.x + s.w / 2, s.y + s.h / 2);
      ctx.restore();
    }

    drawSelection(ctx);
    if (DBG && stageEl) {
      stageEl.dataset.dbg = design.tpl + ' :: ' + design.photos.map(p =>
        [Math.round(p.x), Math.round(p.y), Math.round(p.w), Math.round(p.h), IMG.has(p.id) ? 1 : 0, p.mask, p.z].join('/')).join(' | ');
    }
  }

  function renderTo(c, scale) {
    if (layerDirty) paintBase();
    c.save();
    c.scale(scale, scale);
    c.drawImage(layer, 0, 0);
    design.photos.filter(p => !p.hidden)
      .slice().sort((a, b) => (a.z || 0) - (b.z || 0))
      .forEach(p => drawPhoto(c, p));
    paintOverlay(c);
    design.items.forEach(it => drawItem(c, it));
    c.restore();
  }

  /* ---------------- 命中 ---------------- */
  function toCanvas(e) {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H };
  }
  function localPoint(box, rot, p) {
    const a = -(rot || 0) * Math.PI / 180;
    const dx = p.x - box.cx, dy = p.y - box.cy;
    return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
  }

  function hitAt(p) {
    if (selection) {
      const el = selectedEl();
      if (el && !(typeof el.text === 'string' && !el.text)) {
        const box = elBox(el, selection.kind);
        const l = localPoint(box, el.rot, p);
        if (Math.hypot(l.x - box.w / 2, l.y - box.h / 2) < 48) return { handle: 'resize', kind: selection.kind, id: selection.id };
        if (Math.hypot(l.x, l.y - (-box.h / 2 - 54)) < 48) return { handle: 'rotate', kind: selection.kind, id: selection.id };
      }
    }
    for (let i = design.items.length - 1; i >= 0; i--) {
      const it = design.items[i];
      if (it.hidden || !it.text) continue;
      const box = elBox(it, 'text');
      const l = localPoint(box, it.rot, p);
      if (Math.abs(l.x) <= box.w / 2 + 12 && Math.abs(l.y) <= box.h / 2 + 8) return { kind: 'text', id: it.id };
    }
    const photos = design.photos.filter(ph => !ph.hidden).slice().sort((a, b) => (b.z || 0) - (a.z || 0));
    for (const ph of photos) {
      const box = elBox(ph, 'photo');
      const l = localPoint(box, ph.rot, p);
      if (Math.abs(l.x) <= box.w / 2 && Math.abs(l.y) <= box.h / 2) return { kind: 'photo', id: ph.id };
    }
    return null;
  }

  /* ---------------- 撤销 ---------------- */
  function snap() {
    try {
      undoStack.push(JSON.stringify(design));
      if (undoStack.length > 40) undoStack.shift();
    } catch (e) { /* 忽略 */ }
  }
  function undo() {
    if (!undoStack.length) { toast('没有可撤销的步骤'); return; }
    try {
      design = JSON.parse(undoStack.pop());
      selection = null;
      layerDirty = true;
      render();
      syncPanel();
      queueDraftSave();
      toast('已撤销');
    } catch (e) { /* 忽略 */ }
  }

  /* ---------------- 交互 ---------------- */
  let dragSnapped = false;

  function onDown(e) {
    if (inlineWrap && !inlineWrap.hidden) commitInline();
    try { canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId); } catch (_) { }
    const p = toCanvas(e);
    pointers.set(e.pointerId, p);

    if (pointers.size === 2) {
      const el = selectedEl();
      if (el) {
        const pts = Array.from(pointers.values());
        const [a, b] = pts;
        gesture = {
          dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
          ang: Math.atan2(b.y - a.y, b.x - a.x),
          kind: selection.kind,
          id: selection.id,
          base: selection.kind === 'photo'
            ? { w: el.w, h: el.h, rot: el.rot || 0 }
            : { size: el.size, rot: el.rot || 0 }
        };
        snap();
      }
      drag = null;
      return;
    }

    const hit = hitAt(p);
    if (!hit) {
      selection = null;
      render();
      syncPanel();
      return;
    }

    if (hit.handle) {
      const el = selectedEl();
      const box = elBox(el, hit.kind);
      drag = {
        type: hit.handle, kind: hit.kind, id: hit.id, start: p, box,
        base: hit.kind === 'photo' ? { w: el.w, h: el.h } : { size: el.size },
        rot0: el.rot || 0
      };
      snap();
      return;
    }

    selection = { kind: hit.kind, id: hit.id };
    const el = selectedEl();
    drag = {
      type: 'move', kind: hit.kind, id: hit.id, start: p,
      ox: el.x, oy: el.y,
      pan: e.shiftKey && hit.kind === 'photo',
      ox0: el.ox || 0, oy0: el.oy || 0
    };
    snap();
    render();
    syncPanel();
  }

  function applyGesture() {
    const el = selectedEl();
    if (!el || !gesture) return;
    const pts = Array.from(pointers.values());
    if (pts.length < 2) return;
    const [a, b] = pts;
    const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const k = clamp(dist / gesture.dist, .2, 5);
    const dAng = (ang - gesture.ang) * 180 / Math.PI;
    if (gesture.kind === 'photo') {
      el.w = Math.round(clamp(gesture.base.w * k, 120, W));
      el.h = Math.round(clamp(gesture.base.h * k, 120, H));
      el.rot = Math.round(gesture.base.rot + dAng);
    } else {
      el.size = Math.round(clamp(gesture.base.size * k, 10, 240));
      el.rot = Math.round(gesture.base.rot + dAng);
    }
  }

  function onMove(e) {
    if (!pointers.has(e.pointerId)) return;
    const p = toCanvas(e);
    pointers.set(e.pointerId, p);
    if (gesture) { applyGesture(); render(); return; }
    if (!drag) return;
    const el = selectedEl();
    if (!el) return;
    const dx = p.x - drag.start.x, dy = p.y - drag.start.y;

    if (drag.type === 'move') {
      if (drag.pan) {
        el.ox = drag.ox0 + dx;
        el.oy = drag.oy0 + dy;
        const ins = INSETS[el.mask] || INSETS.rect;
        const info = photoOffset(el, ins, el.w - ins.l - ins.r, el.h - ins.t - ins.b);
        if (info) { el.ox = clamp(el.ox, -info.maxX, info.maxX); el.oy = clamp(el.oy, -info.maxY, info.maxY); }
      } else {
        el.x = Math.round(drag.ox + dx);
        el.y = Math.round(drag.oy + dy);
      }
    } else if (drag.type === 'resize') {
      const box = drag.box;
      const l = localPoint(box, el.rot, p);
      const baseDist = Math.hypot(box.w / 2, box.h / 2) || 1;
      const k = clamp(Math.hypot(l.x, l.y) / baseDist, .18, 6);
      if (drag.kind === 'photo') {
        const w = clamp(drag.base.w * k, 120, W);
        const h = clamp(drag.base.h * k, 120, H);
        el.w = Math.round(w); el.h = Math.round(h);
        el.x = Math.round(box.cx - w / 2);
        el.y = Math.round(box.cy - h / 2);
      } else {
        el.size = Math.round(clamp(drag.base.size * k, 10, 240));
      }
    } else if (drag.type === 'rotate') {
      const box = drag.box;
      let rot = Math.atan2(p.y - box.cy, p.x - box.cx) * 180 / Math.PI + 90;
      const near = Math.round(rot / 15) * 15;
      if (Math.abs(rot - near) < 5) rot = near;
      el.rot = Math.round(clamp(rot, -180, 180));
    }
    render();
  }

  function onUp(e) {
    if (e && e.pointerId != null) pointers.delete(e.pointerId);
    if (pointers.size < 2) gesture = null;
    if (drag) {
      drag = null;
      syncPanel();
      queueDraftSave();
      render();
    }
  }

  function onWheel(e) {
    const el = selectedEl();
    if (!el) return;
    e.preventDefault();
    if (selection.kind === 'photo') {
      if (e.ctrlKey || e.metaKey) el.rot = Math.round(clamp((el.rot || 0) + (e.deltaY > 0 ? 6 : -6), -180, 180));
      else el.zoom = clamp((el.zoom || 1) * (1 - e.deltaY * .0012), 1, 4);
    } else {
      el.size = Math.round(clamp((el.size || 20) * (1 - e.deltaY * .0012), 10, 240));
    }
    render();
    syncPanel();
    queueDraftSave();
  }

  function onDblClick(e) {
    const p = toCanvas(e);
    const hit = hitAt(p);
    if (!hit || hit.handle) return;
    selection = { kind: hit.kind, id: hit.id };
    if (hit.kind === 'text') {
      render();
      syncPanel();
      startInline(selectedEl());
    } else {
      const el = selectedEl();
      el.zoom = 1; el.ox = 0; el.oy = 0;
      render();
      syncPanel();
      toast('画面已复位');
    }
  }

  /* ---------------- 就地改字 ---------------- */
  function startInline(item) {
    if (!item || !inlineWrap) return;
    const box = textBox(item);
    const k = stageEl.clientWidth / W;
    editingId = item.id;
    inlineWrap.hidden = false;
    inlineWrap.style.display = 'block';
    inlineWrap.style.left = Math.max(0, box.x * k - 6) + 'px';
    inlineWrap.style.top = Math.max(0, box.y * k - 6) + 'px';
    inlineEl.value = item.text || '';
    inlineEl.style.fontSize = (item.size * k) + 'px';
    inlineEl.style.fontWeight = item.weight || 500;
    inlineEl.style.fontFamily = FAM[item.family] || FAM.sans;
    inlineEl.style.letterSpacing = ((item.spacing || 0) * k) + 'px';
    inlineEl.style.lineHeight = '1.28';
    inlineEl.style.color = colorOf(item);
    inlineEl.style.textAlign = item.align || 'left';
    layoutInline();
    render();
    setTimeout(() => { try { inlineEl.focus(); inlineEl.select(); } catch (e) { } }, 0);
  }

  function layoutInline() {
    const it = design.items.find(i => i.id === editingId);
    if (!it || !inlineEl) return;
    const k = stageEl.clientWidth / W;
    const m = textMetrics({ ...it, text: inlineEl.value });
    inlineEl.style.width = Math.max(120, m.w * k + 30) + 'px';
    inlineEl.style.height = Math.max(30, m.h * k + 12) + 'px';
  }

  function commitInline() {
    if (!inlineWrap || inlineWrap.hidden) return;
    const it = design.items.find(i => i.id === editingId);
    if (it) {
      it.text = inlineEl.value;
      if (!it.text.trim() && it.k !== 'extra') it.text = '';
    }
    editingId = null;
    inlineWrap.hidden = true;
    inlineWrap.style.display = 'none';
    layerDirty = true;
    render();
    syncPanel();
    queueDraftSave();
  }

  /* ---------------- 草稿 ---------------- */
  function queueDraftSave() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraft, 500);
  }
  function saveDraft() {
    try { localStorage.setItem(userKey(), JSON.stringify(design)); } catch (e) { /* 忽略 */ }
  }

  async function loadPhotos(prefix) {
    for (const p of design.photos) {
      const keys = [prefix + p.id, prefix.replace(/:$/, '')];
      for (const key of keys) {
        try {
          const blob = await idbGet('photos', key);
          if (blob) {
            BLOBS.set(p.id, blob);
            IMG.set(p.id, await decodeImage(blob));
            break;
          }
        } catch (e) { /* 忽略 */ }
      }
    }
    render();
  }

  /* ---------------- 图片解码 ---------------- */
  async function decodeImage(blob) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); } catch (e) { /* 继续 */ }
      try { return await createImageBitmap(blob); } catch (e) { /* 继续 */ }
    }
    return await new Promise((res, rej) => {
      const url = URL.createObjectURL(blob);
      const im = new Image();
      im.onload = () => { URL.revokeObjectURL(url); res(im); };
      im.onerror = () => { URL.revokeObjectURL(url); rej(new Error('decode failed')); };
      im.src = url;
    });
  }

  function shrink(src) {
    const max = 2600;
    const w = src.width, h = src.height;
    if (Math.max(w, h) <= max) return src;
    const k = max / Math.max(w, h);
    const cv = document.createElement('canvas');
    cv.width = Math.round(w * k);
    cv.height = Math.round(h * k);
    const c = cv.getContext('2d');
    c.drawImage(src, 0, 0, cv.width, cv.height);
    return cv;
  }

  async function useFiles(files, replaceId) {
    const list = Array.from(files || []).filter(f => f && /^image\//.test(f.type || '') || /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test((f && f.name) || ''));
    if (!list.length) return;
    for (const file of list) {
      let src;
      try { src = shrink(await decodeImage(file)); }
      catch (e) { toast('这个格式浏览器解不开，先转成 JPG / PNG / WebP 再试'); continue; }

      let target;
      if (replaceId) { target = design.photos.find(p => p.id === replaceId); replaceId = null; }
      if (!target) {
        const tpl = TPL[design.tpl] || TPL.retro;
        const visible = design.photos.filter(p => !p.hidden);
        const slot = tpl.photos[visible.length] || null;
        target = {
          id: uid('ph_'),
          x: slot ? slot.x : 96 + visible.length * 46,
          y: slot ? slot.y : 210 + visible.length * 46,
          w: slot ? slot.w : 520,
          h: slot ? slot.h : 380,
          r: slot ? (slot.r ?? 14) : 14,
          rot: 0, mask: 'rect', zoom: 1, ox: 0, oy: 0,
          alpha: 1, tone: 'normal', shadow: true, z: visible.length, hidden: false
        };
        design.photos.push(target);
      }
      target.hidden = false;
      IMG.set(target.id, src);
      BLOBS.set(target.id, file);
      try { await idbPut('photos', 'draft:' + target.id, file); } catch (e) { /* 忽略 */ }
      selection = { kind: 'photo', id: target.id };
    }

    // 数量超过模板自带的位置时，自动切到双图 / 四格版式，避免照片叠在一起
    const count = design.photos.filter(p => !p.hidden).length;
    const slots = (TPL[design.tpl] || TPL.retro).photos.length;
    if (count > slots) placePhotos(count);

    layerDirty = true;
    render();
    syncPanel();
    queueDraftSave();
    toast(list.length > 1 ? `加了 ${list.length} 张照片` : '照片已放上票面');
  }

  /* ---------------- 选中面板 ---------------- */
  function mkBtn(text, fn, cls) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tk-mini' + (cls ? ' ' + cls : '');
    b.textContent = text;
    b.addEventListener('click', fn);
    return b;
  }
  function mkRange(label, min, max, val, cb, unit) {
    const wrap = document.createElement('label');
    wrap.className = 'tk-field';
    const l = document.createElement('span');
    l.textContent = label;
    const input = document.createElement('input');
    input.type = 'range';
    input.min = min; input.max = max; input.value = val;
    const out = document.createElement('output');
    out.textContent = val + (unit || '');
    input.addEventListener('input', () => { out.textContent = input.value + (unit || ''); cb(+input.value); });
    wrap.appendChild(l); wrap.appendChild(input); wrap.appendChild(out);
    return wrap;
  }
  function mkChips(list, active, cb) {
    const row = document.createElement('div');
    row.className = 'tk-chips';
    list.forEach(([val, label]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tk-chip' + (String(active) === String(val) ? ' is-on' : '');
      b.textContent = label;
      b.addEventListener('click', () => { cb(val); });
      row.appendChild(b);
    });
    return row;
  }
  function mkColorRow(label, value, cb) {
    const row = document.createElement('label');
    row.className = 'tk-field tk-colorrow';
    const l = document.createElement('span');
    l.textContent = label;
    const input = document.createElement('input');
    input.type = 'color';
    input.value = toHex(value);
    input.addEventListener('input', () => cb(input.value));
    row.appendChild(l); row.appendChild(input);
    return row;
  }

  function syncPanel() {
    // 样式 / 配色 / 背景 / 装饰 的选中态
    $$('#tkTemplates .tk-tpl').forEach(b => b.classList.toggle('is-on', b.dataset.tpl === design.tpl));
    $$('#tkBgs .tk-chip').forEach(b => b.classList.toggle('is-on', b.dataset.bg === design.bg));
    $$('#tkDecors .tk-chip').forEach(b => {
      const id = b.dataset.decor;
      const on = id === 'holes' ? !!design.decor.holes
        : id === 'frame' ? !!design.decor.frame
          : id === 'tear' ? !!design.decor.tear
            : id === 'barcode' ? !!design.decor.barcode
              : id === 'stamp' ? !!design.decor.stamp
                : id === 'grain' ? !!design.decor.grain
                  : !!design.decor[id];
      b.classList.toggle('is-on', on);
    });
    $$('#tkPalettes .tk-swatch').forEach(b => {
      const p = PALETTES[+b.dataset.i];
      b.classList.toggle('is-on', p && p.paper === design.palette.paper && p.accent === design.palette.accent);
    });
    ['paper', 'ink', 'accent'].forEach(k => {
      const el = $('#tk' + k.charAt(0).toUpperCase() + k.slice(1));
      if (el) el.value = toHex(design.palette[k]);
    });

    const sec = $('#tkSelSec'), body = $('#tkSelBody');
    if (!sec || !body) return;
    body.textContent = '';
    const el = selectedEl();
    if (!el) { sec.hidden = true; return; }
    sec.hidden = false;

    const name = document.createElement('p');
    name.className = 'tk-selname';
    name.innerHTML = selection.kind === 'photo'
      ? '🖼 照片 <span>· 拖动挪位置 · 双指缩放旋转 · Shift+拖 挪画面</span>'
      : '✏️ 文字 <span>· 双击直接改 · 拖动挪位置</span>';
    body.appendChild(name);

    const tools = document.createElement('div');
    tools.className = 'tk-row';
    tools.appendChild(mkBtn('上移', () => reorder(1)));
    tools.appendChild(mkBtn('下移', () => reorder(-1)));
    tools.appendChild(mkBtn('复制', duplicateSel));
    tools.appendChild(mkBtn('删除', removeSel));
    body.appendChild(tools);

    if (selection.kind === 'photo') buildPhotoPanel(el, body);
    else buildTextPanel(el, body);
  }

  function buildPhotoPanel(p, body) {
    body.appendChild(sectionLabel('形态'));
    body.appendChild(mkChips(MASKS, p.mask, v => {
      snap();
      p.mask = v;
      if (v === 'polaroid' && !p.caption) p.caption = '';
      render(); syncPanel(); queueDraftSave();
    }));

    body.appendChild(mkRange('圆角', 0, 120, p.r ?? 14, v => {
      p.r = v; render(); queueDraftSave();
    }, 'px'));

    body.appendChild(sectionLabel('旋转'));
    body.appendChild(mkRange('角度', -180, 180, Math.round(p.rot || 0), v => {
      p.rot = v; render(); queueDraftSave();
    }, '°'));
    const rotRow = document.createElement('div');
    rotRow.className = 'tk-row';
    rotRow.appendChild(mkBtn('⟲ 90°', () => { snap(); p.rot = (p.rot || 0) - 90; render(); syncPanel(); queueDraftSave(); }));
    rotRow.appendChild(mkBtn('⟳ 90°', () => { snap(); p.rot = (p.rot || 0) + 90; render(); syncPanel(); queueDraftSave(); }));
    rotRow.appendChild(mkBtn('摆正', () => { snap(); p.rot = 0; render(); syncPanel(); queueDraftSave(); }));
    body.appendChild(rotRow);

    body.appendChild(sectionLabel('画面'));
    body.appendChild(mkRange('放大', 100, 300, Math.round((p.zoom || 1) * 100), v => {
      p.zoom = v / 100; clampPan(p); render(); queueDraftSave();
    }, '%'));
    body.appendChild(mkChips(TONES, p.tone || 'normal', v => {
      snap(); p.tone = v; render(); syncPanel(); queueDraftSave();
    }));

    body.appendChild(sectionLabel('样式'));
    body.appendChild(mkRange('透明度', 25, 100, Math.round((p.alpha ?? 1) * 100), v => {
      p.alpha = v / 100; render(); queueDraftSave();
    }, '%'));
    body.appendChild(mkChips([['1', '有投影'], ['0', '无投影']], p.shadow ? '1' : '0', v => {
      snap(); p.shadow = v === '1'; render(); syncPanel(); queueDraftSave();
    }));

    const row = document.createElement('div');
    row.className = 'tk-row';
    row.appendChild(mkBtn('画面复位', () => { snap(); p.zoom = 1; p.ox = 0; p.oy = 0; render(); syncPanel(); queueDraftSave(); }));
    row.appendChild(mkBtn('换这张照片', () => {
      replaceTargetId = p.id;
      fileEl && fileEl.click();
    }));
    body.appendChild(row);

    if (p.mask === 'polaroid') {
      const cap = document.createElement('input');
      cap.type = 'text';
      cap.className = 'tk-input';
      cap.placeholder = '拍立得下沿的文字（可留空）';
      cap.value = p.caption || '';
      cap.addEventListener('input', () => { p.caption = cap.value; render(); queueDraftSave(); });
      body.appendChild(cap);
    }
  }

  function buildTextPanel(it, body) {
    const input = document.createElement('textarea');
    input.className = 'tk-input';
    input.rows = 2;
    input.value = it.text || '';
    input.placeholder = '输入文字，换行会分行显示';
    input.addEventListener('input', () => { it.text = input.value; layerDirty = true; render(); queueDraftSave(); });
    body.appendChild(input);

    body.appendChild(mkRange('字号', 10, 240, it.size, v => { it.size = v; render(); queueDraftSave(); }, 'px'));
    body.appendChild(mkColorRow('字色', colorOf(it), v => {
      it.colorKey = 'custom'; it.color = v; render(); queueDraftSave();
    }));
    body.appendChild(sectionLabel('字体'));
    body.appendChild(mkChips([['sans', '黑体'], ['serif', '宋体'], ['mono', '等宽']], it.family || 'sans', v => {
      it.family = v; render(); syncPanel(); queueDraftSave();
    }));
    body.appendChild(mkChips([['400', '细'], ['600', '中'], ['800', '粗']], String(it.weight || 500), v => {
      it.weight = +v; render(); syncPanel(); queueDraftSave();
    }));

    body.appendChild(mkRange('字距', 0, 24, it.spacing || 0, v => { it.spacing = v; render(); queueDraftSave(); }, 'px'));
    body.appendChild(sectionLabel('对齐'));
    body.appendChild(mkChips([['left', '左对齐'], ['center', '居中'], ['right', '右对齐']], it.align || 'left', v => {
      it.align = v; render(); syncPanel(); queueDraftSave();
    }));

    body.appendChild(mkRange('旋转', -180, 180, Math.round(it.rot || 0), v => { it.rot = v; render(); queueDraftSave(); }, '°'));
    body.appendChild(mkRange('透明度', 25, 100, Math.round((it.alpha ?? 1) * 100), v => { it.alpha = v / 100; render(); queueDraftSave(); }, '%'));
  }

  function sectionLabel(t) {
    const p = document.createElement('p');
    p.className = 'tk-grouplabel';
    p.textContent = t;
    return p;
  }

  function clampPan(p) {
    const ins = INSETS[p.mask] || INSETS.rect;
    const info = photoOffset(p, ins, p.w - ins.l - ins.r, p.h - ins.t - ins.b);
    if (info) { p.ox = clamp(p.ox || 0, -info.maxX, info.maxX); p.oy = clamp(p.oy || 0, -info.maxY, info.maxY); }
  }

  function reorder(dir) {
    snap();
    if (selection.kind === 'photo') {
      const p = design.photos.find(x => x.id === selection.id);
      if (!p) return;
      const visible = design.photos.filter(x => !x.hidden).sort((a, b) => (a.z || 0) - (b.z || 0));
      const i = visible.indexOf(p);
      const j = clamp(i + dir, 0, visible.length - 1);
      if (i === j) return;
      visible.splice(i, 1);
      visible.splice(j, 0, p);
      visible.forEach((x, idx) => { x.z = idx; });
    } else {
      const i = design.items.findIndex(x => x.id === selection.id);
      const j = clamp(i + dir, 0, design.items.length - 1);
      if (i === j) return;
      const [it] = design.items.splice(i, 1);
      design.items.splice(j, 0, it);
    }
    render(); queueDraftSave();
  }

  function duplicateSel() {
    snap();
    if (selection.kind === 'photo') {
      const p = design.photos.find(x => x.id === selection.id);
      if (!p) return;
      const copy = { ...p, id: uid('ph_'), x: p.x + 40, y: p.y + 40, z: (p.z || 0) + .5 };
      design.photos.push(copy);
      const blob = BLOBS.get(p.id);
      const img = IMG.get(p.id);
      if (blob) BLOBS.set(copy.id, blob);
      if (img) IMG.set(copy.id, img);
      if (blob) idbPut('photos', 'draft:' + copy.id, blob).catch(() => { });
      selection = { kind: 'photo', id: copy.id };
    } else {
      const it = design.items.find(x => x.id === selection.id);
      if (!it) return;
      const copy = { ...it, id: uid('it_'), x: it.x + 30, y: it.y + 30 };
      design.items.push(copy);
      selection = { kind: 'text', id: copy.id };
    }
    render(); syncPanel(); queueDraftSave();
    toast('已复制一份');
  }

  function removeSel() {
    snap();
    if (selection.kind === 'photo') {
      const p = design.photos.find(x => x.id === selection.id);
      if (p) p.hidden = true;
    } else {
      const it = design.items.find(x => x.id === selection.id);
      if (it) it.hidden = true;
    }
    selection = null;
    render(); syncPanel(); queueDraftSave();
  }

  function addText(text, size, opts) {
    const song = size || 30;
    const it = {
      id: uid('it_'), k: 'extra', text: text || '新的文字',
      x: 96, y: 660,
      size: song, family: (opts && opts.family) || 'sans', weight: 500,
      spacing: 0, align: 'left', colorKey: 'ink', alpha: 1, rot: (opts && opts.rot) || 0, hidden: false
    };
    // 找一个不和照片打架的落点
    const candidates = [[96, 1290], [96, 660], [96, 1160], [560, 660], [96, 400], [520, 400]];
    const m = textMetrics(it);
    const boxes = design.photos.filter(p => !p.hidden).map(p => ({ x: p.x, y: p.y, w: p.w, h: p.h }));
    const free = candidates.find(([x, y]) => !boxes.some(b => x < b.x + b.w && x + m.w > b.x && y < b.y + b.h && y + m.h > b.y));
    if (free) { it.x = free[0]; it.y = free[1]; }

    design.items.push(it);
    selection = { kind: 'text', id: it.id };
    layerDirty = true;
    render(); syncPanel(); queueDraftSave();
    return it;
  }

  function itemByKey(k) { return design.items.find(i => i.k === k); }

  /* ---------------- 版面 ---------------- */
  const TEXT_Y_FULL = { kicker: 862, city: 900, date: 1052, sub: 1104, footer: 1208, extra: 1332 };
  const TEXT_Y_COMPACT = { kicker: 1024, city: 1056, date: 1168, sub: 1216, footer: 1340, extra: 1276 };

  function zoneOf(list) {
    const xs = list.map(s => s.x), ys = list.map(s => s.y);
    const x = Math.min(...xs), y = Math.min(...ys);
    return {
      x, y,
      w: Math.max(...list.map(s => s.x + s.w)) - x,
      h: Math.max(...list.map(s => s.y + s.h)) - y
    };
  }

  // 在模板自身的照片区域内切格子，保证永远不会压到下方文字
  function slotPlan(n) {
    const t = TPL[design.tpl] || TPL.retro;
    const own = t.photos || SLOT1;
    // 张数和模板自带位置正好对上：直接用设计好的槽位
    if (n === own.length) return own.slice(0, n);
    const z = zoneOf(own);
    // 单图撑满整个照片区，避免图小、下方一大片空白
    if (n === 1) return [{ ...own[0], x: z.x, y: z.y, w: z.w, h: z.h, r: own[0].r ?? 14 }];
    const gap = 22;
    if (n === 2) {
      if (z.w / z.h > 1.15) {
        const w = Math.round((z.w - gap) / 2);
        return [
          { x: z.x, y: z.y, w, h: z.h, r: 14 },
          { x: z.x + w + gap, y: z.y, w, h: z.h, r: 14 }
        ];
      }
      const h = Math.round((z.h - gap) / 2);
      return [
        { x: z.x, y: z.y, w: z.w, h, r: 14 },
        { x: z.x, y: z.y + h + gap, w: z.w, h, r: 14 }
      ];
    }
    if (n === 3) {
      const bigH = Math.round((z.h - gap) * 0.6);
      const rest = z.h - gap - bigH;
      const w2 = Math.round((z.w - gap) / 2);
      return [
        { x: z.x, y: z.y, w: z.w, h: bigH, r: 14 },
        { x: z.x, y: z.y + bigH + gap, w: w2, h: rest, r: 12 },
        { x: z.x + w2 + gap, y: z.y + bigH + gap, w: w2, h: rest, r: 12 }
      ];
    }
    const rows = Math.ceil(n / 2);
    const w = Math.round((z.w - gap) / 2);
    const h = Math.round((z.h - gap * (rows - 1)) / rows);
    const out = [];
    for (let i = 0; i < n; i++) {
      out.push({ x: z.x + (i % 2) * (w + gap), y: z.y + Math.floor(i / 2) * (h + gap), w, h, r: 12 });
    }
    return out;
  }

  function placePhotos(n) {
    const plan = slotPlan(n);
    const vis = design.photos.filter(p => !p.hidden).slice().sort((a, b) => (a.z || 0) - (b.z || 0));
    const last = plan[plan.length - 1];
    vis.forEach((p, i) => {
      const s = plan[i] || { x: last.x + 30, y: last.y + 30, w: last.w, h: last.h, r: 12 };
      p.x = s.x; p.y = s.y; p.w = s.w; p.h = s.h;
      p.r = s.r ?? 14; p.rot = 0; p.z = i; p.ox = 0; p.oy = 0; p.zoom = 1;
    });
    layerDirty = true;
  }

  function setLayout(n) {
    snap();
    if (design.photos.filter(p => !p.hidden).length > n) {
      const vis = design.photos.filter(p => !p.hidden).slice().sort((a, b) => (a.z || 0) - (b.z || 0));
      vis.slice(n).forEach(p => { p.hidden = true; });
    }
    placePhotos(n);
    render(); syncPanel(); queueDraftSave();
    toast(n + ' 张照片的版式');
  }

  function tidy() {
    snap();
    const t = TPL[design.tpl] || TPL.retro;
    const photos = design.photos.filter(p => !p.hidden);
    const plan = slotPlan(photos.length || 1);
    photos.forEach((p, i) => {
      const s = plan[i] || plan[0];
      p.x = s.x; p.y = s.y; p.w = s.w; p.h = s.h; p.r = s.r ?? 14; p.rot = s.rot || 0;
      p.z = i; p.ox = 0; p.oy = 0;
    });
    t.items.forEach(src => {
      const it = design.items.find(i => i.k === src.k);
      if (it && !it.hidden) { it.x = src.x; it.y = src.y; it.size = src.size; it.rot = 0; }
    });
    layerDirty = true;
    render(); syncPanel(); queueDraftSave();
    toast('已按当前样式整理版面');
  }

  function applyTemplate(key) {
    if (!TPL[key]) return;
    snap();
    const prev = design;
    const next = buildDesign(key);
    // 文字内容保留
    prev.items.forEach(it => {
      const t = next.items.find(n => n.k === it.k);
      if (t && it.text) { t.text = it.text; }
    });
    // 用户改过配色就保留
    const oldDef = TPL[prev.tpl] ? TPL[prev.tpl].palette : null;
    const untouched = oldDef && ['paper', 'ink', 'accent'].every(k => prev.palette[k] === oldDef[k]);
    if (!untouched) next.palette = { ...prev.palette };

    const photos = prev.photos.filter(p => !p.hidden);
    if (photos.length) {
      next.photos = photos.map((p, i) => ({ ...p, z: i, ox: 0, oy: 0, mask: p.mask || 'rect' }));
    }
    design = next;
    if (photos.length) placePhotos(photos.length);
    selection = null;
    layerDirty = true;
    render(); syncPanel(); queueDraftSave();
  }

  /* ---------------- 保存 / 历史 ---------------- */
  async function makeThumb() {
    const cv = document.createElement('canvas');
    cv.width = 360; cv.height = 480;
    const c = cv.getContext('2d');
    renderTo(c, 1 / 3);
    return await new Promise(res => cv.toBlob(b => res(b), 'image/jpeg', .82));
  }

  async function saveRecord() {
    if (!design) return;
    const city = (itemByKey('city') || {}).text || '未命名';
    const date = dotDate((itemByKey('date') || {}).text || todayStr());
    const rec = {
      id: editingRecordId || uid('tk_'),
      city, date,
      subtitle: (itemByKey('sub') || {}).text || '',
      template: design.tpl,
      no: (itemByKey('no') || {}).text || '',
      design: JSON.parse(JSON.stringify(design)),
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    editingRecordId = rec.id;

    for (const p of design.photos) {
      const blob = BLOBS.get(p.id);
      if (!blob) continue;
      try {
        await idbPut('photos', rec.id + ':' + p.id, blob);
        await idbPut('photos', 'draft:' + p.id, blob);
      } catch (e) { /* 忽略 */ }
    }
    try {
      const thumb = await makeThumb();
      if (thumb) await idbPut('thumbs', rec.id, thumb);
    } catch (e) { /* 忽略 */ }

    try {
      const list = window.__ticket ? window.__ticket.get() : [];
      const i = list.findIndex(r => r.id === rec.id);
      if (i >= 0) list[i] = rec; else list.unshift(rec);
      window.__ticket.set(list);
    } catch (e) { /* 忽略 */ }
    saveDraft();
    renderHistory();
    toast('已存进「我的票根」');
  }

  function renderHistory() {
    const box = $('#ticketHistory');
    if (!box) return;
    box.textContent = '';
    const list = (window.__ticket ? window.__ticket.get() : []) || [];
    if (!list.length) {
      const em = document.createElement('p');
      em.className = 'ticket-empty';
      em.textContent = '还没有票根，上面做一张试试';
      box.appendChild(em);
      return;
    }
    list.forEach(rec => {
      const item = document.createElement('div');
      item.className = 'ticket-item';
      const im = document.createElement('img');
      im.alt = (rec.city || '旅行') + ' 票根';
      im.loading = 'lazy';
      item.appendChild(im);
      (async () => {
        try {
          const blob = await idbGet('thumbs', rec.id);
          if (blob) im.src = URL.createObjectURL(blob);
        } catch (e) { /* 忽略 */ }
      })();
      const meta = document.createElement('div');
      meta.className = 'ticket-item-meta';
      const b = document.createElement('b');
      b.textContent = rec.city || '未命名';
      const s = document.createElement('span');
      s.textContent = (rec.date || '') + ' · ' + ((TPL[rec.template] || {}).name || '票根');
      meta.appendChild(b); meta.appendChild(s);
      item.appendChild(meta);

      const del = document.createElement('button');
      del.className = 'ticket-item-del';
      del.type = 'button';
      del.title = '删除';
      del.textContent = '×';
      del.addEventListener('click', async e => {
        e.stopPropagation();
        if (!confirm('删除这张票根？')) return;
        const arr = window.__ticket.get();
        const i = arr.findIndex(r => r.id === rec.id);
        if (i >= 0) arr.splice(i, 1);
        window.__ticket.set(arr);
        try { await idbDel(rec.id); } catch (e2) { /* 忽略 */ }
        renderHistory();
      });
      item.appendChild(del);

      item.addEventListener('click', () => openRecord(rec));
      box.appendChild(item);
    });
  }

  async function openRecord(rec) {
    snap();
    design = migrate(rec.design);
    editingRecordId = rec.id;
    selection = null;
    layerDirty = true;
    IMG.clear();
    BLOBS.clear();
    render();
    syncPanel();
    try {
      await loadPhotos(rec.id + ':');
    } catch (e) { /* 没照片也能编字 */ }
    try { stageEl.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { /* 忽略 */ }
    toast('已载入，可以继续改');
  }

  /* ---------------- 面板构建 ---------------- */
  let fileEl = null;
  let replaceTargetId = null;

  function buildPanels() {
    const tplWrap = $('#tkTemplates');
    if (tplWrap && !tplWrap.childElementCount) {
      TPL_ORDER.forEach(key => {
        const t = TPL[key];
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'tk-tpl';
        b.dataset.tpl = key;
        b.innerHTML = `${t.name}<small>${t.sub}</small>`;
        b.addEventListener('click', () => applyTemplate(key));
        tplWrap.appendChild(b);
      });
    }

    const bgWrap = $('#tkBgs');
    if (bgWrap && !bgWrap.childElementCount) {
      BGS.forEach(([val, label]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'tk-chip';
        b.dataset.bg = val;
        b.textContent = label;
        b.addEventListener('click', () => { snap(); design.bg = val; layerDirty = true; render(); syncPanel(); queueDraftSave(); });
        bgWrap.appendChild(b);
      });
    }

    const decWrap = $('#tkDecors');
    if (decWrap && !decWrap.childElementCount) {
      DECORS.forEach(([val, label]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'tk-chip';
        b.dataset.decor = val;
        b.textContent = label;
        b.addEventListener('click', () => toggleDecor(val));
        decWrap.appendChild(b);
      });
    }

    const palWrap = $('#tkPalettes');
    if (palWrap && !palWrap.childElementCount) {
      PALETTES.forEach((p, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'tk-swatch';
        b.dataset.i = i;
        b.title = p.name;
        b.setAttribute('aria-label', p.name);
        b.style.background = `linear-gradient(135deg, ${p.paper} 0%, ${p.paper} 49%, ${p.accent} 51%, ${p.accent} 100%)`;
        const ink = document.createElement('i');
        ink.className = 'tk-swatch-ink';
        ink.style.background = p.ink;
        b.appendChild(ink);
        b.addEventListener('click', () => {
          snap();
          design.palette = { ...p };
          delete design.palette.name;
          layerDirty = true;
          render(); syncPanel(); queueDraftSave();
        });
        palWrap.appendChild(b);
      });
    }

    const stickerWrap = $('#tkStickers');
    if (stickerWrap && !stickerWrap.childElementCount) {
      STICKERS.forEach(sym => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'tk-chip tk-sticker';
        b.textContent = sym;
        b.addEventListener('click', () => {
          addText(sym, 68, { rot: -6 });
          toast('贴纸已放上票面，拖到喜欢的位置');
        });
        stickerWrap.appendChild(b);
      });
    }
  }

  function toggleDecor(id) {
    snap();
    const d = design.decor;
    if (id === 'tear') {
      const next = d.tear === 'h' ? 'v' : d.tear === 'v' ? null : 'h';
      d.tear = next;
      if (next === 'h') { d.tearY = 1150; }
      if (next === 'v') { d.tearX = 744; d.tearY = 0; }
      toast(next ? (next === 'h' ? '横撕口' : '竖撕口') : '去掉撕口');
    } else if (id === 'barcode') {
      d.barcode = d.barcode ? null : { x: 620, y: 1226, w: 352, h: 104 };
    } else if (id === 'stamp') {
      d.stamp = d.stamp ? null : { x: 330, y: 1302, r: 70 };
    } else if (id === 'grain') {
      d.grain = !d.grain;
    } else if (id === 'frame') {
      d.frame = (d.frame || 0) >= 2 ? 0 : (d.frame || 0) + 1;
    } else if (id === 'holes') {
      d.holes = d.holes === 'edge' ? 'film' : d.holes === 'film' ? '' : 'edge';
      toast(d.holes === 'edge' ? '邮票齿孔' : d.holes === 'film' ? '胶片齿孔' : '去掉了齿孔');
    } else if (id === 'tape') {
      d.tape = !d.tape;
      toast(d.tape ? '加了一截和纸胶带' : '去掉了胶带');
    } else if (id === 'corner') {
      d.corner = !d.corner;
      toast(d.corner ? '四角加了角标' : '去掉了角标');
    } else if (id === 'stitch') {
      d.stitch = !d.stitch;
      toast(d.stitch ? '加了缝线' : '去掉了缝线');
    } else if (id === 'hole') {
      d.hole = !d.hole;
      toast(d.hole ? '顶部打了挂孔' : '补上了挂孔');
    }
    layerDirty = true;
    render(); syncPanel(); queueDraftSave();
  }

  function pickPaletteFromPhoto() {
    const p = design.photos.find(x => !x.hidden && IMG.has(x.id));
    if (!p) { toast('先放一张照片'); return; }
    try {
      const cv = document.createElement('canvas');
      cv.width = 40; cv.height = 40;
      const c = cv.getContext('2d');
      c.drawImage(IMG.get(p.id), 0, 0, 40, 40);
      const d = c.getImageData(0, 0, 40, 40).data;
      let r = 0, g = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 16) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
      r = Math.round(r / n); g = Math.round(g / n); b = Math.round(b / n);
      const hex = '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
      snap();
      design.palette.accent = hex;
      design.palette.sub = rgba(hex, 1);
      layerDirty = true;
      render(); syncPanel(); queueDraftSave();
      toast('已把照片主色用作点缀色');
    } catch (e) { toast('这张图读不到颜色，换一张试试'); }
  }

  /* ---------------- 绑定 ---------------- */
  function bindOnce() {
    fileEl = $('#tkFile');

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('dblclick', onDblClick);
    canvas.addEventListener('contextmenu', e => e.preventDefault());

    stageEl.addEventListener('dragover', e => { e.preventDefault(); stageEl.classList.add('is-drop'); });
    stageEl.addEventListener('dragleave', () => stageEl.classList.remove('is-drop'));
    stageEl.addEventListener('drop', e => {
      e.preventDefault();
      stageEl.classList.remove('is-drop');
      if (e.dataTransfer && e.dataTransfer.files) useFiles(e.dataTransfer.files, null);
    });

    if (inlineEl) {
      inlineEl.addEventListener('input', () => {
        const it = design.items.find(i => i.id === editingId);
        if (it) { it.text = inlineEl.value; layoutInline(); layerDirty = true; }
      });
      inlineEl.addEventListener('blur', () => { setTimeout(() => { if (document.activeElement !== inlineEl) commitInline(); }, 120); });
      inlineEl.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.preventDefault(); commitInline(); }
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); commitInline(); }
      });
    }
    const ok = $('#tkInlineOk');
    if (ok) ok.addEventListener('click', commitInline);

    if (fileEl) {
      fileEl.addEventListener('change', () => {
        const files = fileEl.files;
        if (files && files.length) useFiles(files, replaceTargetId);
        replaceTargetId = null;
        fileEl.value = '';
      });
    }

    const upload = $('#tkUpload');
    if (upload) upload.addEventListener('click', () => { replaceTargetId = null; fileEl && fileEl.click(); });
    const addPhoto = $('#tkAddPhoto');
    if (addPhoto) addPhoto.addEventListener('click', () => { replaceTargetId = null; fileEl && fileEl.click(); });

    const addTextBtn = $('#tkAddText');
    if (addTextBtn) addTextBtn.addEventListener('click', () => {
      const it = addText('新的文字', 30);
      startInline(it);
    });

    const delSel = $('#tkDelSel');
    if (delSel) delSel.addEventListener('click', () => { if (!selection) { toast('先在画面上点一个元素'); return; } removeSel(); });

    const tidyBtn = $('#tkTidy');
    if (tidyBtn) tidyBtn.addEventListener('click', tidy);
    const undoTn = $('#tkUndo');
    if (undoTn) undoTn.addEventListener('click', undo);
    const pick = $('#tkPickColor');
    if (pick) pick.addEventListener('click', pickPaletteFromPhoto);

    $$('.tk-layouts .tk-chip').forEach(b => {
      b.addEventListener('click', () => setLayout(+b.dataset.n));
    });

    ['paper', 'ink', 'accent'].forEach(k => {
      const el = $('#tk' + k.charAt(0).toUpperCase() + k.slice(1));
      if (!el) return;
      el.addEventListener('input', () => {
        design.palette[k] = el.value;
        layerDirty = true;
        render();
        queueDraftSave();
      });
    });

    const save = $('#tkSave');
    if (save) save.addEventListener('click', saveRecord);

    const dl = $('#tkDownload');
    if (dl) dl.addEventListener('click', () => {
      if (layerDirty) paintBase();
      canvas.toBlob(blob => {
        if (!blob) { toast('导出失败，换一张照片再试'); return; }
        const a = document.createElement('a');
        const city = (itemByKey('city') || {}).text || '旅行';
        a.download = `票根-${city}-${dotDate((itemByKey('date') || {}).text || todayStr())}.png`;
        a.href = URL.createObjectURL(blob);
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        toast('图片已开始下载');
      }, 'image/png');
    });

    window.addEventListener('keydown', e => {
      const tag = (document.activeElement || {}).tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (!selection) {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
        return;
      }
      const el = selectedEl();
      if (!el) return;
      const step = e.shiftKey ? 10 : 2;
      if (e.key === 'ArrowLeft') { el.x -= step; render(); e.preventDefault(); }
      else if (e.key === 'ArrowRight') { el.x += step; render(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { el.y -= step; render(); e.preventDefault(); }
      else if (e.key === 'ArrowDown') { el.y += step; render(); e.preventDefault(); }
      else if (e.key === 'Delete' || e.key === 'Backspace') { removeSel(); e.preventDefault(); }
      else if (e.key === 'Escape') { selection = null; render(); syncPanel(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { duplicateSel(); e.preventDefault(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { undo(); e.preventDefault(); }
    });

    window.addEventListener('resize', () => {
      if (editingId) {
        const it = design.items.find(i => i.id === editingId);
        if (it) startInline(it);
      }
    });
  }

  /* ---------------- 初始化 ---------------- */
  async function init() {
    stageEl = $('#tkStage');
    canvas = $('#tkCanvas');
    inlineWrap = $('#tkInlineWrap');
    inlineEl = $('#tkInline');
    if (!stageEl || !canvas) return;

    canvas.width = W;
    canvas.height = H;
    ctx = canvas.getContext('2d');
    layer = document.createElement('canvas');
    layer.width = W;
    layer.height = H;
    layerCtx = layer.getContext('2d');

    let restored = false;
    try {
      const raw = localStorage.getItem(userKey());
      if (raw) {
        const d = JSON.parse(raw);
        if (d && Array.isArray(d.items)) { design = migrate(d); restored = true; }
      }
    } catch (e) { /* 忽略 */ }

    if (!design) design = buildDesign('retro');

    buildPanels();
    bindOnce();
    layerDirty = true;
    render();
    syncPanel();
    renderHistory();

    if (restored) {
      try { await loadPhotos('draft:'); } catch (e) { /* 忽略 */ }
    }


    window.__ticketView = () => { renderHistory(); render(); syncPanel(); };
    window.__ticketDebug = () => ({
      tpl: design.tpl,
      photos: design.photos.map(p => ({ id: p.id, x: p.x, y: p.y, w: p.w, h: p.h, hasImg: IMG.has(p.id), hasBlob: BLOBS.has(p.id) })),
      items: design.items.length,
      selection
    });
  }

  try {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => init().catch(err => { document.title = 'TK_ERR ' + err.message; }));
    else init().catch(err => { document.title = 'TK_ERR ' + err.message; });
  } catch (err) {
    document.title = 'TK_ERR ' + err.message;
  }
})();
