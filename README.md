# Psyduck OMP Desktop Pet (Windows)

本地 Windows 维护的可达鸭（Psyduck）OMP 桌宠项目仓库，包含：
- **v5 双版本可达鸭素材包**（`psyduck` 经典手绘赛璐璐版、`psyduck-coder` 圆框眼镜码农版）与默认 `default-pet`
- **自定义运行时 UI 补丁**（侧边水平气泡布局、状态色条、计时器/标签徽章、任务完成自动跳跃庆祝、空闲自主巡游状态机）
- **本地 HTTP 中继与无控制台保活守护脚本**（`127.0.0.1:18923`）
- **Canvas 精灵图渲染器、生成脚本、OMP 扩展协议参考与原厂前端源码参考**
- **零影响双向同步与安全热升级脚本**

> **安全说明**：本仓库与运行中的 `C:\Users\Ducker\.omp\` 环境**完全解耦**。已排除 `relay-token.txt`、运行日志、PID、状态文件和大型二进制 `.exe/.dll`。

---

## 目录结构与本地路径映射

| 仓库路径 | 本地运行路径 | 说明 |
| :--- | :--- | :--- |
| `pets/<id>/` | `~/.omp/omp-pet/pets/<id>/` & `~/.omp/omp-pet-packs/<id>/` | 桌宠定义 `pet.json` 与 `1536x2288` v2 精灵图 `spritesheet.png` |
| `ui-patch/apply-custom-ui.ps1` | `~/.omp/omp-pet-packs/psyduck-src/apply-custom-ui.ps1` | 从原厂 `omp-pet-runtime.exe` 生成自定义 UI 补丁并原子切换槽位 |
| `ui-patch/restore-factory-ui.ps1` | `~/.omp/omp-pet-packs/psyduck-src/restore-factory-ui.ps1` | 一键回滚至原厂槽位 `e8f33de1d566` |
| `ui-patch/verify-patch-budget.mjs` | *(仅仓库校验用)* | 离线 Node.js 校验器：验证所有 JS 替换命中、语法合法与 Brotli 体积预算 |
| `skin/skin.css`、`skin/skin.js` | `~/.omp/omp-pet/skin/` | **皮肤（无字节预算）**：UI 补丁启动时从本机中继 `http://127.0.0.1:18923/skin/` 读取并加载。包含新气泡与进度小段（第 N 步 / 失败胶囊）、完成胶囊、子代理一行看全（圆点 + 最久计时 + 番茄专注高亮）、鸭黄主题、摸头/戳头痛、亲密度（Lv1–Lv5 解锁台词/跳跃/爱心/空闲贴心话与两列紧凑菜单）。改完用 `deploy-to-local.ps1` 同步，脚本会自动重启桌宠窗口生效；文件缺失时桌宠保持补丁原样 |
| `relay/*.ps1` | `~/.omp/omp-pet-relay/*.ps1` | 中继服务、保活守护与启停脚本（部署时保留本地 `relay-token.txt`） |
| `pets/psyduck-xmas/` | 同 `pets/<id>/` | 圣诞版可达鸭（每帧戴圣诞帽），由 `renderer/generate-xmas-hat.py` 从 `pets/psyduck` 生成；远程扩展在 12/20 到 12/26 自动换上、过后换回（`/pet seasonal on/off`） |
| `renderer/` | `~/.omp/omp-pet-packs/` | 精灵图渲染 HTML、生成脚本与预览图 |
| `extension-remote/omp-pet-remote.ts` | 远程 `vscode-3014:~/.omp/agent/extensions/omp-pet-remote.ts` | **实际在用的远程扩展**：经 SSH 反向隧道把 omp 事件推给 Windows relay；进度文案（第 N 步 · 在跑测试 · 失败 M，工具名翻成大白话）、反应动画（完成跳跃、连续失败、等待确认提醒）、番茄专注（`/pet focus [分钟|stop]`，自动衔接 5 分钟休息并记入今日专注时长）和陪伴（早安晚安、久坐提醒、深夜提醒、今日小结，状态存在远程 `~/.omp/omp-pet-companion.json`，用 `/pet companion|break|tz|today|say|focus` 调整）都在这里。改完运行 `node --experimental-strip-types extension-remote/selftest.mjs` 自测，部署后重启 omp 会话生效 |
| `extension/` | `~/.omp/agent/extensions/omp-pet/` *(只读参考)* | 上游 OMP `/pet` 扩展源码与 `ANIMATION_TIMING.md` 帧时序规范 |
| `docs/factory-runtime-reference/` | *(从原厂 exe 解压的只读参考)* | 原厂 `orig-style.css` / `orig-main.js`，供修改 UI 补丁时精确对照 |
| `docs/idle-roaming-agent-prompt.md` | *(设计规范)* | 空闲自主巡游状态机规范 |
| `tools/` | *(本地开发/升级工具)* | 采集、安全部署、经 `vscode-3014` 推送/拉取 GitHub 的脚本 |

