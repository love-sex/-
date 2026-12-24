/* ===========================================================
   旅行票根 · ticket.js
   选一张旅行照 + 城市 + 日期 → 一张纪念票根（3:4，1080×1440）
   纯前端：
     · 照片存 IndexedDB（think-ticket / photos），不占 localStorage 5MB 配额
     · 票面信息写进工作台本地数据（window.__ticket），跟着导出一起来
     · 票面用 Canvas 2D 画，没有外部依赖、不联网
   =========================================================== */
(function () {
  'use strict';

  const W = 1080, H = 1440;
  const DB_NAME = 'think-ticket';
  const STORE = 'photos';

  const FONT_SANS = '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif';
  const FONT_SERIF = '"Songti SC","STSong","SimSun","Noto Serif SC",serif';
  const FONT_MONO = 'ui-monospace,"SF Mono",Menlo,Consolas,monospace';

  const $ = (s, c = document) => c.querySelector(s);
  const pad2 = n => String(n).padStart(2, '0');
  const todayStr = () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  };
  const weekCN = iso => {
    const d = new Date((iso || todayStr()) + 'T00:00:00');
    return isNaN(d) ? '' : '周' + '日一二三四五六'[d.getDay()];
  };
  const dotDate = iso => (iso || '').replace(/-/g, '.');

  function toast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), 2200);
  }

  /* ---------------- IndexedDB：照片 + 缩略图 ---------------- */
  let _db = null;
  function db() {
    if (_db) return _db;
    _db = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 2);
      req.onupgradeneeded = () => {
        const d = req.result;
        ['photos', 'thumbs'].forEach(name => {
          if (!d.objectStoreNames.contains(name)) d.createObjectStore(name);
        });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return _db;
  }
  function idbPut(store, key, blob) {
    return db().then(d => new Promise((resolve, reject) => {
      const tx = d.transaction(store, 'readwrite');
      tx.objectStore(store).put(blob, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    }));
  }
  function idbGet(store, key) {
    return db().then(d => new Promise((resolve, reject) => {
      const tx = d.transaction(store, 'readonly');
      const r = tx.objectStore(store).get(key);
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => reject(r.error);
    }));
  }
  function idbDel(key) {
    return db().then(d => new Promise((resolve) => {
      const tx = d.transaction(['photos', 'thumbs'], 'readwrite');
      tx.objectStore('photos').delete(key);
      tx.objectStore('thumbs').delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    }));
  }

  /* ---------------- Canvas 小工具 ---------------- */
  function rr(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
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

  function setFont(ctx, size, weight, family) {
    const fam = family === 'serif' ? FONT_SERIF : family === 'mono' ? FONT_MONO : FONT_SANS;
    ctx.font = `${weight || 500} ${size}px ${fam}`;
  }

  function spaced(ctx, str, x, y, gap, align) {
    const chars = Array.from(String(str));
    const widths = chars.map(c => ctx.measureText(c).width);
    const total = widths.reduce((a, b) => a + b, 0) + gap * Math.max(0, chars.length - 1);
    let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
    const prev = ctx.textAlign;
    ctx.textAlign = 'left';
    for (let i = 0; i < chars.length; i++) { ctx.fillText(chars[i], cx, y); cx += widths[i] + gap; }
    ctx.textAlign = prev;
    return total;
  }

  function fitSize(ctx, str, maxW, start, weight, family) {
    let size = start;
    do {
      setFont(ctx, size, weight, family);
      if (ctx.measureText(str).width <= maxW) return size;
      size -= 4;
    } while (size > 22);
    return size;
  }

  function drawCover(ctx, img, x, y, w, h) {
    const iw = img.width, ih = img.height;
    const scale = Math.max(w / iw, h / ih);
    const sw = w / scale, sh = h / scale;
    ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, x, y, w, h);
  }

  function grain(ctx, rand, color, count, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    for (let i = 0; i < count; i++) {
      const x = rand() * W, y = rand() * H;
      ctx.fillRect(x, y, 1 + rand() * 1.6, 1 + rand() * 1.6);
    }
    ctx.restore();
  }

  function notch(ctx, x, y, r) {
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function barcode(ctx, rand, x, y, w, h, color) {
    ctx.save();
    ctx.fillStyle = color;
    let cx = x;
    while (cx < x + w) {
      const bw = 2 + Math.floor(rand() * 5);
      if (rand() > 0.32) ctx.fillRect(cx, y, bw, h);
      cx += bw + 2 + Math.floor(rand() * 4);
    }
    ctx.restore();
  }

  function stamp(ctx, cx, cy, r, color, title, sub, rot) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot || -0.12);
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = color;
    setFont(ctx, Math.round(r * 0.30), 700, 'sans');
    ctx.textAlign = 'center';
    ctx.fillText(title, 0, -r * 0.06);
    setFont(ctx, Math.round(r * 0.20), 600, 'sans');
    ctx.fillText(sub, 0, r * 0.34);
    ctx.restore();
  }

  function photoBox(ctx, img, x, y, w, h, radius, paper, hintColor) {
    ctx.save();
    rr(ctx, x, y, w, h, radius);
    ctx.clip();
    if (img) {
      drawCover(ctx, img, x, y, w, h);
    } else {
      ctx.fillStyle = paper;
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = hintColor;
      setFont(ctx, 34, 600, 'sans');
      ctx.textAlign = 'center';
      ctx.fillText('选一张旅行照', x + w / 2, y + h / 2 + 12);
      ctx.textAlign = 'left';
    }
    ctx.restore();
  }

  /* ---------------- 三套票面 ---------------- */

  // ① 车票：米色纸、圆角照片、横向撕口、右上存根
  function drawRetro(ctx, t, img, rand) {
    const paper = '#f6efe1', ink = '#2d1f15', sub = '#8a7455', line = '#d8c8a6', gold = '#a8833a';

    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, W, H);
    grain(ctx, rand, '#8a7455', 2200, 0.07);

    ctx.fillStyle = gold;
    setFont(ctx, 22, 700, 'sans');
    spaced(ctx, 'THINK · TRAVEL', 72, 96, 6, 'left');
    ctx.fillStyle = sub;
    setFont(ctx, 22, 600, 'mono');
    ctx.textAlign = 'right';
    ctx.fillText('NO.' + t.no, W - 72, 96);
    ctx.textAlign = 'left';

    ctx.strokeStyle = line; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(72, 128); ctx.lineTo(W - 72, 128); ctx.stroke();

    const px = 72, py = 168, pw = W - 144, ph = 660;
    photoBox(ctx, img, px, py, pw, ph, 20, '#e8dbc0', '#a8946f');
    ctx.save();
    ctx.strokeStyle = 'rgba(45,31,21,.16)'; ctx.lineWidth = 3;
    rr(ctx, px, py, pw, ph, 20); ctx.stroke();
    ctx.restore();

    ctx.fillStyle = gold;
    setFont(ctx, 22, 600, 'sans');
    spaced(ctx, 'DESTINATION · 目的地', px, 890, 3);

    const city = (t.city || '').trim() || '未填写城市';
    const cSize = fitSize(ctx, city, pw, 104, 800, 'serif');
    setFont(ctx, cSize, 800, 'serif');
    ctx.fillStyle = ink;
    ctx.fillText(city, px, 1000);

    ctx.fillStyle = sub;
    setFont(ctx, 34, 500, 'mono');
    const dTxt = dotDate(t.date);
    ctx.fillText(dTxt, px, 1066);
    const dw = ctx.measureText(dTxt).width;
    ctx.fillStyle = gold;
    setFont(ctx, 28, 600, 'sans');
    ctx.fillText(weekCN(t.date), px + dw + 22, 1065);

    if (t.subtitle) {
      const sSize = fitSize(ctx, t.subtitle, pw, 30, 400, 'serif');
      setFont(ctx, sSize, 400, 'serif');
      ctx.fillStyle = '#6b563c';
      ctx.fillText('「' + t.subtitle + '」', px, 1122);
    }

    const ty = 1168;
    ctx.save();
    ctx.setLineDash([12, 12]); ctx.strokeStyle = '#cdbc98'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(0, ty); ctx.lineTo(W, ty); ctx.stroke();
    ctx.restore();
    notch(ctx, 0, ty, 26);
    notch(ctx, W, ty, 26);

    ctx.fillStyle = sub;
    setFont(ctx, 19, 600, 'sans');
    spaced(ctx, 'STUB · 存根', 72, 1234, 3);
    ctx.fillStyle = ink;
    setFont(ctx, 30, 700, 'sans');
    ctx.fillText((t.city || '—').slice(0, 10), 72, 1290);
    ctx.fillStyle = sub;
    setFont(ctx, 20, 400, 'sans');
    ctx.fillText('想想工作台 · 旅行票根', 72, 1336);

    barcode(ctx, rand, 660, 1216, 300, 96, '#2d1f15');
    stamp(ctx, 500, 1290, 72, gold, '旅程', dotDate(t.date).slice(5), -0.14);
  }

  // ② 登机牌：深墨底、竖向撕口、右侧座位与条码
  function drawBoard(ctx, t, img, rand) {
    const bg = '#1b2a33', ink = '#f2ece1', sub = '#9db0b8', line = '#3d5460', gold = '#c9a35a';

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    grain(ctx, rand, '#ffffff', 1600, 0.035);

    ctx.fillStyle = gold;
    setFont(ctx, 22, 700, 'sans');
    spaced(ctx, 'BOARDING PASS', 64, 98, 6, 'left');
    ctx.fillStyle = sub;
    setFont(ctx, 20, 600, 'mono');
    ctx.textAlign = 'right';
    ctx.fillText('NO.' + t.no, W - 64, 96);
    ctx.textAlign = 'left';

    photoBox(ctx, img, 64, 144, W - 128, 624, 22, '#24333d', '#7c8f99');
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,.10)'; ctx.lineWidth = 3;
    rr(ctx, 64, 144, W - 128, 624, 22); ctx.stroke();
    ctx.restore();

    // 竖向撕口
    const tx = 744;
    ctx.save();
    ctx.setLineDash([12, 12]); ctx.strokeStyle = line; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(tx, 856); ctx.lineTo(tx, H); ctx.stroke();
    ctx.restore();
    notch(ctx, tx, 856, 26);

    ctx.fillStyle = gold;
    setFont(ctx, 18, 600, 'sans');
    spaced(ctx, 'FROM · 出发地', 64, 916, 3);

    const city = (t.city || '').trim() || '未填写城市';
    const cSize = fitSize(ctx, city, 620, 92, 800, 'serif');
    setFont(ctx, cSize, 800, 'serif');
    ctx.fillStyle = ink;
    ctx.fillText(city, 64, 1012);

    ctx.fillStyle = sub;
    setFont(ctx, 18, 600, 'sans');
    spaced(ctx, 'DATE · 日期', 64, 1080, 3);
    ctx.fillStyle = ink;
    setFont(ctx, 40, 500, 'mono');
    const dTxt = dotDate(t.date);
    ctx.fillText(dTxt, 64, 1132);
    const dw = ctx.measureText(dTxt).width;
    ctx.fillStyle = gold;
    setFont(ctx, 26, 600, 'sans');
    ctx.fillText(weekCN(t.date), 64 + dw + 20, 1130);

    if (t.subtitle) {
      const sSize = fitSize(ctx, t.subtitle, 620, 28, 400, 'serif');
      setFont(ctx, sSize, 400, 'serif');
      ctx.fillStyle = '#c8c1b4';
      ctx.fillText('「' + t.subtitle + '」', 64, 1190);
    }

    ctx.strokeStyle = line; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(64, 1236); ctx.lineTo(700, 1236); ctx.stroke();
    ctx.fillStyle = sub;
    setFont(ctx, 18, 600, 'sans');
    spaced(ctx, 'THINK WORKBENCH · 旅行存根', 64, 1290, 2);

    // 右侧存根
    const seat = '12A';
    ctx.fillStyle = gold;
    setFont(ctx, 16, 600, 'sans');
    spaced(ctx, 'SEAT', 790, 916, 3);
    ctx.fillStyle = ink;
    setFont(ctx, 52, 700, 'mono');
    ctx.fillText(seat, 790, 970);

    ctx.fillStyle = gold;
    setFont(ctx, 16, 600, 'sans');
    spaced(ctx, 'GATE', 790, 1032, 3);
    ctx.fillStyle = ink;
    setFont(ctx, 40, 700, 'mono');
    ctx.fillText('A1', 790, 1080);

    barcode(ctx, rand, 790, 1122, 218, 86, ink);
    stamp(ctx, 900, 1310, 64, gold, '已登机', dotDate(t.date).slice(5), 0.1);
  }

  // ③ 门票：深棕底、金色双框、ADMIT ONE
  function drawAdmit(ctx, t, img, rand) {
    const bg = '#3a2a1c', ink = '#f4e7cf', sub = '#c0a37c', cream = '#f4e7cf';

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    grain(ctx, rand, '#000000', 2200, 0.10);

    ctx.strokeStyle = 'rgba(201,163,90,.55)'; ctx.lineWidth = 3;
    ctx.strokeRect(34, 34, W - 68, H - 68);
    ctx.strokeStyle = 'rgba(201,163,90,.28)'; ctx.lineWidth = 1.5;
    ctx.strokeRect(52, 52, W - 104, H - 104);

    ctx.fillStyle = '#c9a35a';
    setFont(ctx, 20, 700, 'sans');
    spaced(ctx, 'THINK · TRAVEL', 84, 106, 5, 'left');
    ctx.textAlign = 'right';
    spaced(ctx, 'ADMIT ONE', W - 84, 106, 5, 'right');
    ctx.textAlign = 'left';

    // 米色描边照片
    ctx.fillStyle = cream;
    rr(ctx, 76, 140, W - 152, 720, 8);
    ctx.fill();
    photoBox(ctx, img, 88, 152, W - 176, 696, 4, '#d9c6a5', '#8a7455');

    ctx.fillStyle = '#c9a35a';
    setFont(ctx, 20, 600, 'sans');
    spaced(ctx, 'CITY · 城市', 84, 920, 3);

    const city = (t.city || '').trim() || '未填写城市';
    const cSize = fitSize(ctx, city, W - 168, 96, 800, 'serif');
    setFont(ctx, cSize, 800, 'serif');
    ctx.fillStyle = ink;
    ctx.fillText(city, 84, 1018);

    ctx.fillStyle = sub;
    setFont(ctx, 32, 500, 'mono');
    const dTxt = dotDate(t.date);
    ctx.fillText(dTxt, 84, 1082);
    const dw = ctx.measureText(dTxt).width;
    ctx.fillStyle = '#c9a35a';
    setFont(ctx, 26, 600, 'sans');
    ctx.fillText(weekCN(t.date), 84 + dw + 20, 1080);

    const ty = 1126;
    ctx.save();
    ctx.setLineDash([12, 12]); ctx.strokeStyle = 'rgba(201,163,90,.5)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(0, ty); ctx.lineTo(W, ty); ctx.stroke();
    ctx.restore();
    notch(ctx, 0, ty, 26);
    notch(ctx, W, ty, 26);

    ctx.fillStyle = '#c9a35a';
    setFont(ctx, 18, 600, 'sans');
    spaced(ctx, 'STUB · 存根', 84, 1192, 3);
    ctx.fillStyle = ink;
    setFont(ctx, 28, 700, 'sans');
    ctx.fillText((t.city || '—').slice(0, 10), 84, 1246);
    ctx.fillStyle = sub;
    const stubTxt = t.subtitle || '想想工作台 · 旅行票根';
    setFont(ctx, fitSize(ctx, stubTxt, 380, 19, 400, 'sans'), 400, 'sans');
    ctx.fillText(stubTxt, 84, 1292);

    barcode(ctx, rand, 690, 1176, 300, 90, cream);
    stamp(ctx, 520, 1250, 70, '#c9a35a', '纪念', dotDate(t.date).slice(5), -0.1);
  }

  /* ---------------- 模块状态 ---------------- */
  const state = {
    theme: 'retro',
    img: null,
    photoBlob: null,
    editingId: null,
    urls: []
  };

  let canvas = null;

  const THEMES = {
    retro: { label: '车票', sub: '米色纸质 · 撕口存根' },
    board: { label: '登机牌', sub: '深墨底 · 竖撕口' },
    admit: { label: '门票', sub: '深棕金框 · ADMIT ONE' }
  };

  function ticketList() {
    if (!window.__ticket || typeof window.__ticket.get !== 'function') return [];
    const list = window.__ticket.get();
    return Array.isArray(list) ? list : [];
  }

  function nextNo() {
    const list = ticketList();
    let max = 0;
    list.forEach(r => { const n = parseInt(String(r.no).replace(/\D/g, ''), 10); if (n > max) max = n; });
    return String(max + 1).padStart(4, '0');
  }

  function currentTicket() {
    const rec = state.editingId ? ticketList().find(r => r.id === state.editingId) : null;
    const city = ($('#ticketCity') || {}).value || '';
    const date = ($('#ticketDate') || {}).value || todayStr();
    const subtitle = ($('#ticketSub') || {}).value || '';
    return {
      city: city.trim(),
      date,
      subtitle: subtitle.trim(),
      theme: state.theme,
      no: (rec && rec.no) || nextNo()
    };
  }

  /* ---------------- 渲染 ---------------- */
  function render() {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const t = currentTicket();
    const rand = mulberry32(hash(t.city + t.date + t.theme + t.no));
    if (t.theme === 'board') drawBoard(ctx, t, state.img, rand);
    else if (t.theme === 'admit') drawAdmit(ctx, t, state.img, rand);
    else drawRetro(ctx, t, state.img, rand);
  }

  function renderThemeChips() {
    const wrap = $('#ticketThemes');
    if (!wrap) return;
    Array.from(wrap.querySelectorAll('.ticket-theme')).forEach(b => {
      b.classList.toggle('is-active', b.dataset.theme === state.theme);
      b.setAttribute('aria-pressed', b.dataset.theme === state.theme ? 'true' : 'false');
    });
  }

  function clearUrls() {
    state.urls.forEach(u => URL.revokeObjectURL(u));
    state.urls = [];
  }

  async function renderHistory() {
    const box = $('#ticketHistory');
    if (!box) return;
    clearUrls();
    box.innerHTML = '';
    const list = ticketList();
    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'ticket-empty';
      empty.textContent = '还没有票根。选张照片做第一张吧 —— 照片只存在你自己的设备里。';
      box.appendChild(empty);
      return;
    }
    for (const rec of list.slice(0, 30)) {
      const item = document.createElement('div');
      item.className = 'ticket-item';
      item.title = '点击继续编辑';

      const img = document.createElement('img');
      img.alt = (rec.city || '旅行') + ' 票根';
      img.loading = 'lazy';
      item.appendChild(img);

      try {
        // 优先用票面缩略图，老数据没有缩略图时退回原照
        let blob = await idbGet('thumbs', rec.id).catch(() => null);
        if (!blob) blob = await idbGet('photos', rec.id).catch(() => null);
        if (blob) {
          const url = URL.createObjectURL(blob);
          state.urls.push(url);
          img.src = url;
        }
      } catch (e) { /* 图片丢了就留空，不影响列表 */ }

      const meta = document.createElement('div');
      meta.className = 'ticket-item-meta';
      const b = document.createElement('b');
      b.textContent = rec.city || '未命名';
      const s = document.createElement('span');
      s.textContent = dotDate(rec.date) + ' · ' + ((THEMES[rec.theme] || THEMES.retro).label);
      meta.appendChild(b);
      meta.appendChild(s);
      item.appendChild(meta);

      const del = document.createElement('button');
      del.className = 'ticket-item-del';
      del.type = 'button';
      del.textContent = '×';
      del.title = '删除这张票根';
      del.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!confirm('删除这张票根？（照片也会一起删掉）')) return;
        const rest = ticketList().filter(r => r.id !== rec.id);
        window.__ticket.set(rest);
        await idbDel(rec.id).catch(() => {});
        if (state.editingId === rec.id) resetEditor();
        renderHistory();
        toast('已删除');
      });
      item.appendChild(del);

      item.addEventListener('click', () => openRecord(rec));
      box.appendChild(item);
    }
  }

  function resetEditor() {
    state.editingId = null;
    state.img = null;
    state.photoBlob = null;
    const nameEl = $('#ticketPhotoName');
    if (nameEl) nameEl.textContent = '还没有选照片';
    const makeBtn = $('#ticketMake');
    if (makeBtn) makeBtn.textContent = '🎫 生成票根';
  }

  async function openRecord(rec) {
    state.editingId = rec.id;
    $('#ticketCity').value = rec.city || '';
    $('#ticketDate').value = rec.date || todayStr();
    $('#ticketSub').value = rec.subtitle || '';
    state.theme = THEMES[rec.theme] ? rec.theme : 'retro';
    renderThemeChips();
    try {
      const blob = await idbGet('photos', rec.id);
      if (blob) {
        state.photoBlob = blob;
        state.img = await loadBitmap(blob);
        $('#ticketPhotoName').textContent = '已载入这张票根的照片';
      }
    } catch (e) { /* ignore */ }
    $('#ticketMake').textContent = '💾 更新票根';
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function loadBitmap(blob) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); } catch (e) { /* fallback */ }
      try { return await createImageBitmap(blob); } catch (e) { /* fallback */ }
    }
    return await new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const im = new Image();
      im.onload = () => { URL.revokeObjectURL(url); resolve(im); };
      im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('图片读取失败')); };
      im.src = url;
    });
  }

  function pickFile(file) {
    if (!file) return;
    if (!/^image\//.test(file.type)) { toast('请选择图片文件'); return; }
    if (file.size > 25 * 1024 * 1024) { toast('图片有点大，建议 25MB 以内'); return; }
    state.photoBlob = file;
    const nameEl = $('#ticketPhotoName');
    if (nameEl) nameEl.textContent = file.name + ' · ' + (file.size / 1024 / 1024).toFixed(1) + 'MB';
    loadBitmap(file).then(bmp => {
      state.img = bmp;
      render();
    }).catch(() => toast('这张图片打不开，换一张试试'));
  }

  function saveTicket() {
    if (!window.__ticket) { toast('工作台数据还没准备好，刷新一下页面'); return; }
    const t = currentTicket();
    if (!state.img) { toast('先选一张旅行照'); return; }
    if (!t.city) { toast('填一下城市名'); $('#ticketCity').focus(); return; }
    const list = ticketList();
    const id = state.editingId || ('tk_' + Date.now().toString(36));
    const rec = {
      id,
      city: t.city,
      date: t.date,
      subtitle: t.subtitle,
      theme: t.theme,
      no: t.no,
      createdAt: (list.find(r => r.id === id) || {}).createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    const idx = list.findIndex(r => r.id === id);
    if (idx >= 0) list[idx] = rec; else list.unshift(rec);
    window.__ticket.set(list);

    if (state.photoBlob) {
      idbPut('photos', id, state.photoBlob).catch(() => toast('照片没能存进本地库，票根信息已保存'));
    }
    saveThumb(id);
    state.editingId = id;
    $('#ticketMake').textContent = '💾 更新票根';
    render();
    renderHistory();
    toast(idx >= 0 ? '票根已更新' : '已存进「我的票根」');
  }

  // 把当前票面缩成 360×480 的 JPEG 存起来，当作「我的票根」里的封面
  function saveThumb(id) {
    if (!canvas) return;
    const tw = 360, th = 480;
    const c = document.createElement('canvas');
    c.width = tw; c.height = th;
    const cx = c.getContext('2d');
    cx.fillStyle = '#efe4cf';
    cx.fillRect(0, 0, tw, th);
    cx.drawImage(canvas, 0, 0, tw, th);
    c.toBlob(blob => {
      if (blob) idbPut('thumbs', id, blob).catch(() => {});
    }, 'image/jpeg', 0.82);
  }

  function download() {
    if (!canvas) return;
    const t = currentTicket();
    const name = `票根-${(t.city || '旅行').replace(/[\\/:*?"<>|]/g, '')}-${t.date}.png`;
    canvas.toBlob(blob => {
      if (!blob) { toast('导出失败，换浏览器试试'); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('图片已开始下载');
    }, 'image/png');
  }

  /* ---------------- 初始化 ---------------- */
  function init() {
    const root = document.getElementById('ticketApp');
    canvas = document.getElementById('ticketCanvas');
    if (!root || !canvas) return;
    canvas.width = W;
    canvas.height = H;

    const fileInput = $('#ticketFile');
    const drop = $('#ticketDrop');
    if (fileInput) {
      fileInput.addEventListener('change', e => pickFile(e.target.files && e.target.files[0]));
    }
    if (drop) {
      ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => {
        e.preventDefault(); drop.classList.add('is-over');
      }));
      ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => {
        e.preventDefault(); drop.classList.remove('is-over');
      }));
      drop.addEventListener('drop', e => {
        const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        pickFile(f);
      });
    }

    const dateEl = $('#ticketDate');
    if (dateEl && !dateEl.value) dateEl.value = todayStr();

    let timer = null;
    const laterRender = () => { clearTimeout(timer); timer = setTimeout(render, 160); };
    ['#ticketCity', '#ticketDate', '#ticketSub'].forEach(sel => {
      const el = $(sel);
      if (el) el.addEventListener('input', laterRender);
    });

    const themes = $('#ticketThemes');
    if (themes) {
      themes.addEventListener('click', e => {
        const b = e.target.closest('.ticket-theme');
        if (!b) return;
        state.theme = b.dataset.theme || 'retro';
        renderThemeChips();
        render();
      });
    }

    const makeBtn = $('#ticketMake');
    if (makeBtn) makeBtn.addEventListener('click', saveTicket);
    const dlBtn = $('#ticketDownload');
    if (dlBtn) dlBtn.addEventListener('click', download);

    renderThemeChips();
    render();
    renderHistory();

    window.__ticketView = () => { renderHistory(); render(); };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
