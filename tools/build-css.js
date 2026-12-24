#!/usr/bin/env node
/**
 * 把 index.html 里原本串行引入的 8 个样式表按原顺序拼成一个 styles.css。
 *
 * 为什么这样做：
 *   原来 <head> 里有 8 个 <link rel="stylesheet">，每一个都是阻塞渲染的资源，
 *   移动端要多等好几轮 RTT 才能出首屏。合并成 1 个文件后，层叠顺序完全不变
 *   （顺序 = 下面 FILES 的顺序），只是少发 7 个请求。
 *
 * 用法：
 *   node tools/build-css.js          # 生成 styles.css
 *   npm run css                      # 同上
 *
 * 注意：改完任意一个源样式表后要重新跑一次，否则 styles.css 不会更新。
 *      不想用合并文件时，把 index.html 里那一行 <link href="styles.css"> 换回 8 行原始引入即可。
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');

// 顺序必须与旧 index.html 中的引入顺序一致，层叠效果才不变
const FILES = [
  'style.css',
  'style-game.css',
  'style-portfolio.css',
  'workbench.css',
  'portfolio.css',
  'login.css',
  'matting.css',
  'personality.css',
  'ticket.css',
];

const parts = [];
for (const name of FILES) {
  const file = path.join(ROOT, name);
  if (!fs.existsSync(file)) {
    console.error(`[build-css] 缺少文件：${name}`);
    process.exit(1);
  }
  const css = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trimEnd();
  parts.push(`/* ===== ${name} ===== */\n${css}\n`);
}

const banner = `/* styles.css — 由 tools/build-css.js 从 ${FILES.length} 个源文件按原顺序生成，请勿手改。 */\n`;
const out = banner + parts.join('\n');
const outFile = path.join(ROOT, 'styles.css');
fs.writeFileSync(outFile, out, 'utf8');

const raw = Buffer.byteLength(out);
const gz = zlib.gzipSync(out).length;
console.log(
  `[build-css] styles.css 已生成：${FILES.length} 个源文件，${(raw / 1024).toFixed(1)} KB（gzip ${(gz / 1024).toFixed(1)} KB）`
);
