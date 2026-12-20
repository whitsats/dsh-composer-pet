# dsh-composer-pet

一只**站在输入卡片上沿**的非侵入式像素宠物插件（内置三只：螃蟹 `crab` / Deepy 鲸鱼 `deepy` / 鲸鱼娘 `whalegirl`），面向 **DeepSeek Harness (DSH)**。

```text
   🦀        ← 站在这里（卡片上沿，靠右端内缩 8px）
 ┌──────────────────────────────┐
 │  给 DeepSeek Harness 发消息…  │
 └──────────────────────────────┘
```

## 参考与二开说明

本项目受 **[Nwflower/dsh-claude-style](https://github.com/Nwflower/dsh-claude-style)** 启发并基于其输入框吉祥物设计进行独立拆分与二次开发：

- **为什么要独立拆分**：原项目 `dsh-claude-style` 是一套完整的 Claude Code Desktop 风格主题插件；本项目仅抽取了「输入框上沿宠物」这一单一能力，**不带主题皮肤、不改宿主 CSS、不引入任何渲染引擎覆盖**，适合只想在 DSH 原生界面上养一只小宠物的用户。
- **代码边界**：本项目的全部运行与构建代码（`index.js`、`src/client.template.js`、`cordis.patch.yml`、`scripts/`）均为从零独立编写（MITNC-1.0 许可），**不包含、未编译、未引用** `dsh-claude-style` 中以 PolyForm Shield 1.0.0 授权的钠（Sodium）渲染引擎代码。
- **美术资源出处与致谢**（详见 [NOTICE](./NOTICE)）：
  - **像素螃蟹（`crab` / Clawd）**：雪碧图源自 [Nwflower/dsh-claude-style](https://github.com/Nwflower/dsh-claude-style)（`packages/assets/src/mascot/crab/`）。Clawd 为 Anthropic 的角色形象，权利归属 Anthropic，相关帧图不在 MITNC-1.0 许可范围内；本项目为非官方爱好者作品，与 Anthropic 无关联。
  - **Deepy 小鲸鱼（`deepy`）**：雪碧图源自 [Nwflower/dsh-claude-style](https://github.com/Nwflower/dsh-claude-style) 随包发布的 Deepy 鲸鱼主题包，原作者为 calmly-eating-bugs（[@wp3171216237](https://github.com/wp3171216237)）。
  - **鲸鱼娘（`whalegirl`）**：像素雪碧图源自 [Nwflower/dsh-claude-style](https://github.com/Nwflower/dsh-claude-style) 社区贡献（[issue #224](https://github.com/Nwflower/dsh-claude-style/issues/224)，由 [@czp0312](https://github.com/czp0312) 发起）。

## 为什么是它

| 项目 | 表现 |
|---|---|
| 额外进程 | **无** |
| 额外下载 | **无**（全部雪碧图内嵌进 `lib/client.js`） |
| 联网 | **完全不联网**（零网络请求、零本地写盘、零后端路由） |
| 版本豁免 | **不需要**（仅读取公开 DOM 属性，不依赖宿主内部私有 API） |
| 改动宿主 | **零**（不改宿主 CSS，只用固定定位浮在输入卡片上沿） |

## 它做什么

状态全部由**宿主已有的 DOM 属性**驱动：

| 宿主信号 | 宠物状态 |
|---|---|
| `[data-streaming]` | `typing` — 敲键盘 |
| `[data-chat-running]` | `thinking` — 眯眼思考 |
| 两者都无 + 刚跑完 | `happy` — 眯眼笑（1.5 秒） |
| 空闲 4–9 秒随机 | `idle-look` 张望 / `idle-wave` 举钳（或鲸鱼喷水） |
| 空闲超过 2 分钟 | `sleeping` — 睡着 |
| **点击它** | `poke-left` / `poke-right` 交替互动 |

在 DSH **设置 → 输入框宠物** 页面中可直接切换内置的三只伙伴，选择保存在浏览器 `localStorage` 中，刷新后保持。

## 行为细节

- **只有身体吃鼠标**：外层 `pointer-events:none`，只有身体那块小区域可点，不会挡住输入框的任何按钮。
- **底边对齐地面线**：每个状态的地面线（脚底）精确落在卡片（或消息队列条）上沿，容器在该行裁切，阴影不会盖住输入框。
- **跟着卡片走**：每 250ms 重新定位，窗口缩放、侧栏开合、卡片变高都跟得住。
- **找不到卡片自动隐藏**：在没有输入框的页面静默隐藏，不报错。

## 安装

### 方式一：通过 DSH CLI 安装（推荐）

```bash
# 从 npm 安装
dsh plugin --profile desktop add dsh-composer-pet

# 或直接从 GitHub 仓库安装
dsh plugin --profile desktop add github:whitsats/dsh-composer-pet
```

### 方式二：从本地路径安装（开发调试）

```bash
dsh plugin --profile desktop add "file:<本仓库绝对路径>"
```

安装完成后重启或重载一次 DSH（前端模块需重新加载）。

## 卸载

```bash
dsh plugin --profile desktop remove dsh-composer-pet
```

宿主半边不写存储、不注册路由，卸载后不留任何残留。

## 开发与构建

修改 `pets/<名称>/` 素材或 `src/client.template.js` 后，运行脚本重新生成 `lib/client.js`（需 Python 3 + Pillow）：

```bash
python scripts/build.py         # 重新打包 lib/client.js
python scripts/build.py --dry   # 仅检测雪碧图网格，不写入
python scripts/audit_frames.py  # 逐帧检查播放区是否存在空帧
npm run check                   # 语法检查
npm run pack:check              # 预览 npm 打包文件列表
```

## 许可

- 本项目原创代码（`index.js`、`src/client.template.js` 中的逻辑实现、`cordis.patch.yml`、构建脚本与文档）以 **MITNC-1.0**（MIT + NO CLAUDE License）协议发布，详见 [LICENSE](./LICENSE)。
- 第三方与角色美术资源的版权归属与使用边界详见 [NOTICE](./NOTICE)。如任何素材原作者希望调整署名或撤下对应资源，请直接提交 Issue 联系处理。
