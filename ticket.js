/* ===========================================================
   旅行票根 · 画布编辑器（ticket.js）
   —— 选照片 + 填字 → 一张能自己排版的纪念票根

   设计要点：
     · 一切都在一张 1080×1440 的 Canvas 上，元素 = 照片 + 若干文字
     · 照片可拖动 / 滚轮缩轮缩放 / 右下角拖拽改框
     · 文字可拖动、双击就地改、字号/字色/字体可调
     · 纸色 / 墨色 / 点缀色 / 背景纹理 / 装饰开关都可改
     · 静态部分（纸、撕口、条码、齿孔、噪点）画在离屏图层里缓存，
       拖动时只重绘照片和文字，移动端也不卡
     · 照片存 IndexedDB，设计稿存工作台本地数据，纯前端、零上传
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
  const dotDate = s => (s || '').replace(/-/g, '.');
  const weekCN = s => {
    const d = new Date((s || todayStr()) + 'T00:00:00');
    return isNaN(d) ? '' : '周' + '日一二三四五六'[d.getDay()];
  };
  const uid = () => 'el_' + Math.random().toString(36).slice(2, 9);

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

  /* ---------------- 画布基础工具 ---------------- */
  function rr(ctx, x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.arcTo(x + w, y, x + w, y + rad, rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.arcTo(x + w, y + h, x + w - rad, y + h, rad);
    ctx.lineTo(x + rad, y + h);
    ctx.arcTo(x, y + h, x, y + h - rad, rad);
    ctx.lineTo(x, y + rad);
    ctx.arcTo(x, y, x + rad, y, rad);
    ctx.closePath();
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

  function setFont(ctx, item) {
    ctx.font = `${item.weight || 500} ${item.size}px ${FAM[item.family] || FAM.sans}`;
  }

  const measureCtx = document.createElement('canvas').getContext('2d');
  function textMetrics(item) {
    setFont(measureCtx, item);
    const chars = Array.from(item.text || '');
    let w = 0;
    for (const c of chars) w += measureCtx.measureText(c).width;
    w += (item.spacing || 0) * Math.max(0, chars.length - 1);
    return { w, h: item.size * 1.24 };
  }

  function drawSpaced(ctx, item, x, y) {
    const chars = Array.from(item.text || '');
    let cx = x;
    const gap = item.spacing || 0;
    for (const c of chars) {
      ctx.fillText(c, cx, y);
      cx += ctx.measureText(c).width + gap;
    }
  }

  function textBox(item) {
    const m = textMetrics(item);
    let x = item.x;
    if (item.align === 'center') x -= m.w / 2;
    else if (item.align === 'right') x -= m.w;
    return { x, y: item.y, w: m.w, h: m.h };
  }

  /* ---------------- 模板库 ---------------- */
  const TPL = {
    retro: {
      name: '车票', sub: '米色纸 · 撕口存根',
      palette: { paper: '#f6efe1', ink: '#2d1f15', accent: '#a8833a', sub: '#8a7455' },
      bg: 'paper',
      decor: { tear: 'h', tearY: 1180, tearX: 0, barcode: { x: 656, y: 1204, w: 324, h: 96 }, stamp: { x: 470, y: 1296, r: 74 }, frame: 0, holes: '', grain: true },
      photo: { x: 72, y: 168, w: 936, h: 660, r: 20 },
      items: [
        { k: 'brand', text: 'THINK · TRAVEL', x: 72, y: 96, size: 20, family: 'sans', weight: 700, spacing: 6, colorKey: 'accent' },
        { k: 'no', text: 'NO.0001', x: 1008, y: 96, size: 20, family: 'mono', weight: 600, colorKey: 'sub', align: 'right' },
        { k: 'kicker', text: 'DESTINATION · 目的地', x: 72, y: 884, size: 22, family: 'sans', weight: 600, spacing: 3, colorKey: 'accent' },
        { k: 'city', text: '京都', x: 72, y: 924, size: 100, family: 'serif', weight: 800, colorKey: 'ink' },
        { k: 'date', text: '2026.12.24', x: 72, y: 1074, size: 34, family: 'mono', weight: 500, colorKey: 'sub' },
        { k: 'sub', text: '一个人的秋天，走了 18000 步', x: 72, y: 1126, size: 27, family: 'serif', weight: 400, colorKey: 'sub' },
        { k: 'footer', text: '想想工作台 · 旅行票根', x: 72, y: 1246, size: 19, family: 'sans', weight: 400, colorKey: 'sub' },
        { k: 'stamp', text: '旅程', x: 470, y: 1288, size: 26, family: 'sans', weight: 700, colorKey: 'accent', align: 'center' },
        { k: 'extra', text: '', x: 700, y: 1330, size: 18, family: 'sans', weight: 400, colorKey: 'sub' }
      ]
    },
    board: {
      name: '登机牌', sub: '深墨底 · 竖撕口',
      palette: { paper: '#1b2a33', ink: '#f2ece1', accent: '#c9a35a', sub: '#9db0b8' },
      bg: 'paper',
      decor: { tear: 'v', tearX: 744, tearY: 838, barcode: { x: 780, y: 1146, w: 224, h: 88 }, stamp: { x: 892, y: 1300, r: 66 }, frame: 0, holes: '', grain: true },
      photo: { x: 64, y: 148, w: 952, h: 610, r: 22 },
      items: [
        { k: 'brand', text: 'BOARDING PASS', x: 64, y: 96, size: 20, family: 'sans', weight: 700, spacing: 6, colorKey: 'accent' },
        { k: 'no', text: 'NO.0001', x: 1016, y: 96, size: 20, family: 'mono', weight: 600, colorKey: 'sub', align: 'right' },
        { k: 'kicker', text: 'FROM · 出发地', x: 64, y: 878, size: 18, family: 'sans', weight: 600, spacing: 3, colorKey: 'accent' },
        { k: 'city', text: '京都', x: 64, y: 916, size: 90, family: 'serif', weight: 800, colorKey: 'ink' },
        { k: 'date', text: '2026.12.24', x: 64, y: 1046, size: 38, family: 'mono', weight: 500, colorKey: 'ink' },
        { k: 'sub', text: '一个人的秋天，走了 18000 步', x: 64, y: 1110, size: 26, family: 'serif', weight: 400, colorKey: 'sub' },
        { k: 'footer', text: 'THINK WORKBENCH · 旅行存根', x: 64, y: 1252, size: 18, family: 'sans', weight: 400, spacing: 2, colorKey: 'sub' },
        { k: 'extra', text: '12A', x: 780, y: 936, size: 52, family: 'mono', weight: 700, colorKey: 'ink' },
        { k: 'stamp', text: '已登机', x: 892, y: 1292, size: 24, family: 'sans', weight: 700, colorKey: 'accent', align: 'center' }
      ]
    },
    admit: {
      name: '门票', sub: '深棕金框 · ADMIT ONE',
      palette: { paper: '#3a2a1c', ink: '#f4e7cf', accent: '#c9a35a', sub: '#c0a37c' },
      bg: 'paper',
      decor: { tear: 'h', tearY: 1168, tearX: 0, barcode: { x: 686, y: 1196, w: 306, h: 92 }, stamp: { x: 516, y: 1292, r: 70 }, frame: 2, holes: '', grain: true },
      photo: { x: 88, y: 156, w: 904, h: 686, r: 6 },
      items: [
        { k: 'brand', text: 'THINK · TRAVEL', x: 88, y: 100, size: 19, family: 'sans', weight: 700, spacing: 5, colorKey: 'accent' },
        { k: 'no', text: 'ADMIT ONE', x: 992, y: 100, size: 19, family: 'sans', weight: 600, spacing: 5, colorKey: 'accent', align: 'right' },
        { k: 'kicker', text: 'CITY · 城市', x: 88, y: 898, size: 19, family: 'sans', weight: 600, spacing: 3, colorKey: 'accent' },
        { k: 'city', text: '京都', x: 88, y: 936, size: 94, family: 'serif', weight: 800, colorKey: 'ink' },
        { k: 'date', text: '2026.12.24', x: 88, y: 1060, size: 32, family: 'mono', weight: 500, colorKey: 'sub' },
        { k: 'sub', text: '一个人的秋天，走了 18000 步', x: 88, y: 1112, size: 26, family: 'serif', weight: 400, colorKey: 'sub' },
        { k: 'footer', text: '想想工作台 · 旅行票根', x: 88, y: 1236, size: 19, family: 'sans', weight: 400, colorKey: 'sub' },
        { k: 'stamp', text: '纪念', x: 516, y: 1284, size: 24, family: 'sans', weight: 700, colorKey: 'accent', align: 'center' },
        { k: 'extra', text: '', x: 686, y: 1330, size: 18, family: 'sans', weight: 400, colorKey: 'sub' }
      ]
    },
    stub: {
      name: '齿孔票', sub: '竖版爆款 · 上下撕口',
      palette: { paper: '#f3ead9', ink: '#2b2b2b', accent: '#7a5c3e', sub: '#8b7a63' },
      bg: 'paper',
      decor: { tear: 'h', tearY: 1240, tearX: 0, barcode: { x: 700, y: 1268, w: 300, h: 78 }, stamp: null, frame: 0, holes: 'edge', grain: true },
      photo: { x: 90, y: 152, w: 900, h: 760, r: 0 },
      items: [
        { k: 'brand', text: 'THINK · TRAVEL', x: 90, y: 106, size: 18, family: 'sans', weight: 700, spacing: 5, colorKey: 'accent' },
        { k: 'no', text: 'NO.0001', x: 990, y: 106, size: 18, family: 'mono', weight: 600, colorKey: 'sub', align: 'right' },
        { k: 'kicker', text: 'MEMORY OF', x: 90, y: 958, size: 20, family: 'sans', weight: 600, spacing: 4, colorKey: 'accent' },
        { k: 'city', text: '京都', x: 90, y: 996, size: 92, family: 'serif', weight: 800, colorKey: 'ink' },
        { k: 'date', text: '2026.12.24 周四', x: 90, y: 1122, size: 30, family: 'mono', weight: 500, colorKey: 'sub' },
        { k: 'sub', text: '一个人的秋天，走了 18000 步', x: 90, y: 1176, size: 25, family: 'serif', weight: 400, colorKey: 'sub' },
        { k: 'footer', text: 'TO ADMIT ONE · 想想工作台', x: 90, y: 1298, size: 19, family: 'sans', weight: 600, spacing: 1, colorKey: 'sub' },
        { k: 'stamp', text: '', x: 900, y: 1300, size: 20, family: 'sans', weight: 400, colorKey: 'sub' },
        { k: 'extra', text: 'TICKET', x: 700, y: 1390, size: 34, family: 'serif', weight: 800, spacing: 6, colorKey: 'accent' }
      ]
    },
    film: {
      name: '胶片', sub: '黑底 · 齿孔胶片',
      palette: { paper: '#100e0c', ink: '#f5f1e8', accent: '#c9a35a', sub: '#9a938a' },
      bg: 'paper',
      decor: { tear: null, tearY: 0, tearX: 0, barcode: null, stamp: null, frame: 0, holes: 'film', grain: true },
      photo: { x: 84, y: 232, w: 912, h: 700, r: 4 },
      items: [
        { k: 'brand', text: '35MM · TRAVEL', x: 84, y: 120, size: 18, family: 'sans', weight: 700, spacing: 6, colorKey: 'accent' },
        { k: 'no', text: 'NO.0001', x: 996, y: 120, size: 18, family: 'mono', weight: 600, colorKey: 'sub', align: 'right' },
        { k: 'kicker', text: 'ONE FRAME, ONE MEMORY', x: 84, y: 992, size: 18, family: 'sans', weight: 600, spacing: 4, colorKey: 'accent' },
        { k: 'city', text: '京都', x: 84, y: 1028, size: 86, family: 'serif', weight: 800, colorKey: 'ink' },
        { k: 'date', text: '2026.12.24 周四', x: 84, y: 1150, size: 30, family: 'mono', weight: 500, colorKey: 'sub' },
        { k: 'sub', text: '一个人的秋天，走了 18000 步', x: 84, y: 1200, size: 25, family: 'serif', weight: 400, colorKey: 'sub' },
        { k: 'footer', text: '想想工作台 · 旅行票根', x: 84, y: 1252, size: 17, family: 'sans', weight: 400, colorKey: 'sub' },
        { k: 'stamp', text: '', x: 900, y: 1250, size: 18, family: 'sans', weight: 400, colorKey: 'sub' },
        { k: 'extra', text: '', x: 84, y: 1330, size: 18, family: 'sans', weight: 400, colorKey: 'sub' }
      ]
    },
    minimal: {
      name: '极简', sub: '纯白 · 大留白',
      palette: { paper: '#ffffff', ink: '#1e1c1a', accent: '#9a8f80', sub: '#7a7a7a' },
      bg: 'solid',
      decor: { tear: null, tearY: 0, tearX: 0, barcode: null, stamp: null, frame: 1, holes: '', grain: false },
      photo: { x: 96, y: 246, w: 888, h: 752, r: 0 },
      items: [
        { k: 'brand', text: 'TRAVEL NOTE', x: 96, y: 120, size: 17, family: 'sans', weight: 700, spacing: 6, colorKey: 'accent' },
        { k: 'no', text: 'NO.0001', x: 984, y: 120, size: 17, family: 'mono', weight: 600, colorKey: 'sub', align: 'right' },
        { k: 'kicker', text: 'PLACE', x: 96, y: 1050, size: 16, family: 'sans', weight: 600, spacing: 4, colorKey: 'accent' },
        { k: 'city', text: '京都', x: 96, y: 1082, size: 92, family: 'serif', weight: 800, colorKey: 'ink' },
        { k: 'date', text: '2026.12.24', x: 96, y: 1206, size: 28, family: 'mono', weight: 500, colorKey: 'sub' },
        { k: 'sub', text: '一个人的秋天，走了 18000 步', x: 96, y: 1252, size: 25, family: 'serif', weight: 400, colorKey: 'sub' },
        { k: 'footer', text: '想想工作台 · 旅行票根', x: 96, y: 1350, size: 17, family: 'sans', weight: 400, colorKey: 'sub' },
        { k: 'stamp', text: '', x: 900, y: 1350, size: 18, family: 'sans', weight: 400, colorKey: 'sub' },
        { k: 'extra', text: '', x: 96, y: 1392, size: 18, family: 'sans', weight: 400, colorKey: 'sub' }
      ]
    }
  };

  const PALETTES = [
    { name: '米色纸', palette: { paper: '#f6efe1', ink: '#2d1f15', accent: '#a8833a', sub: '#8a7455' } },
    { name: '墨黑金', palette: { paper: '#14110f', ink: '#f4efe6', accent: '#c9a35a', sub: '#9a938a' } },
    { name: '奶油粉', palette: { paper: '#f7ece8', ink: '#4a2f2b', accent: '#c98a76', sub: '#9b7a72' } },
    { name: '雾绿', palette: { paper: '#e8eee6', ink: '#23302a', accent: '#6f8f72', sub: '#6b7b70' } },
    { name: '藏蓝', palette: { paper: '#1d2a3a', ink: '#f3f1ea', accent: '#c8a96b', sub: '#9aa8b8' } },
    { name: '纯白', palette: { paper: '#ffffff', ink: '#1e1c1a', accent: '#8a8a8a', sub: '#7a7a7a' } }
  ];

  const BG_LIST = [
    { id: 'paper', label: '纸纹' },
    { id: 'solid', label: '纯色' },
    { id: 'grid', label: '网格' },
    { id: 'dots', label: '点阵' },
    { id: 'grad', label: '渐变' }
  ];

  const DECOR_LIST = [
    { id: 'tear', label: '撕口' },
    { id: 'barcode', label: '条码' },
    { id: 'stamp', label: '邮戳' },
    { id: 'grain', label: '噪点' },
    { id: 'frame', label: '边框' },
    { id: 'holes', label: '齿孔' }
  ];

  const LABEL = {
    brand: '顶部标签', no: '编号 / 角标', kicker: '小标题', city: '城市 · 主标题',
    date: '日期', sub: '一句话', footer: '底部署名', stamp: '邮戳文字', extra: '附加文字'
  };

  /* ---------------- 状态 ---------------- */
  let design = null;
  let img = null;              // ImageBitmap / Image / HTMLCanvasElement
  let photoBlob = null;
  let sel = null;              // 'photo' | item.id | null
  let editingId = null;
  let inlineEl = null, canvas = null, ctx = null, stageEl = null;
  let layer = null, layerCtx = null, layerDirty = true;
  let drag = null;
  let saveTimer = null;

  const userKey = () => 'think-ticket-draft-' + ((typeof window.__wbUser === 'string' && window.__wbUser) || 'guest');

  function buildDesign(tplId) {
    const t = TPL[tplId];
    return {
      v: 2,
      tpl: tplId,
      palette: { ...t.palette },
      bg: t.bg,
      decor: {
        tear: !!t.decor.tear, tearY: t.decor.tearY, tearX: t.decor.tearX,
        barcode: !!t.decor.barcode, stamp: !!t.decor.stamp,
        frame: t.decor.frame || 0, holes: t.decor.holes || '', grain: !!t.decor.grain
      },
      photo: { ...t.photo, zoom: 1, ox: 0, oy: 0, hidden: false },
      items: t.items.map(it => ({ id: uid(), ...it, alpha: 1, rot: 0 }))
    };
  }

  function itemByKey(k) { return design.items.find(i => i.k === k); }
  function getItem(id) { return design.items.find(i => i.id === id); }

  function colorOf(item) {
    if (item.colorKey === 'custom' && item.color) return item.color;
    return design.palette[item.colorKey] || design.palette.ink;
  }

  function templateDecor() { return TPL[design.tpl].decor; }

  /* ---------------- 绘制：底图（缓存层） ---------------- */
  function paintBase() {
    const c = layerCtx;
    const p = design.palette;
    const deco = templateDecor();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, W, H);

    // 背景
    if (design.bg === 'grad') {
      const g = c.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, p.paper);
      g.addColorStop(1, mix(p.paper, p.accent, 0.35));
      c.fillStyle = g;
    } else {
      c.fillStyle = p.paper;
    }
    c.fillRect(0, 0, W, H);

    if (design.bg === 'grid') {
      c.save();
      c.strokeStyle = rgba(p.ink, 0.07);
      c.lineWidth = 1;
      for (let x = 0; x <= W; x += 60) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); }
      for (let y = 0; y <= H; y += 60) { c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); }
      c.restore();
    }
    if (design.bg === 'dots') {
      c.save();
      c.fillStyle = rgba(p.ink, 0.10);
      for (let y = 30; y < H; y += 56) {
        for (let x = 30; x < W; x += 56) {
          c.beginPath(); c.arc(x, y, 2.2, 0, Math.PI * 2); c.fill();
        }
      }
      c.restore();
    }

    // 噪点
    if (design.decor.grain) {
      const rand = mulberry32(hash(design.tpl + p.paper));
      c.save();
      c.globalAlpha = p.paper === '#ffffff' ? 0.035 : 0.06;
      c.fillStyle = p.ink;
      for (let i = 0; i < 2400; i++) {
        c.fillRect(rand() * W, rand() * H, 1 + rand(), 1 + rand());
      }
      c.restore();
    }

    // 边框
    if (deco.frame === 1) {
      c.strokeStyle = rgba(p.ink, 0.28);
      c.lineWidth = 2;
      c.strokeRect(52, 52, W - 104, H - 104);
    } else if (deco.frame === 2 || design.decor.frame) {
      c.strokeStyle = rgba(p.accent, 0.65);
      c.lineWidth = 3;
      c.strokeRect(34, 34, W - 68, H - 68);
      c.strokeStyle = rgba(p.accent, 0.30);
      c.lineWidth = 1.5;
      c.strokeRect(52, 52, W - 104, H - 104);
    }

    // 齿孔边（邮票式）
    if (deco.holes === 'edge') {
      c.save();
      c.globalCompositeOperation = 'destination-out';
      const step = 34, r = 8;
      for (let x = step / 2; x < W; x += step) {
        c.beginPath(); c.arc(x, 0, r, 0, Math.PI * 2); c.fill();
        c.beginPath(); c.arc(x, H, r, 0, Math.PI * 2); c.fill();
      }
      for (let y = step / 2; y < H; y += step) {
        c.beginPath(); c.arc(0, y, r, 0, Math.PI * 2); c.fill();
        c.beginPath(); c.arc(W, y, r, 0, Math.PI * 2); c.fill();
      }
      c.restore();
    }

    // 胶片齿孔
    if (deco.holes === 'film') {
      c.save();
      c.fillStyle = rgba('#000000', 0.55);
      c.fillRect(0, 54, W, 128);
      c.fillRect(0, H - 190, W, 128);
      c.globalCompositeOperation = 'destination-out';
      for (let x = 34; x < W - 20; x += 76) {
        rr(c, x, 74, 42, 34, 6); c.fill();
        rr(c, x, H - 170, 42, 34, 6); c.fill();
      }
      c.restore();
    }

    // 撕口
    if (design.decor.tear && deco.tear === 'h') {
      const y = design.decor.tearY;
      c.save();
      c.setLineDash([13, 13]);
      c.strokeStyle = rgba(p.ink, 0.30);
      c.lineWidth = 3;
      c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke();
      c.restore();
      notch(c, 0, y, 26);
      notch(c, W, y, 26);
    }
    if (design.decor.tear && deco.tear === 'v') {
      const x = design.decor.tearX, y0 = design.decor.tearY;
      c.save();
      c.setLineDash([13, 13]);
      c.strokeStyle = rgba(p.ink, 0.30);
      c.lineWidth = 3;
      c.beginPath(); c.moveTo(x, y0); c.lineTo(x, H); c.stroke();
      c.restore();
      notch(c, x, y0, 26);
    }

    // 条码
    if (design.decor.barcode && deco.barcode) {
      const b = deco.barcode;
      const rand = mulberry32(hash(design.tpl + (itemByKey('no') || {}).text));
      c.save();
      c.fillStyle = p.ink;
      let cx = b.x;
      while (cx < b.x + b.w) {
        const bw = 2 + Math.floor(rand() * 5);
        if (rand() > 0.3) c.fillRect(cx, b.y, bw, b.h);
        cx += bw + 2 + Math.floor(rand() * 4);
      }
      c.restore();
    }

    layerDirty = false;
  }

  function notch(c, x, y, r) {
    c.save();
    c.globalCompositeOperation = 'destination-out';
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
    c.restore();
  }

  function rgba(hex, a) {
    const h = hex.replace('#', '');
    const n = h.length === 3 ? h.split('').map(x => x + x).join('') : h;
    const r = parseInt(n.slice(0, 2), 16), g = parseInt(n.slice(2, 4), 16), b = parseInt(n.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${a})`;
  }
  function mix(a, b, t) {
    const pa = parse(a), pb = parse(b);
    const to = i => Math.round(pa[i] + (pb[i] - pa[i]) * t);
    return `rgb(${to(0)},${to(1)},${to(2)})`;
  }
  function parse(hex) {
    const h = hex.replace('#', '');
    const n = h.length === 3 ? h.split('').map(x => x + x).join('') : h;
    return [parseInt(n.slice(0, 2), 16), parseInt(n.slice(2, 4), 16), parseInt(n.slice(4, 6), 16)];
  }

  /* ---------------- 绘制：照片 / 邮戳 / 文字 ---------------- */
  function photoBaseScale(p) {
    if (!img) return 1;
    return Math.max(p.w / img.width, p.h / img.height);
  }

  function clampPhoto(p) {
    if (!img) return;
    const s = photoBaseScale(p) * (p.zoom || 1);
    const dw = img.width * s, dh = img.height * s;
    const mx = Math.max(0, (dw - p.w) / 2);
    const my = Math.max(0, (dh - p.h) / 2);
    p.ox = clamp(p.ox || 0, -mx, mx);
    p.oy = clamp(p.oy || 0, -my, my);
  }

  function drawPhoto() {
    const p = design.photo;
    if (p.hidden) return;
    ctx.save();
    rr(ctx, p.x, p.y, p.w, p.h, p.r || 0);
    ctx.clip();
    if (img) {
      clampPhoto(p);
      const s = photoBaseScale(p) * (p.zoom || 1);
      const dw = img.width * s, dh = img.height * s;
      const cx = p.x + p.w / 2 + (p.ox || 0);
      const cy = p.y + p.h / 2 + (p.oy || 0);
      ctx.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh);
    } else {
      ctx.fillStyle = rgba(design.palette.ink, 0.05);
      ctx.fillRect(p.x, p.y, p.w, p.h);
      ctx.fillStyle = rgba(design.palette.ink, 0.38);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `600 34px ${FAM.sans}`;
      ctx.fillText('上传一张旅行照', p.x + p.w / 2, p.y + p.h / 2);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
    }
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = rgba(design.palette.ink, 0.14);
    ctx.lineWidth = 2;
    rr(ctx, p.x, p.y, p.w, p.h, p.r || 0);
    ctx.stroke();
    ctx.restore();
  }

  function drawStampCircle() {
    const deco = templateDecor();
    if (!design.decor.stamp || !deco.stamp) return;
    const st = itemByKey('stamp');
    if (!st || !st.text) return;
    const c = deco.stamp;
    ctx.save();
    ctx.strokeStyle = rgba(design.palette.accent, 0.95);
    ctx.lineWidth = 3;
    ctx.setLineDash([7, 5]);
    ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  function drawTexts() {
    design.items.forEach(it => {
      if (!it.text || it.hidden) return;
      const box = textBox(it);
      ctx.save();
      ctx.globalAlpha = it.alpha == null ? 1 : it.alpha;
      ctx.fillStyle = colorOf(it);
      setFont(ctx, it);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      if (it.rot) {
        ctx.translate(box.x + box.w / 2, box.y + box.h / 2);
        ctx.rotate(it.rot);
        ctx.translate(-(box.x + box.w / 2), -(box.y + box.h / 2));
      }
      drawSpaced(ctx, it, box.x, it.y);
      ctx.restore();
    });
  }

  function drawSelection() {
    if (!sel) return;
    const box = sel === 'photo' ? { ...design.photo } : (() => {
      const it = getItem(sel);
      return it ? textBox(it) : null;
    })();
    if (!box) return;
    const a = design.palette.accent;
    ctx.save();
    ctx.strokeStyle = a;
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 8]);
    ctx.strokeRect(box.x - 6, box.y - 6, box.w + 12, box.h + 12);
    ctx.setLineDash([]);
    ctx.fillStyle = a;
    ctx.beginPath();
    ctx.arc(box.x + box.w + 6, box.y + box.h + 6, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(box.x + box.w + 6, box.y + box.h + 6, 6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function render(withUI = true) {
    if (!ctx) return;
    if (layerDirty) paintBase();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(layer, 0, 0);
    drawPhoto();
    drawStampCircle();
    if (design.decor.stamp) {
      const deco = templateDecor();
      const st = itemByKey('stamp');
      if (deco.stamp && st && st.text) {
        // 邮戳里的小日期（从日期那行里抽 MM.DD）
        const d = String((itemByKey('date') || {}).text || '');
        const m = d.match(/(\d{1,2})[.\-/](\d{1,2})/);
        const short = m ? pad2(m[1]) + '.' + pad2(m[2]) : dotDate(todayStr()).slice(5);
        ctx.save();
        ctx.fillStyle = rgba(design.palette.accent, 0.95);
        ctx.font = `600 19px ${FAM.sans}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(short, deco.stamp.x, deco.stamp.y + 30);
        ctx.restore();
      }
    }
    drawTexts();
    if (withUI) drawSelection();
  }

  /* ---------------- 交互 ---------------- */
  function toCanvas(e) {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (H / r.height) };
  }

  function handleHit(p) {
    if (!sel) return false;
    const box = sel === 'photo' ? { ...design.photo } : (() => {
      const it = getItem(sel);
      return it ? textBox(it) : null;
    })();
    if (!box) return false;
    const hx = box.x + box.w + 6, hy = box.y + box.h + 6;
    return Math.hypot(p.x - hx, p.y - hy) < 34;
  }

  function hitTest(p) {
    for (let i = design.items.length - 1; i >= 0; i--) {
      const it = design.items[i];
      if (!it.text || it.hidden) continue;
      const b = textBox(it);
      if (p.x >= b.x - 8 && p.x <= b.x + b.w + 8 && p.y >= b.y - 8 && p.y <= b.y + b.h + 8) return it.id;
    }
    const ph = design.photo;
    if (!ph.hidden && p.x >= ph.x && p.x <= ph.x + ph.w && p.y >= ph.y && p.y <= ph.y + ph.h) return 'photo';
    return null;
  }

  function onDown(e) {
    if (inlineEl && !inlineEl.hidden) commitInline();
    const p = toCanvas(e);
    try { canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId); } catch (_) { }

    if (handleHit(p)) {
      const box = sel === 'photo' ? { ...design.photo } : textBox(getItem(sel));
      drag = { mode: 'resize', id: sel, start: p, box, baseSize: sel !== 'photo' ? (getItem(sel) || {}).size : 0 };
      render();
      return;
    }

    const hit = hitTest(p);
    if (!hit) { sel = null; render(); syncSelPanel(); return; }
    sel = hit;
    const target = hit === 'photo' ? design.photo : getItem(hit);
    drag = {
      mode: hit === 'photo' ? (e.shiftKey ? 'panimg' : 'moveframe') : 'move',
      id: hit,
      start: p,
      ox: target.x != null ? target.x : 0,
      oy: target.y != null ? target.y : 0,
      pox: design.photo.ox || 0,
      poy: design.photo.oy || 0
    };
    render();
    syncSelPanel();
  }

  function onMove(e) {
    if (!drag) return;
    const p = toCanvas(e);
    const dx = p.x - drag.start.x, dy = p.y - drag.start.y;

    if (drag.mode === 'move') {
      const it = getItem(drag.id);
      if (it) { it.x = Math.round(drag.ox + dx); it.y = Math.round(drag.oy + dy); }
    } else if (drag.mode === 'moveframe') {
      const ph = design.photo;
      ph.x = Math.round(clamp(drag.ox + dx, 0, W - ph.w));
      ph.y = Math.round(clamp(drag.oy + dy, 0, H - ph.h));
    } else if (drag.mode === 'panimg') {
      design.photo.ox = drag.pox + dx;
      design.photo.oy = drag.poy + dy;
      clampPhoto(design.photo);
    } else if (drag.mode === 'resize') {
      if (drag.id === 'photo') {
        const p2 = design.photo;
        p2.w = clamp(Math.round(p.x - p2.x), 140, W - p2.x - 20);
        p2.h = clamp(Math.round(p.y - p2.y), 140, H - p2.y - 20);
        clampPhoto(p2);
      } else {
        const it = getItem(drag.id);
        if (it) it.size = clamp(Math.round((drag.baseSize || it.size) * (1 + dy / 260)), 10, 260);
      }
    }
    render();
  }

  function onUp() {
    if (!drag) return;
    drag = null;
    syncSelPanel();
    queueDraftSave();
  }

  function onWheel(e) {
    if (sel !== 'photo') return;
    e.preventDefault();
    design.photo.zoom = clamp((design.photo.zoom || 1) * (1 - e.deltaY * 0.0012), 1, 4);
    clampPhoto(design.photo);
    render();
    syncSelPanel();
    queueDraftSave();
  }

  function onDblClick(e) {
    const p = toCanvas(e);
    const hit = hitTest(p);
    if (hit && hit !== 'photo') {
      sel = hit;
      render();
      syncSelPanel();
      startInline(getItem(hit));
    } else if (hit === 'photo') {
      design.photo.zoom = 1; design.photo.ox = 0; design.photo.oy = 0;
      render();
      toast('照片已复位');
    }
  }

  /* ---------------- 就地编辑文字 ---------------- */
  function startInline(item) {
    if (!item) return;
    const box = textBox(item);
    const k = stageEl.clientWidth / W;
    inlineEl.hidden = false;
    inlineEl.style.display = 'block';
    inlineEl.style.left = Math.max(0, box.x * k - 3) + 'px';
    inlineEl.style.top = Math.max(0, box.y * k - 3) + 'px';
    inlineEl.style.width = Math.max(96, box.w * k + 18) + 'px';
    inlineEl.style.height = Math.max(26, box.h * k + 6) + 'px';
    inlineEl.style.fontSize = (item.size * k) + 'px';
    inlineEl.style.fontWeight = item.weight || 500;
    inlineEl.style.fontFamily = FAM[item.family] || FAM.sans;
    inlineEl.style.letterSpacing = ((item.spacing || 0) * k) + 'px';
    inlineEl.style.color = colorOf(item);
    inlineEl.value = item.text || '';
    inlineEl.dataset.id = item.id;
    setTimeout(() => { inlineEl.focus(); inlineEl.select(); }, 0);
  }

  function commitInline() {
    if (!inlineEl || inlineEl.hidden) return;
    const it = getItem(inlineEl.dataset.id);
    if (it) {
      it.text = inlineEl.value;
      if (it.k === 'no' && !it.text.trim()) it.text = '';
      layerDirty = true;
    }
    inlineEl.hidden = true;
    inlineEl.style.display = 'none';
    render();
    syncSelPanel();
    queueDraftSave();
  }

  /* ---------------- 上传 / 解码任意格式 ---------------- */
  async function decodeImage(file) {
    const opts = [{ imageOrientation: 'from-image' }, {}];
    for (const o of opts) {
      try { return await createImageBitmap(file, o); } catch (err) { /* 继续尝试 */ }
    }
    return await new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const im = new Image();
      im.onload = () => { URL.revokeObjectURL(url); resolve(im); };
      im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
      im.src = url;
    });
  }

  function shrink(src) {
    const maxSide = 2600;
    const w = src.width || src.naturalWidth, h = src.height || src.naturalHeight;
    if (!w || Math.max(w, h) <= maxSide) return src;
    const k = maxSide / Math.max(w, h);
    const c = document.createElement('canvas');
    c.width = Math.round(w * k);
    c.height = Math.round(h * k);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return c;
  }

  async function useFile(file) {
    if (!file) return;
    toast('正在读取照片…');
    try {
      let bmp = await decodeImage(file);
      bmp = shrink(bmp);
      img = bmp;
      photoBlob = file;
      design.photo.hidden = false;
      design.photo.zoom = 1; design.photo.ox = 0; design.photo.oy = 0;
      render();
      idbPut('photos', 'draft', file).catch(() => {});
      queueDraftSave();
      toast('照片已放上票面');
    } catch (e) {
      toast('这个格式浏览器解不开，先转成 JPG / PNG / WebP 再试');
    }
  }

  /* ---------------- 存取 ---------------- */
  function ticketList() {
    if (!window.__ticket || typeof window.__ticket.get !== 'function') return [];
    const l = window.__ticket.get();
    return Array.isArray(l) ? l : [];
  }

  function nextNo() {
    let max = 0;
    ticketList().forEach(r => {
      const n = parseInt(String(r.no || '').replace(/\D/g, ''), 10);
      if (n > max) max = n;
    });
    return String(max + 1).padStart(4, '0');
  }

  function queueDraftSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try { localStorage.setItem(userKey(), JSON.stringify(design)); } catch (e) { /* 满了就算了 */ }
      if (window.__ticket && typeof window.__ticket.setDraft === 'function') window.__ticket.setDraft(design);
    }, 400);
  }

  function saveThumb(id) {
    const tw = 360, th = 480;
    const c = document.createElement('canvas');
    c.width = tw; c.height = th;
    const cx = c.getContext('2d');
    cx.fillStyle = design.palette.paper;
    cx.fillRect(0, 0, tw, th);
    cx.drawImage(canvas, 0, 0, tw, th);
    c.toBlob(b => { if (b) idbPut('thumbs', id, b).catch(() => {}); }, 'image/jpeg', 0.84);
  }

  function saveRecord() {
    if (!window.__ticket) { toast('工作台数据还没准备好，刷新一下'); return; }
    const city = (itemByKey('city') || {}).text || '未命名';
    const date = (itemByKey('date') || {}).text || dotDate(todayStr());
    const sub = (itemByKey('sub') || {}).text || '';
    const noItem = itemByKey('no');
    if (noItem && !/\d/.test(noItem.text || '')) {
      noItem.text = 'NO.' + nextNo();
      layerDirty = true;
      render();
    }
    const list = ticketList();
    const id = editingId || ('tk_' + Date.now().toString(36));
    const rec = {
      id, city, date, subtitle: sub, template: design.tpl,
      no: (noItem || {}).text || '',
      design: JSON.parse(JSON.stringify(design)),
      createdAt: (list.find(r => r.id === id) || {}).createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    const idx = list.findIndex(r => r.id === id);
    if (idx >= 0) list[idx] = rec; else list.unshift(rec);
    window.__ticket.set(list);

    if (photoBlob) idbPut('photos', id, photoBlob).catch(() => {});
    saveThumb(id);
    editingId = id;
    renderHistory();
    toast(idx >= 0 ? '票根已更新' : '已存进「我的票根」');
  }

  function download() {
    canvas.toBlob(blob => {
      if (!blob) { toast('导出失败，换个浏览器试试'); return; }
      const city = ((itemByKey('city') || {}).text || '旅行').replace(/[\\/:*?"<>|]/g, '');
      const date = ((itemByKey('date') || {}).text || todayStr()).replace(/[^\d.\-]/g, '') || 'ticket';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `票根-${city}-${date}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast('图片已开始下载');
    }, 'image/png');
  }

  /* ---------------- 历史列表 ---------------- */
  let urls = [];
  async function renderHistory() {
    const box = $('#ticketHistory');
    if (!box) return;
    urls.forEach(u => URL.revokeObjectURL(u));
    urls = [];
    box.innerHTML = '';
    const list = ticketList();
    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'ticket-empty';
      empty.textContent = '还没有票根。排好版点「存进票根」，就会出现在这里。';
      box.appendChild(empty);
      return;
    }
    for (const rec of list.slice(0, 30)) {
      const item = document.createElement('div');
      item.className = 'ticket-item';
      const im = document.createElement('img');
      im.alt = (rec.city || '旅行') + ' 票根';
      im.loading = 'lazy';
      item.appendChild(im);
      try {
        let blob = await idbGet('thumbs', rec.id).catch(() => null);
        if (!blob) blob = await idbGet('photos', rec.id).catch(() => null);
        if (blob) { const u = URL.createObjectURL(blob); urls.push(u); im.src = u; }
      } catch (e) { /* 忽略 */ }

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
      del.textContent = '×';
      del.title = '删除';
      del.addEventListener('click', e => {
        e.stopPropagation();
        if (!confirm('删除这张票根？')) return;
        const rest = ticketList().filter(r => r.id !== rec.id);
        window.__ticket.set(rest);
        idbDel(rec.id).catch(() => {});
        if (editingId === rec.id) { editingId = null; }
        renderHistory();
        toast('已删除');
      });
      item.appendChild(del);

      item.addEventListener('click', () => openRecord(rec));
      box.appendChild(item);
    }
  }

  async function openRecord(rec) {
    if (rec.design && rec.design.items) {
      design = JSON.parse(JSON.stringify(rec.design));
    } else {
      // 兼容最早那版只存了字段的记录
      design = buildDesign(TPL[rec.template] ? rec.template : 'retro');
      const c = itemByKey('city'); if (c) c.text = rec.city || c.text;
      const d = itemByKey('date'); if (d) d.text = rec.date || d.text;
      const s = itemByKey('sub'); if (s) s.text = rec.subtitle || '';
    }
    editingId = rec.id;
    layerDirty = true;
    sel = null;
    render();
    syncPanel();
    try {
      const blob = await idbGet('photos', rec.id);
      if (blob) {
        img = shrink(await decodeImage(blob));
        photoBlob = blob;
        render();
      } else {
        img = null; photoBlob = null; render();
      }
    } catch (e) { /* 没照片也能编字 */ }
    stageEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
    toast('已载入，可以继续改');
  }

  /* ---------------- 面板 ---------------- */
  function buildPanels() {
    const tplWrap = $('#tkTemplates');
    tplWrap.innerHTML = '';
    Object.keys(TPL).forEach(k => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tk-tpl';
      b.dataset.tpl = k;
      b.innerHTML = TPL[k].name + '<small>' + TPL[k].sub + '</small>';
      b.addEventListener('click', () => applyTemplate(k));
      tplWrap.appendChild(b);
    });

    const bgWrap = $('#tkBgs');
    bgWrap.innerHTML = '';
    BG_LIST.forEach(bg => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tk-chip';
      b.dataset.bg = bg.id;
      b.textContent = bg.label;
      b.addEventListener('click', () => { design.bg = bg.id; layerDirty = true; render(); syncPanel(); queueDraftSave(); });
      bgWrap.appendChild(b);
    });

    const decWrap = $('#tkDecors');
    decWrap.innerHTML = '';
    DECOR_LIST.forEach(d => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tk-chip';
      b.dataset.decor = d.id;
      b.textContent = d.label;
      b.addEventListener('click', () => { toggleDecor(d.id); });
      decWrap.appendChild(b);
    });

    const palWrap = $('#tkPalettes');
    palWrap.innerHTML = '';
    PALETTES.forEach((p, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tk-swatch';
      b.dataset.pal = String(i);
      b.title = p.name;
      b.style.background = `linear-gradient(135deg, ${p.palette.paper} 0 50%, ${p.palette.ink} 50% 100%)`;
      b.addEventListener('click', () => {
        design.palette = { ...p.palette };
        layerDirty = true;
        render(); syncPanel(); queueDraftSave();
      });
      palWrap.appendChild(b);
    });
  }

  function toggleDecor(id) {
    if (id === 'holes') {
      const order = ['', 'edge', 'film'];
      const cur = TPL[design.tpl].decor.holes || '';
      const i = order.indexOf(cur);
      // 依次在 关闭 / 邮票齿孔 / 胶片齿孔 之间轮换
      design._holesCycle = ((design._holesCycle || 0) + 1) % 3;
      const next = ['', 'edge', 'film'][design._holesCycle];
      TPL[design.tpl].decor.holes = next;
      design.holesOn = !!next;
      layerDirty = true;
      render(); syncPanel(); queueDraftSave();
      return;
    }
    if (id === 'frame') {
      const cur = TPL[design.tpl].decor.frame || 0;
      TPL[design.tpl].decor.frame = cur === 0 ? 2 : 0;
      design.decor.frame = TPL[design.tpl].decor.frame;
      layerDirty = true;
      render(); syncPanel(); queueDraftSave();
      return;
    }
    if (id === 'tear') {
      const cur = TPL[design.tpl].decor.tear;
      if (!cur) { toast('这套样式没有撕口设计'); return; }
      design.decor.tear = !design.decor.tear;
    } else {
      design.decor[id] = !design.decor[id];
    }
    layerDirty = true;
    render(); syncPanel(); queueDraftSave();
  }

  function applyTemplate(k) {
    const t = TPL[k];
    const prevItems = design ? design.items : [];
    const keep = {};
    prevItems.forEach(it => { if (it.text) keep[it.k] = it.text; });
    const fresh = buildDesign(k);
    fresh.items.forEach(it => {
      if (keep[it.k] != null && keep[it.k] !== '') it.text = keep[it.k];
    });
    if (design) {
      // 用户自己调过颜色就保留，没调过就用新样式自带的配色
      const oldDef = TPL[design.tpl] ? TPL[design.tpl].palette : null;
      const untouched = oldDef && ['paper', 'ink', 'accent'].every(k2 => design.palette[k2] === oldDef[k2]);
      if (!untouched) fresh.palette = { ...design.palette };
      fresh.photo.zoom = design.photo.zoom;
      fresh.photo.ox = design.photo.ox;
      fresh.photo.oy = design.photo.oy;
      fresh.photo.hidden = design.photo.hidden;
    }
    design = fresh;
    design._holesCycle = ['', 'edge', 'film'].indexOf(t.decor.holes || '');
    if (design._holesCycle < 0) design._holesCycle = 0;
    sel = null;
    layerDirty = true;
    render();
    syncPanel();
    queueDraftSave();
  }

  function syncPanel() {
    $$('#tkTemplates .tk-tpl').forEach(b => b.classList.toggle('is-on', b.dataset.tpl === design.tpl));
    $$('#tkBgs .tk-chip').forEach(b => b.classList.toggle('is-on', b.dataset.bg === design.bg));
    $$('#tkDecors .tk-chip').forEach(b => {
      const id = b.dataset.decor;
      let on = false;
      if (id === 'holes') on = !!TPL[design.tpl].decor.holes;
      else if (id === 'frame') on = !!TPL[design.tpl].decor.frame;
      else on = !!design.decor[id];
      b.classList.toggle('is-on', on);
    });
    const pal = $('#tkPaper'); if (pal) pal.value = design.palette.paper;
    const ink = $('#tkInk'); if (ink) ink.value = design.palette.ink;
    const acc = $('#tkAccent'); if (acc) acc.value = design.palette.accent;
    $$('#tkPalettes .tk-swatch').forEach(b => {
      const p = PALETTES[+b.dataset.pal].palette;
      b.classList.toggle('is-on', p.paper === design.palette.paper && p.accent === design.palette.accent);
    });
    syncSelPanel();
  }

  function syncSelPanel() {
    const sec = $('#tkSelSec');
    const body = $('#tkSelBody');
    if (!sec || !body) return;
    if (!sel) { sec.hidden = true; body.innerHTML = ''; return; }
    sec.hidden = false;
    body.innerHTML = '';

    const name = document.createElement('p');
    name.className = 'tk-selname';

    if (sel === 'photo') {
      name.innerHTML = '🖼 照片 <span>· 拖动挪位置，Shift+拖动挪画面，滚轮缩放</span>';
      body.appendChild(name);

      const zoom = mkRange('缩放', 100, 400, Math.round((design.photo.zoom || 1) * 100), v => {
        design.photo.zoom = v / 100; clampPhoto(design.photo); render(); queueDraftSave();
      }, '%');
      body.appendChild(zoom);

      const rad = mkRange('圆角', 0, 80, design.photo.r || 0, v => {
        design.photo.r = v; render(); queueDraftSave();
      }, 'px');
      body.appendChild(rad);

      const row = document.createElement('div');
      row.className = 'tk-row';
      row.style.marginTop = '10px';
      const reset = mkBtn('照片复位', () => {
        design.photo.zoom = 1; design.photo.ox = 0; design.photo.oy = 0; render(); syncSelPanel(); queueDraftSave();
      });
      const rep = mkBtn('重新上传', () => $('#tkFile').click());
      row.appendChild(reset); row.appendChild(rep);
      body.appendChild(row);
      return;
    }

    const it = getItem(sel);
    if (!it) { sec.hidden = true; return; }
    name.innerHTML = '✏️ ' + (LABEL[it.k] || '文字') + ' <span>· 双击可直接改字</span>';
    body.appendChild(name);

    const txt = document.createElement('input');
    txt.type = 'text';
    txt.value = it.text || '';
    txt.placeholder = '输入文字…';
    txt.style.cssText = 'width:100%;padding:8px 10px;font-size:13px;border:1px solid rgba(61,40,23,.14);border-radius:8px;background:var(--bg-soft);color:var(--text);font-family:inherit;';
    txt.addEventListener('input', () => { it.text = txt.value; render(); queueDraftSave(); });
    body.appendChild(txt);

    body.appendChild(mkRange('字号', 10, 200, it.size, v => { it.size = v; render(); queueDraftSave(); }, 'px'));

    const colorRow = document.createElement('div');
    colorRow.className = 'tk-field';
    const lab = document.createElement('span');
    lab.textContent = '字色';
    const ci = document.createElement('input');
    ci.type = 'color';
    ci.value = toHex(colorOf(it));
    ci.style.cssText = 'width:32px;height:24px;padding:0;border:1px solid rgba(61,40,23,.15);border-radius:5px;background:none;cursor:pointer;';
    ci.addEventListener('input', () => { it.colorKey = 'custom'; it.color = ci.value; render(); queueDraftSave(); });
    colorRow.appendChild(lab); colorRow.appendChild(ci);
    body.appendChild(colorRow);

    const famRow = document.createElement('div');
    famRow.className = 'tk-chips';
    famRow.style.marginTop = '8px';
    [['sans', '黑体'], ['serif', '宋体'], ['mono', '等宽']].forEach(([f, label]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tk-chip' + (it.family === f ? ' is-on' : '');
      b.textContent = label;
      b.addEventListener('click', () => { it.family = f; render(); syncSelPanel(); queueDraftSave(); });
      famRow.appendChild(b);
    });
    body.appendChild(famRow);

    const row2 = document.createElement('div');
    row2.className = 'tk-row';
    row2.style.marginTop = '10px';
    row2.appendChild(mkBtn('删除这行', () => {
      it.hidden = true;
      sel = null;
      render(); syncSelPanel(); queueDraftSave();
    }));
    row2.appendChild(mkBtn('重置字号', () => {
      const base = TPL[design.tpl].items.find(x => x.k === it.k);
      if (base) it.size = base.size;
      render(); syncSelPanel();
    }));
    body.appendChild(row2);
  }

  function toHex(c) {
    if (!c) return '#000000';
    if (c[0] === '#') return c.length === 4 ? '#' + c.slice(1).split('').map(x => x + x).join('') : c;
    const m = c.match(/\d+/g);
    if (!m) return '#000000';
    return '#' + m.slice(0, 3).map(n => (+n).toString(16).padStart(2, '0')).join('');
  }

  function mkRange(label, min, max, val, cb, unit) {
    const wrap = document.createElement('label');
    wrap.className = 'tk-field';
    const span = document.createElement('span');
    span.textContent = label;
    const inp = document.createElement('input');
    inp.type = 'range';
    inp.min = min; inp.max = max; inp.value = val;
    const out = document.createElement('output');
    out.textContent = val + (unit || '');
    inp.addEventListener('input', () => {
      const v = +inp.value;
      out.textContent = v + (unit || '');
      cb(v);
    });
    wrap.appendChild(span); wrap.appendChild(inp); wrap.appendChild(out);
    return wrap;
  }

  function mkBtn(text, fn) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-ghost';
    b.textContent = text;
    b.addEventListener('click', fn);
    return b;
  }

  /* ---------------- 初始化 ---------------- */
  function bindOnce() {
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('dblclick', onDblClick);

    inlineEl.addEventListener('blur', commitInline);
    inlineEl.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commitInline(); }
      if (e.key === 'Escape') { inlineEl.hidden = true; inlineEl.style.display = 'none'; }
    });

    $('#tkUpload').addEventListener('click', () => $('#tkFile').click());
    $('#tkFile').addEventListener('change', e => {
      const f = e.target.files && e.target.files[0];
      useFile(f);
      e.target.value = '';
    });
    $('#tkSave').addEventListener('click', saveRecord);
    $('#tkDownload').addEventListener('click', download);

    stageEl.addEventListener('dragover', e => { e.preventDefault(); });
    stageEl.addEventListener('drop', e => {
      e.preventDefault();
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      useFile(f);
    });

    ['#tkPaper', '#tkInk', '#tkAccent'].forEach((sel2, i) => {
      const el = $(sel2);
      if (!el) return;
      el.addEventListener('input', () => {
        const key = ['paper', 'ink', 'accent'][i];
        design.palette[key] = el.value;
        layerDirty = true;
        render(); syncPanel(); queueDraftSave();
      });
    });

    function addExtra(text, size) {
      const it = {
        id: uid(), k: 'extra', text: text,
        x: 96 + Math.round(Math.random() * 120), y: 520 + Math.round(Math.random() * 160),
        size: size || 30, family: 'sans', weight: 500,
        colorKey: 'ink', alpha: 1, rot: 0
      };
      design.items.push(it);
      sel = it.id;
      render(); syncSelPanel(); queueDraftSave();
      return it;
    }

    // 贴纸素材：点一下直接落到票面上，再拖到想要的位置
    const STICKERS = ['✈️', '🗺️', '📍', '⭐', '❤️', '🎫', '🌅', '⛰️', '🌊', '☕', '📷', '🧳'];
    const stickerSec = $('#tkDecors').closest('.tk-sec');
    if (stickerSec && !$('#tkStickers')) {
      const h = document.createElement('h4');
      h.textContent = '贴纸';
      h.style.marginTop = '14px';
      const wrap = document.createElement('div');
      wrap.className = 'tk-chips';
      wrap.id = 'tkStickers';
      STICKERS.forEach(sym => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'tk-chip';
        b.style.fontSize = '16px';
        b.textContent = sym;
        b.addEventListener('click', () => { addExtra(sym, 96); toast('贴纸已放上票面，拖到喜欢的位置'); });
        wrap.appendChild(b);
      });
      stickerSec.appendChild(h);
      stickerSec.appendChild(wrap);
    }

    $('#tkAddText').addEventListener('click', () => {
      const it = addExtra('新的文字', 30);
      startInline(it);
    });

    $('#tkDelSel').addEventListener('click', () => {
      if (!sel) { toast('先在画面上点一个元素'); return; }
      if (sel === 'photo') {
        design.photo.hidden = true;
        sel = null;
      } else {
        const it = getItem(sel);
        if (it) it.hidden = true;
        sel = null;
      }
      render(); syncSelPanel(); queueDraftSave();
    });

    window.addEventListener('keydown', e => {
      if (!sel || (inlineEl && !inlineEl.hidden)) return;
      const tag = (document.activeElement || {}).tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const step = e.shiftKey ? 10 : 2;
      const target = sel === 'photo' ? design.photo : getItem(sel);
      if (!target) return;
      if (e.key === 'ArrowLeft') { target.x -= step; render(); e.preventDefault(); }
      else if (e.key === 'ArrowRight') { target.x += step; render(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { target.y -= step; render(); e.preventDefault(); }
      else if (e.key === 'ArrowDown') { target.y += step; render(); e.preventDefault(); }
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (sel === 'photo') design.photo.hidden = true;
        else { const it = getItem(sel); if (it) it.hidden = true; }
        sel = null; render(); syncSelPanel(); queueDraftSave(); e.preventDefault();
      }
      queueDraftSave();
    });
  }

  async function init() {
    stageEl = $('#tkStage');
    canvas = $('#tkCanvas');
    inlineEl = $('#tkInline');
    if (!stageEl || !canvas) return;
    canvas.width = W;
    canvas.height = H;
    ctx = canvas.getContext('2d');
    layer = document.createElement('canvas');
    layer.width = W;
    layer.height = H;
    layerCtx = layer.getContext('2d');

    // 恢复上次没保存的草稿
    let restored = false;
    try {
      const raw = localStorage.getItem(userKey());
      if (raw) {
        const d = JSON.parse(raw);
        if (d && d.items && d.items.length) { design = d; restored = true; }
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
      try {
        const blob = await idbGet('photos', 'draft');
        if (blob) { img = shrink(await decodeImage(blob)); photoBlob = blob; render(); }
      } catch (e) { /* 忽略 */ }
    }

    window.__ticketView = () => { renderHistory(); render(); syncPanel(); };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
