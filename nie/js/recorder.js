// 一键录制 3D 画面 + 立体声 ASMR 音轨（兼容 iOS/iPadOS Safari MP4 与 Chrome WebM）
// 两种模式：
//  · 自由录制：直接录主画布，最长 60s
//  · 6 秒竖屏快剪：把主画面等比铺满 9:16 竖屏 720×1280 并叠品牌水印，满 6 秒自动停止

export const CLIP_DURATION_MS = 6000;

function roundRect(g, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

export function createRecorder({ canvas, getAudioStream, onStateChange }) {
  let recorder = null;
  let chunks = [];
  let timer = null;
  let active = false;
  let mode = 'free';
  let startMs = 0;
  let limitMs = 60_000;
  let clipRaf = 0;
  let clipCanvas = null;
  let clipCtx = null;
  let clipStream = null;

  function pickMime() {
    if (typeof MediaRecorder === 'undefined') return '';
    const candidates = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4;codecs=avc1,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    for (const m of candidates) {
      try {
        if (MediaRecorder.isTypeSupported(m)) return m;
      } catch {}
    }
    return '';
  }

  function formatElapsed(ms) {
    const sec = Math.floor(ms / 1000);
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  async function saveBlob(blob, mime, prefix) {
    const ext = mime.includes('mp4') ? 'mp4' : 'webm';
    const filename = `${prefix}-${Date.now()}.${ext}`;
    const file = new File([blob], filename, { type: blob.type || mime || 'video/mp4' });

    // iOS / iPadOS 优先呼出系统分享面板（可直接存到相册）
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: '咔嚓脆皮捏捏 ASMR' });
        return { shared: true, filename };
      } catch (e) {
        if (e && e.name === 'AbortError') return { shared: false, cancelled: true, filename };
      }
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return { shared: false, filename };
  }

  // ── 6 秒竖屏快剪：把主画布画到 720×1280 合成画布上，加渐变底 + 品牌水印 ──
  function drawClipFrame() {
    if (!clipCtx) return;
    const W = clipCanvas.width, H = clipCanvas.height, g = clipCtx;
    const bg = g.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#fff6fb');
    bg.addColorStop(0.55, '#fbe3f1');
    bg.addColorStop(1, '#e3dcff');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    const sw = canvas.width, sh = canvas.height;
    if (sw && sh) {
      const sc = Math.max(W / sw, H / sh), dw = sw * sc, dh = sh * sc;
      g.drawImage(canvas, (W - dw) / 2, (H - dh) / 2, dw, dh);
    }
    // 底部柔光渐隐
    const fade = g.createLinearGradient(0, H - 260, 0, H);
    fade.addColorStop(0, 'rgba(255,244,250,0)');
    fade.addColorStop(1, 'rgba(255,244,250,.9)');
    g.fillStyle = fade;
    g.fillRect(0, H - 260, W, 260);
    // 品牌水印
    g.save();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    roundRect(g, W / 2 - 150, H - 132, 300, 62, 31);
    g.fillStyle = 'rgba(224,82,122,.94)';
    g.fill();
    g.fillStyle = '#fff';
    g.font = '800 30px "PingFang SC","Microsoft YaHei",sans-serif';
    g.fillText('咔嚓脆皮捏捏', W / 2, H - 100);
    g.fillStyle = 'rgba(91,70,96,.78)';
    g.font = '600 21px "PingFang SC","Microsoft YaHei",sans-serif';
    g.fillText('戴耳机开声音 · 6 秒 ASMR', W / 2, H - 48);
    // 顶部角标
    roundRect(g, 26, 26, 156, 46, 23);
    g.fillStyle = 'rgba(54,38,60,.55)';
    g.fill();
    g.fillStyle = '#fff';
    g.font = '700 21px "PingFang SC","Microsoft YaHei",sans-serif';
    g.fillText('● 6 秒快剪', 104, 50);
    g.restore();
  }

  function clipLoop() {
    if (!active || mode !== 'clip') { clipRaf = 0; return; }
    drawClipFrame();
    clipRaf = requestAnimationFrame(clipLoop);
  }

  function stopClipLoop() {
    if (clipRaf) { cancelAnimationFrame(clipRaf); clipRaf = 0; }
  }

  function startMode(recMode) {
    if (active) return false;
    if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) {
      onStateChange?.({ active: false, error: '当前浏览器不支持直接录屏，可点击标题进入纯净画面后用系统录屏' });
      return false;
    }
    const mime = pickMime();
    let videoStream;
    if (recMode === 'clip') {
      const W = 720, H = 1280;
      if (!clipCanvas) {
        clipCanvas = document.createElement('canvas');
        clipCanvas.width = W; clipCanvas.height = H;
        clipCtx = clipCanvas.getContext('2d');
      }
      drawClipFrame();
      clipRaf = requestAnimationFrame(clipLoop);
      videoStream = clipCanvas.captureStream(30);
      clipStream = videoStream;
    } else {
      videoStream = canvas.captureStream(60);
    }
    const tracks = [...videoStream.getVideoTracks()];
    const audioStream = getAudioStream?.();
    if (audioStream) {
      for (const t of audioStream.getAudioTracks()) tracks.push(t);
    }

    const combined = new MediaStream(tracks);
    chunks = [];
    try {
      recorder = mime
        ? new MediaRecorder(combined, { mimeType: mime, videoBitsPerSecond: recMode === 'clip' ? 5_000_000 : 6_000_000 })
        : new MediaRecorder(combined);
    } catch (e) {
      stopClipLoop();
      onStateChange?.({ active: false, error: '录制初始化失败：' + (e.message || e) });
      return false;
    }

    mode = recMode;
    limitMs = recMode === 'clip' ? CLIP_DURATION_MS : 60_000;
    recorder.ondataavailable = ev => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onstop = async () => {
      clearInterval(timer);
      timer = null;
      if (mode === 'clip') stopClipLoop();
      active = false;
      const recModeAtStop = mode;
      onStateChange?.({ active: false, mode: recModeAtStop, elapsed: '00:00', saving: true });
      const finalMime = recorder.mimeType || mime || 'video/webm';
      const blob = new Blob(chunks, { type: finalMime });
      chunks = [];
      for (const t of videoStream.getTracks()) t.stop();
      clipStream = null;
      if (blob.size > 0) {
        const res = await saveBlob(blob, finalMime, recModeAtStop === 'clip' ? 'crispy-squishy-6s' : 'crispy-squishy-asmr');
        onStateChange?.({ active: false, mode: recModeAtStop, elapsed: '00:00', saving: false, saved: res });
      } else {
        onStateChange?.({ active: false, mode: recModeAtStop, elapsed: '00:00', saving: false });
      }
    };

    recorder.start(250);
    active = true;
    startMs = Date.now();
    onStateChange?.({ active: true, mode: recMode, elapsed: '00:00', remain: recMode === 'clip' ? Math.ceil(limitMs / 1000) : null });
    timer = setInterval(() => {
      const elapsedMs = Date.now() - startMs;
      const remain = recMode === 'clip' ? Math.max(0, Math.ceil((limitMs - elapsedMs) / 1000)) : null;
      onStateChange?.({ active: true, mode: recMode, elapsed: formatElapsed(elapsedMs), remain });
      if (elapsedMs >= limitMs) stop();
    }, 100);
    return true;
  }

  function start() { return startMode('free'); }
  function startClip() { return startMode('clip'); }

  function stop() {
    if (!active || !recorder) return;
    try {
      if (recorder.state !== 'inactive') recorder.stop();
    } catch {}
  }

  function toggle() {
    if (active) stop();
    else start();
  }

  return {
    start,
    startClip,
    stop,
    toggle,
    get active() { return active; },
    get mode() { return mode; },
  };
}
