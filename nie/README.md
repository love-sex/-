# 脆皮捏捏 Pro · 3D ASMR 解压网页版

基于开源项目 [`yangtianxu920-arch/online-squishy-model`](https://github.com/yangtianxu920-arch/online-squishy-model)（MIT 协议）深度升级，专为 **手机触屏** 与 **iPad Air 7（11 寸）** 优化的 3D 脆皮捏捏乐解压网页应用。

## 核心升级亮点

- **四态真碎壳物理**：完整蜡壳先提供击穿阻尼感（Snap-through），破壳瞬间释放击穿脉冲并触发镜头微震与视觉压力环；碎片受力后会真正剥离弹飞、落盘弹跳堆积，**点击或划过托盘上的掉落碎片还能二次碾碎成细蜡渣**。
- **剥壳手势 & 多指交互**：新增 **剥壳** 工具，沿蜡壳滑动即可整片掀下脆皮；支持自然多指按压（三指同时按下自动触发整面掌压）。
- **冰箱冷藏温度系统**：一键切换 **冰脆冷藏（-4°C）/ 室温（22°C）/ 手温捂热（36°C）**，真实改变蜡壳霜光质感、硬度脆度、碎片崩飞力度与音色明暗，揉捏过程中还会随手温缓慢回温。
- **3 种托盘材质与声学碰撞**：支持切换 **陶瓷盘 / 胡桃木 / 硅胶垫**，同步改变材质纹理、碎片弹性与落盘碰撞音色。
- **DIY 淋蜡工坊**：实时 3D 预览自选造型、内芯（纯色/大理石混色/爆浆流心）、颜色、**1~3 层蜡厚**、透光冰感与表面撒料（彩虹糖珠/坚果碎/金箔），支持「蘸热蜡锅」定型与「速冻开捏」。
- **新增 3 款爆款脆皮**：**流心烤红薯**、**酥皮菠萝包**、**爆浆白桃**（加上原有 29 款共 32+ 款玩法）。
- **贴耳立体声 ASMR & 一键录屏**：WebAudio 双耳立体声声像（`StereoPannerNode`）+ 近场空气感 EQ + 0.18s 桌面微混响；内置一键录制 60fps 3D 画面 + 立体声 ASMR 音轨（兼容 iOS/iPadOS Safari MP4 分享保存与 Chrome WebM 下载）。
- **iPad Air 7（11 寸）与手机专项适配**：平板端保留满血高精网格与真实透射磨砂蜡壳，适配横竖屏安全区与双侧/底部触控栏。

## 本地运行

项目为纯前端零构建静态页面，在项目根目录启动任意静态服务器即可访问：

```bash
npx serve -l 8088
# 或
python -m http.server 8088
```

然后在浏览器打开 `http://localhost:8088`。

## 部署到 GitHub Pages（手机 & iPad 随时免电脑打开）

1. 将本仓库上传到 GitHub。
2. 进入仓库 **Settings → Pages**。
3. **Build and deployment → Branch** 选择 `main` 与 `/ (root)`，点击 **Save**。
4. 等待约 1 分钟即可获得 `https://<你的用户名>.github.io/<仓库名>/` 永久 HTTPS 链接；在 iPhone / iPad Safari 中点击 **分享 → 添加到主屏幕** 即可像原生 App 一样全屏畅玩。

## 致谢与许可

- 原项目与核心软体/流体/音频基础来自 [`yangtianxu920-arch/online-squishy-model`](https://github.com/yangtianxu920-arch/online-squishy-model)。
- 遵循 [MIT 许可证](LICENSE) 开源。
