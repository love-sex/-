/* 塔罗牌阵 · 交互与本地解读 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var STORE_KEY = 'ccgcct_tarot_history_v1';
  var SPREADS = [
    { id: 'single', name: '单张指引', n: 1, desc: '一日一问，给当下最需要听见的一句话',
      pos: [{ n: '此刻的指引', x: 50, y: 50 }] },
    { id: 'three', name: '过去·现在·未来', n: 3, desc: '经典三牌阵，理清一件事的来路与去向',
      pos: [{ n: '过去', x: 22, y: 50 }, { n: '现在', x: 50, y: 50 }, { n: '未来', x: 78, y: 50 }] },
    { id: 'moon', name: '月相四牌', n: 4, desc: '新月播种、上弦行动、满月显现、下弦放下',
      pos: [{ n: '新月 · 播种', x: 50, y: 22 }, { n: '上弦 · 行动', x: 77, y: 52 },
            { n: '满月 · 显现', x: 50, y: 82 }, { n: '下弦 · 放下', x: 23, y: 52 }] },
    { id: 'diamond', name: '核心五牌', n: 5, desc: '从核心、根源、阻力到潜力与建议',
      pos: [{ n: '核心', x: 50, y: 22 }, { n: '根源', x: 20, y: 50 }, { n: '阻力', x: 80, y: 50 },
            { n: '潜力', x: 34, y: 82 }, { n: '建议', x: 66, y: 82 }] },
    { id: 'horseshoe', name: '马蹄七牌', n: 7, desc: '时间线、内外影响与最终走向',
      pos: [{ n: '过去', x: 14, y: 72 }, { n: '现在', x: 24, y: 40 }, { n: '未来', x: 42, y: 20 },
            { n: '外部影响', x: 58, y: 20 }, { n: '自我态度', x: 76, y: 40 },
            { n: '阻碍或助力', x: 86, y: 72 }, { n: '结果', x: 50, y: 62 }] },
    { id: 'celtic', name: '凯尔特十字', n: 10, desc: '最完整的十牌阵，适合梳理复杂局面',
      pos: [{ n: '现状', x: 30, y: 36 }, { n: '交叉阻力', x: 30, y: 36, rot: 90 },
            { n: '潜意识根源', x: 30, y: 12 }, { n: '过去', x: 11, y: 36 },
            { n: '显意识目标', x: 49, y: 36 }, { n: '未来趋势', x: 30, y: 64 },
            { n: '自我定位', x: 76, y: 14 }, { n: '环境影响', x: 76, y: 38 },
            { n: '希望与恐惧', x: 76, y: 62 }, { n: '最终结果', x: 76, y: 86 }] }
  ];
  var ELEMENTS = {
    '火': '行动、热情与意志', '水': '情感、直觉与关系',
    '土': '现实、资源与身体', '风': '思考、沟通与选择'
  };
  var spread = SPREADS[1];
  var deck = [];       // 洗牌后的 78 个位置：{card, rev}
  var picks = [];      // 用户选中的 1-78 编号
  var seed = '';
  var current = null;  // 当前牌阵状态（用于详情/报告/历史）
  var chosen = 0;

  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(t._timer); t._timer = setTimeout(function () { t.classList.remove('show'); }, 2200);
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function newSeed() {
    var arr = new Uint32Array(8);
    (window.crypto && crypto.getRandomValues) ? crypto.getRandomValues(arr)
      : (function () { for (var i = 0; i < 8; i++) arr[i] = Math.floor(Math.random() * 4294967296); })();
    return Array.prototype.map.call(arr, function (x) { return x.toString(16).padStart(8, '0'); }).join('');
  }
  function shuffleFromSeed(hex) {
    var rng = mulberry32(parseInt(hex.slice(0, 8), 16) ^ parseInt(hex.slice(8, 16), 16));
    var order = [], i, j, tmp;
    for (i = 0; i < 78; i++) order.push(i);
    for (i = 77; i > 0; i--) {
      j = Math.floor(rng() * (i + 1));
      tmp = order[i]; order[i] = order[j]; order[j] = tmp;
    }
    // 每张牌独立决定正逆位，50% 概率
    return order.map(function (idx) { return { card: idx, rev: rng() < 0.5 }; });
  }
  function hexToBytes(hex) {
    var out = new Uint8Array(hex.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
    return out;
  }
  function bytesToHex(bytes) {
    return Array.prototype.map.call(bytes, function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }
  function commitment(hex, ids) {
    if (!window.crypto || !crypto.subtle) return '';
    return crypto.subtle.digest('SHA-256', hexToBytes(hex + '|' + ids.join(',')))
      .then(function (buf) { return bytesToHex(new Uint8Array(buf)).slice(0, 16); })
      .catch(function () { return ''; });
  }

  /* ── 初始化 ── */
  function renderSpreadChips() {
    $('spreadList').innerHTML = SPREADS.map(function (s) {
      return '<button class="spread-chip' + (s.id === spread.id ? ' active' : '') + '" data-s="' + s.id + '">' +
        s.name + ' <span style="opacity:.6">' + s.n + '</span></button>';
    }).join('');
    $('spreadDesc').textContent = spread.desc + ' · 需抽 ' + spread.n + ' 张牌';
    Array.prototype.forEach.call(document.querySelectorAll('.spread-chip'), function (b) {
      b.onclick = function () {
        spread = SPREADS.filter(function (s) { return s.id === b.dataset.s; })[0];
        renderSpreadChips();
      };
    });
  }
  function loadHistory() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY) || '[]'); } catch (e) { return []; }
  }
  function saveHistory(item) {
    var list = loadHistory().filter(function (x) { return x.seed !== item.seed || x.s !== item.s; });
    list.unshift(item);
    try { localStorage.setItem(STORE_KEY, JSON.stringify(list.slice(0, 20))); } catch (e) {}
    renderHistory();
  }
  function renderHistory() {
    var list = loadHistory();
    $('historyList').innerHTML = list.length ? list.map(function (h, i) {
      var sp = SPREADS.filter(function (s) { return s.id === h.s; })[0] || SPREADS[0];
      var when = new Date(h.ts).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
      return '<div class="hist-item" data-i="' + i + '"><div class="q">' +
        (h.q ? escapeHtml(h.q) : '<span style="color:var(--muted)">（未写问题）· ' + sp.name + '</span>') +
        '</div><div class="t">' + sp.name + ' · ' + when + '</div></div>';
    }).join('') : '<div class="empty">还没有记录，抽一次牌就会出现在这里</div>';
    Array.prototype.forEach.call(document.querySelectorAll('.hist-item'), function (el) {
      el.onclick = function () {
        var h = loadHistory()[Number(el.dataset.i)];
        if (h) renderReading({ s: h.s, seed: h.seed, p: h.p, q: h.q, ts: h.ts }, true);
        $('spreadPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
    });
  }
  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ── 抽牌 ── */
  function startAuto(question, sp, customSeed, customPicks) {
    spread = sp || spread;
    seed = customSeed || newSeed();
    deck = shuffleFromSeed(seed);
    picks = customPicks || [];
    if (!picks.length) {
      // 无放回随机抽 N 个位置（1-78）
      var all = [], i, j, tmp;
      for (i = 1; i <= 78; i++) all.push(i);
      for (i = 77; i > 0; i--) {
        j = Math.floor(Math.random() * (i + 1));
        tmp = all[i]; all[i] = all[j]; all[j] = tmp;
      }
      picks = all.slice(0, spread.n).sort(function (a, b) { return a - b; });
    }
    $('setup').hidden = true; $('picker').hidden = true;
    renderReading({ s: spread.id, seed: seed, p: picks, q: question || '' }, false);
  }
  function startManual() {
    spread = spread;
    seed = newSeed();
    deck = shuffleFromSeed(seed);
    picks = []; chosen = 0;
    $('setup').hidden = true; $('picker').hidden = false; $('spreadPanel').hidden = true;
    $('pickerHead').innerHTML = '已洗好牌，牌序与正逆位已固定。请从 1–78 中依次点选 <b>' + spread.n + '</b> 个数字 · <span id="pickProgress">0/' + spread.n + '</span>';
    $('deckGrid').innerHTML = deck.map(function (_, i) {
      return '<button class="pick-slot" data-p="' + (i + 1) + '"><span>' + (i + 1) + '</span></button>';
    }).join('');
    Array.prototype.forEach.call(document.querySelectorAll('.pick-slot'), function (b) {
      b.onclick = function () {
        var p = Number(b.dataset.p);
        if (b.classList.contains('picked')) {
          b.classList.remove('picked');
          picks = picks.filter(function (x) { return x !== p; });
        } else {
          if (picks.length >= spread.n) { toast('已经选满 ' + spread.n + ' 张，可点已选牌取消'); return; }
          picks.push(p); b.classList.add('picked');
        }
        $('pickProgress').textContent = picks.length + '/' + spread.n;
        $('confirmPick').textContent = picks.length === spread.n ? '翻开这 ' + spread.n + ' 张牌' : '随机补齐并翻开';
      };
    });
  }
  function finishManual() {
    var rest = [], i;
    for (i = 1; i <= 78; i++) if (picks.indexOf(i) < 0) rest.push(i);
    while (picks.length < spread.n) {
      var k = Math.floor(Math.random() * rest.length);
      picks.push(rest.splice(k, 1)[0]);
    }
    picks.sort(function (a, b) { return a - b; });
    startAuto($('question').value.trim(), spread, seed, picks);
  }

  /* ── 渲染牌阵 ── */
  function cardAt(pick) {
    var slot = deck[pick - 1];
    return { card: TAROT_CARDS[slot.card], rev: slot.rev, pick: pick };
  }
  function renderReading(data, fromHistory) {
    var sp = SPREADS.filter(function (s) { return s.id === data.s; })[0] || SPREADS[0];
    spread = sp; seed = data.seed; picks = data.p.slice(0, sp.n);
    deck = shuffleFromSeed(seed);
    current = { s: sp.id, seed: seed, p: picks.slice(), q: data.q || '', ts: data.ts || Date.now() };
    $('setup').hidden = true; $('picker').hidden = true; $('spreadPanel').hidden = false;
    $('detail').classList.remove('show'); $('detail').innerHTML = '';
    $('spreadTitle').textContent = sp.name + ' · ' + sp.n + ' 张牌';
    var stage = $('spreadStage');
    stage.dataset.spread = sp.id;
    stage.style.minHeight = sp.id === 'celtic' ? '580px' : (sp.id === 'horseshoe' ? '390px' : '300px');
    stage.innerHTML = '';
    picks.forEach(function (pick, i) {
      var pos = sp.pos[i], d = cardAt(pick), c = d.card;
      var col = c.id.startsWith('major-') ? Number(c.id.slice(6)) :
        ({ wands: 22, cups: 36, swords: 50, pents: 64 }[c.id.split('-')[0]] + Number(c.id.split('-')[1]) - 1);
      // 牌图精灵图 8 列 × 10 行，第 79 格（index 78）为牌背
      var el = document.createElement('div');
      el.className = 'tcard' + (d.rev ? ' reversed' : '');
      el.style.setProperty('--x', pos.x + '%');
      el.style.setProperty('--y', pos.y + '%');
      if (pos.rot) el.style.setProperty('--rot', pos.rot + 'deg');
      el.dataset.i = i;
      el.innerHTML = '<div class="card-inner">' +
        '<div class="card-face back"></div>' +
        '<div class="card-face front"><div class="art" style="--col:' + (col % 8) + ';--row:' + Math.floor(col / 8) + '"></div></div>' +
        '</div><div class="pos-tag">' + escapeHtml(pos.n) + '</div>';
      stage.appendChild(el);
      setTimeout(function () { el.classList.add('flipped'); }, 120 + i * 170);
      el.onclick = function () { showDetail(i); };
    });
    setTimeout(function () { showDetail(0); }, 160 + picks.length * 170);
    showReading();
    if (!fromHistory) saveHistory(current);
    commitment(seed, picks).then(function (c) {
      if (c) $('spreadMeta').textContent = '种子 ' + seed.slice(0, 8) + ' · 校验 ' + c + (current.q ? ' · ' + escapeHtml(current.q) : '');
    });
    updateShareLink();
  }
  function updateShareLink() {
    var p = new URLSearchParams();
    p.set('s', current.s); p.set('seed', current.seed); p.set('p', current.p.join(','));
    location.hash = p.toString();
  }
  function showDetail(i) {
    if (!current) return;
    var sp = SPREADS.filter(function (s) { return s.id === current.s; })[0];
    var pos = sp.pos[i], d = cardAt(current.p[i]), c = d.card;
    Array.prototype.forEach.call(document.querySelectorAll('.tcard'), function (el) {
      el.classList.toggle('selected', Number(el.dataset.i) === i);
    });
    $('detail').classList.add('show');
    $('detail').innerHTML =
      '<h3>' + escapeHtml(pos.n) + '：' + escapeHtml(c.n) + (d.rev ? '（逆位）' : '（正位）') + '</h3>' +
      '<div class="sub">' + escapeHtml(c.en) + ' · ' + escapeHtml(c.g) + ' · 元素：' + escapeHtml(c.suit) + ' · 牌位 ' + current.p[i] + '/78</div>' +
      '<div class="kw">' + (d.rev ? '逆位关键词：' + escapeHtml(c.r) : '正位关键词：' + escapeHtml(c.u)) + '</div>' +
      '<p>' + (d.rev ? escapeHtml(c.rt) : escapeHtml(c.ut)) + '</p>' +
      '<div class="pos-note"><b>放在「' + escapeHtml(pos.n) + '」这个位置：</b>' + escapeHtml(posNote(pos.n, c, d.rev)) + '</div>';
  }
  function posNote(posName, c, rev) {
    var k = rev ? c.r : c.u;
    if (/过去|根源/.test(posName))
      return '它指向已经发生、仍在暗中影响当下的一股力量。' + (rev ? '这张逆位牌提示那段经历里还有没被好好消化的部分。' : '不必回头改写，只需认出它如何塑造了现在的你。');
    if (/现在|现状|核心|此刻/.test(posName))
      return '这是此刻最值得直面的主题：' + k + '。先诚实看见它，其它的讨论才有落点。';
    if (/未来|结果|趋势/.test(posName))
      return '按当前能量推演，走向偏向「' + k + '」。牌不是判决书，改变当下选择就会改写后续。';
    if (/建议|行动|上弦/.test(posName))
      return '可执行的提醒落在「' + k + '」上：挑一件今天就能做的小事，先动起来。';
    if (/阻力|交叉|阻碍/.test(posName))
      return '这里往往是拉扯最明显的地方。' + (rev ? '逆位意味着这股阻力开始松动，可以试着换一种相处方式。' : '与其硬碰，不如先承认它的存在，再找绕行的缝隙。');
    if (/潜意识|新月|希望|恐惧/.test(posName))
      return '这一位更接近内心隐秘的动机与情绪：' + k + '。允许自己不急着解释，先记下来。';
    if (/外部|环境|影响|自我/.test(posName))
      return '它描述你与周遭的互动：' + k + '。分清哪些是自己的课题，哪些属于别人。';
    return '在这个位置上，' + k + ' 为整组牌补上了一层视角。';
  }
  function showReading() {
    var sp = SPREADS.filter(function (s) { return s.id === current.s; })[0];
    var drawn = current.p.map(cardAt);
    var majors = drawn.filter(function (d) { return d.card.g === '大阿卡纳'; }).length;
    var upright = drawn.filter(function (d) { return !d.rev; }).length;
    var counts = {};
    drawn.forEach(function (d) { counts[d.card.suit] = (counts[d.card.suit] || 0) + 1; });
    var top = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; })[0];
    var stats = ['大阿卡纳 ' + majors + '/' + drawn.length, '正位 ' + upright + ' · 逆位 ' + (drawn.length - upright),
      '主导元素：' + top + '（' + ELEMENTS[top] + '）'];
    var first = drawn[0], last = drawn[drawn.length - 1];
    var html = '<h2>牌阵综合解读</h2><div class="stat-row">' +
      stats.map(function (s) { return '<span class="stat-pill">' + escapeHtml(s) + '</span>'; }).join('') + '</div>';
    html += '<p>这组牌以 <b>' + escapeHtml(top) + ' 元素</b>为主，议题更偏向「' + ELEMENTS[top] + '」。';
    if (majors >= Math.ceil(drawn.length / 2))
      html += '大阿卡纳占比较高，说明这不只是日常小事，而可能牵动一个阶段的转向与心态更新。';
    else
      html += '小阿卡纳居多，更贴近具体的人、事与日常节奏，适合从可操作的细节入手。';
    if (upright === drawn.length) html += '全为正位，能量相对顺畅，适合顺势推进。';
    else if (upright === 0) html += '全部逆位，不必视作坏兆头，更像是提醒你先向内整理、暂缓外求。';
    else html += '正逆交错，说明内部意愿与外部条件尚未完全同步，留出调整空间会更从容。';
    html += '</p>';
    if (drawn.length > 1) {
      html += '<p>从「' + escapeHtml(sp.pos[0].n) + '」的 <b>' + escapeHtml(first.card.n) + (first.rev ? '逆位' : '正位') +
        '</b> 到「' + escapeHtml(sp.pos[sp.pos.length - 1].n) + '」的 <b>' + escapeHtml(last.card.n) + (last.rev ? '逆位' : '正位') +
        '</b>，可以读成一段从「' + escapeHtml((first.rev ? first.card.r : first.card.u).split('·')[0].trim()) +
        '」走向「' + escapeHtml((last.rev ? last.card.r : last.card.u).split('·')[0].trim()) + '」的线索。';
      html += current.q ? ' 围绕你问的「' + escapeHtml(current.q) + '」，建议把注意力放在最让你有感应的那一张牌上，点开它看具体提示。'
        : ' 点开任意一张牌，可查看它在该牌位上的具体含义。';
      html += '</p>';
    }
    html += '<p style="font-size:12px;color:var(--muted)">塔罗更适合作为自我对话与整理思绪的镜子，而非对未来的确定预测。重要决定请结合现实信息。</p>';
    $('reading').innerHTML = html;
  }
  function buildPrompt() {
    var sp = SPREADS.filter(function (s) { return s.id === current.s; })[0];
    var lines = ['我想请你用塔罗牌阵帮我做一次解读（娱乐与自我反思用途，不做绝对预测）。',
      '牌阵：' + sp.name + (current.q ? '；我的问题：' + current.q : '（未设定具体问题）'), ''];
    current.p.forEach(function (pick, i) {
      var d = cardAt(pick), c = d.card;
      lines.push((i + 1) + '. ' + sp.pos[i].n + '：' + c.n + '（' + c.en + '，' + (d.rev ? '逆位' : '正位') + '）— ' +
        (d.rev ? c.r : c.u) + '。' + (d.rev ? c.rt : c.ut));
    });
    lines.push('', '请结合牌位、正逆位、牌间关系与元素配比，给出温和、具体、可执行的综合解读，并留出我自己的判断空间。');
    return lines.join('\n');
  }
  function copyText(text, okMsg) {
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast(okMsg); } catch (e) { toast('复制失败，请手动选择文本'); }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(okMsg); }, fallback);
    } else fallback();
  }

  /* ── 海报导出 ── */
  function exportPoster() {
    if (typeof html2canvas === 'undefined') { toast('导出组件加载失败，请刷新重试'); return; }
    var btn = $('posterBtn'), t = btn.textContent;
    btn.disabled = true; btn.textContent = '生成中…';
    var wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;left:-9999px;top:0;width:700px;background:#faf6ee;padding:28px 32px;font-family:"PingFang SC","Microsoft YaHei",sans-serif;color:#3d3222;';
    var sp = SPREADS.filter(function (s) { return s.id === current.s; })[0];
    var head = '<div style="text-align:center;font-size:22px;font-weight:700;color:#b8922a;letter-spacing:.28em;">塔罗牌阵 · 星语塔罗</div>' +
      '<div style="text-align:center;font-size:13px;color:#8a7d63;margin:6px 0 18px;">' + sp.name + ' · ' + new Date().toLocaleDateString('zh-CN') + '</div>';
    if (current.q) head += '<div style="text-align:center;font-size:14px;color:#6b5b40;margin-bottom:16px;">「' + escapeHtml(current.q) + '」</div>';
    var row = '<div style="display:flex;flex-wrap:wrap;gap:12px;justify-content:center;margin-bottom:18px;">';
    current.p.forEach(function (pick, i) {
      var d = cardAt(pick), c = d.card;
      var col = c.id.startsWith('major-') ? Number(c.id.slice(6)) :
        ({ wands: 22, cups: 36, swords: 50, pents: 64 }[c.id.split('-')[0]] + Number(c.id.split('-')[1]) - 1);
      row += '<div style="width:100px;text-align:center;">' +
        '<div style="width:100px;height:171px;border-radius:6px;overflow:hidden;background:#f4ead6;border:1px solid #d4a948;">' +
        '<div style="width:100%;height:100%;background-image:url(deck.jpg?v=1);background-size:800% 1000%;background-position:' +
        (col % 8) * 100 / 7 + '% ' + Math.floor(col / 8) * 100 / 9 + '%;' + (d.rev ? 'transform:rotate(180deg);' : '') + '"></div></div>' +
        '<div style="font-size:10px;color:#8a7d63;margin-top:4px;">' + escapeHtml(sp.pos[i].n) + '</div>' +
        '<div style="font-size:12px;color:#3d3222;font-weight:600;">' + escapeHtml(c.n) + (d.rev ? '·逆' : '·正') + '</div></div>';
    });
    row += '</div>';
    var reading = $('reading').cloneNode(true);
    reading.style.borderTop = '1px solid #e8ddc8';
    var foot = '<div style="margin-top:18px;text-align:center;font-size:11px;color:#a89878;">牌图：公有领域 Rider-Waite-Smith（1909）· 仅供娱乐与自我反思</div>';
    wrap.innerHTML = head + row + reading.outerHTML + foot;
    document.body.appendChild(wrap);
    html2canvas(wrap, { scale: 2, backgroundColor: '#faf6ee', useCORS: true }).then(function (canvas) {
      document.body.removeChild(wrap);
      btn.disabled = false; btn.textContent = t;
      canvas.toBlob(function (blob) {
        if (!blob) { toast('图片生成失败'); return; }
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url; a.download = '塔罗牌阵-' + new Date().toISOString().slice(0, 10) + '.png';
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 8000);
        toast('海报已保存');
      }, 'image/png');
    }).catch(function () {
      if (wrap.parentNode) document.body.removeChild(wrap);
      btn.disabled = false; btn.textContent = t;
      toast('导出失败，请重试');
    });
  }

  /* ── 事件绑定 ── */
  $('autoBtn').onclick = function () { startAuto($('question').value.trim(), spread); };
  $('dailyBtn').onclick = function () {
    var sp = SPREADS[0];
    startAuto('今日指引', sp);
  };
  $('manualBtn').onclick = startManual;
  $('cancelPick').onclick = function () { $('picker').hidden = true; $('setup').hidden = false; };
  $('confirmPick').onclick = finishManual;
  $('revealAll').onclick = function () {
    Array.prototype.forEach.call(document.querySelectorAll('.tcard'), function (el) { el.classList.add('flipped'); });
  };
  $('againBtn').onclick = function () { $('spreadPanel').hidden = true; $('setup').hidden = false; };
  $('replayLink').onclick = function () {
    copyText(location.href, '牌阵链接已复制（不含问题内容）');
  };
  $('copyPrompt').onclick = function () { copyText(buildPrompt(), 'AI 解读提示词已复制'); };
  $('posterBtn').onclick = exportPoster;
  $('clearHistory').onclick = function () {
    if (confirm('确定清空全部本地占卜记录？')) { localStorage.removeItem(STORE_KEY); renderHistory(); }
  };

  renderSpreadChips();
  renderHistory();
  // 从分享链接还原牌阵
  if (location.hash && /[?&]?s=/.test(location.hash)) {
    var p = new URLSearchParams(location.hash.replace(/^#/, ''));
    var sp = SPREADS.filter(function (s) { return s.id === p.get('s'); })[0];
    var ids = (p.get('p') || '').split(',').map(Number);
    if (sp && /^[0-9a-f]{16,}$/i.test(p.get('seed') || '') && ids.length === sp.n &&
        ids.every(function (x) { return x >= 1 && x <= 78; })) {
      renderReading({ s: sp.id, seed: p.get('seed'), p: ids, q: '' }, true);
    }
  }
})();
