# dsh-composer-pet

一只**站在输入卡片上沿**的像素宠物（内置三只：螃蟹 `crab` / Deepy 鲸鱼 `deepy` / 鲸鱼娘 `whalegirl`）。
不带主题、不带皮肤、不改任何宿主样式，可独立挂载到 DeepSeek Harness (DSH) Desktop。

```
   🦀        ← 站在这里（卡片上沿，靠右端内缩 8px）
 ┌──────────────────────────────┐
 │  给 DeepSeek Harness 发消息…  │
 └──────────────────────────────┘
```

## 为什么是它

| | |
|---|---|
| 包体 | 纯前端静态内嵌，全部美术以 base64 打进 `lib/client.js`，无外部请求 |
| 额外进程 | **无** |
| 额外下载 | **无**（不像 `dsh-pet` 会自己下 137 MB 的 Electron） |
| 联网 | **完全不联网**（不发任何请求，也不调模型） |
| 版本豁免 | **不需要**（不声明 `engines.dsh` / peer，兼容性门直接放行） |
| 改动宿主 | **零**（不注入样式表、不改宿主 CSS，只用固定定位浮在上面） |

## 它做什么

状态全部由**宿主已有的 DOM 属性**驱动，不依赖任何内部 API：

| 宿主信号 | 宠物状态 |
|---|---|
| `[data-streaming]` | `typing` — 敲笔记本 |
| `[data-chat-running]` | `thinking` — 眯眼思考 |
| 两者都无 + 刚跑完 | `happy` — 眯眼笑（1.5 秒） |
| 空闲 4–9 秒随机 | `idle-look` 张望 / `idle-wave` 举钳 |
| 空闲超过 2 分钟 | `sleeping` — 睡着 |
| **点击它** | `poke-left` / `poke-right` 交替（它会缩一下） |

美术共 19 个状态可用：`idle` `idle-look` `idle-wave` `idle-laptop` `thinking`
`typing` `building` `music` `conducting` `compacting` `error` `happy`
`notification` `sleeping` `waking` `poke-left` `poke-right` `tickle` `drag`。
当前版本只用到了其中一部分，其余的都在包里、可以随时接上。

## 行为细节

- **只有身体吃鼠标**：外层 `pointer-events:none`，只有身体那块小方框可点，所以它**不会挡住输入框的任何按钮**。
- **底边对齐地面线**：每个状态的地面线（脚底）都精确落在卡片上沿，容器在那一行裁切，所以它的阴影**不会印到卡片上**。
- **跟着卡片走**：每 250ms 用 `getBoundingClientRect()` 重新定位，窗口缩放、侧栏开合、卡片变高都跟得住。
- **找不到卡片就隐**：在没有输入框的地方（比如首页某些布局）自动隐藏，不报错。

## 安装

已经装在这个 profile 里了。重装或换 profile：

```bash
ELECTRON_RUN_AS_NODE=1 "<DSH 可执行文件>" --expose-internals \
  "<app.asar>/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js" \
  plugin --profile <profile> add "file:<这个目录的绝对路径>"
```

装完**重启一次**（新插件的前端半要重新加载）。

## 卸载

```bash
... plugin --profile <profile> remove dsh-composer-pet
```

宿主半是空的、不写存储、不注册路由，所以卸载不留任何残留。

## 调参

想改位置/大小/节奏，改 `lib/client.js` 顶部这几个常量即可：

```js
var SCALE = 2;        // 美术像素 → 屏幕像素（2 = 与 claude-style 一致）
var INSET = 8;        // 距卡片右端的内缩
var IDLE_MIN = 4000;  // 待机姿态持续区间（毫秒）
var IDLE_MAX = 9500;
var SLEEP_AFTER = 120000;
```

## 重新构建客户端产物

修改 `pets/<名称>/` 素材或 `src/client.template.js` 后，运行构建脚本重新生成 `lib/client.js`（需 Python + Pillow）：

```bash
python scripts/build.py        # 重新打包 lib/client.js
python scripts/build.py --dry  # 仅检测雪碧图网格，不写入
python scripts/audit_frames.py # 逐帧检查播放区是否存在空帧
```

## 许可

MIT。螃蟹美术复用自 `dsh-claude-style`（MIT, Copyright (c) 2026 Nwflower），
详见 `NOTICE`。本项目**不含**该插件的钠渲染引擎（PolyForm Shield）。