---

## 给网页端 Agent 的修改与验证指南

如果你是在网页端/云端沙盒中协助优化本项目的细节（如气泡样式、动画节奏、空闲巡游逻辑、交互体验或精灵图渲染器），请注意以下硬性约束：

1. **修改 UI / 交互 / 巡游逻辑**：
   - 主入口在 [`ui-patch/apply-custom-ui.ps1`](ui-patch/apply-custom-ui.ps1) 中的 `$nodeBuilder` 代码块。
   - 修改前可查阅 [`docs/factory-runtime-reference/orig-main.js`](docs/factory-runtime-reference/orig-main.js) 和 [`orig-style.css`](docs/factory-runtime-reference/orig-style.css)，确保所有 `mustReplace(...)` 的目标字符串与原厂未修改 JS 精确匹配。
   - **PE64 静态槽位字节上限（Brotli level 11 压缩后）**：
     - CSS 压缩后必须 **`<= 2316` 字节**
     - JS 压缩后必须 **`<= 9920` 字节**
   - **每次修改完 `ui-patch/apply-custom-ui.ps1` 后，务必运行离线校验**：
     ```bash
     node ui-patch/verify-patch-budget.mjs
     ```
     该脚本会在原厂 CSS/JS 上实际执行一遍 `$nodeBuilder` 补丁、`vm.Script` 语法检查和 Brotli 体积预算检查。

2. **修改精灵图 / 动画节奏**：
   - 帧定义与状态行号规范见 [`extension/docs/ANIMATION_TIMING.md`](extension/docs/ANIMATION_TIMING.md)。
   - `spritesheet.png` 保持 `1536x2288` RGBA PNG（Codex v2 规范）。

3. **不要引入敏感信息或破坏本地状态**：
   - `relay/` 中的脚本部署时会自动保留本地 `relay-token.txt`、`launcher.exe` 和 `status.json`，请勿硬编码 Token 或改变 `OMP-Pet-Relay` 计划任务兼容方式。

---

## 本地日常使用与更新升级闭环

由于本地 Windows 通过 `ssh vscode-3014` 使用远程的 Git 与 GitHub SSH 密钥，日常双向流转如下：

### 1. 网页端 Agent 优化完成 → 拉取并安全升级本地桌宠

```powershell
cd D:\psyduck-omp-pet

# 第一步：通过 vscode-3014 从 GitHub 拉取最新改动到本地仓库（不触碰正在运行的桌宠）
powershell -ExecutionPolicy Bypass -File .\tools\pull-via-remote.ps1

# 第二步：Dry-Run 预览哪些本地文件会被更新、是否需要重打 UI 补丁
powershell -ExecutionPolicy Bypass -File .\tools\deploy-to-local.ps1 -DryRun

# 第三步：正式安全升级（自动备份旧文件到 ~/.omp/omp-pet-backups/<时间戳>/，保留 relay-token.txt 与 config.json）
powershell -ExecutionPolicy Bypass -File .\tools\deploy-to-local.ps1
```

如果升级 UI 补丁后想立刻恢复原厂界面，可随时运行：
```powershell
powershell -ExecutionPolicy Bypass -File C:\Users\Ducker\.omp\omp-pet-packs\psyduck-src\restore-factory-ui.ps1
```

### 2. 本地有新修改 → 同步并推送回 GitHub

```powershell
cd D:\psyduck-omp-pet

# 从 ~/.omp 只读采集本地最新改动到本仓库，并通过 vscode-3014 提交推送
powershell -ExecutionPolicy Bypass -File .\tools\push-via-remote.ps1 -SyncFromLocalFirst -Message "feat: update local pet tweaks"
```
