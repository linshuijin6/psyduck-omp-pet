# 本地 Agent 执行规范：可达鸭桌宠“无对话空闲自主巡游”功能接入

将本规范连同解压后的 `psyduck/` 与 `psyduck-coder/` 宠物包一起交给本地 Agent，即可一次性完成 v5 图集部署与桌面空闲侧面散步巡游功能。

## 一、部署双套 v5 插画级宠物包（支持一键换皮肤）

1. 将本包内的 `psyduck/spritesheet.png` 与 `psyduck/pet.json` 覆盖至：
   - `Users/Ducker/.omp/omp-pet-packs/psyduck/`
   - `Users/Ducker/.omp/omp-pet/pets/psyduck/`
2. 将本包内的 `psyduck-coder/` 目录完整复制至：
   - `Users/Ducker/.omp/omp-pet-packs/psyduck-coder/`
   - `Users/Ducker/.omp/omp-pet/pets/psyduck-coder/`
3. 在 OMP 终端切换验证：
   - 经典手绘 v5 版：`/pet use psyduck`
   - 程序员圆框眼镜彩蛋版：`/pet use psyduck-coder`

## 二、无对话空闲自主巡游（Idle Roaming）状态机规范

请检查本地 `omp-pet` 桌面宿主是否已内置空闲巡游开关；若宿主已支持，直接开启即可（`R1` 与 `R2` 现已升级为真正的 70° 纯侧面 4 步态摇摆走）。若宿主当前仅响应 OMP 事件或鼠标拖拽，请在桌宠宿主或本地轻量调度器中实现以下空闲巡游状态机：

### 1. 触发与打断条件
- **空闲判定阈值**：连续 `45 秒`（可配置 `30–60s`）未收到任何活跃 OMP 会话事件（当前处于 `idle` 且 `bubble == null`），且鼠标未正在拖拽桌宠。
- **毫秒级抢占打断**：一旦监听到 `agent.started`、`approval.requested`、`tool.failed`、任意人工 `control` 指令或鼠标按下拖拽，立即中止当前行走位移与定时器，直接切入对应 OMP 状态（如 `running` 抱头念力），零延迟响应。

### 2. 巡游循环节奏（行走 → 发呆张望 → 偶发彩蛋）
- **阶段 A · 侧面散步（`2.2s ~ 4.2s`）**：
  - 随机选择向左或向右方向，设定目标水平位移 `180px ~ 420px`（匀速 `75 ~ 95 px/s`，严格限制在当前显示器工作区 `[workArea.left + 48, workArea.right - 240]` 内，若靠近边缘自动折返，避免遮挡任务栏）。
  - 向右移动播放 `R1: running-right`（70° 侧面 4 步态循环，建议帧率 `10–12 fps`），向左移动播放 `R2: running-left`。
- **阶段 B · 停步呼吸与东张西望（`8s ~ 16s`）**：
  - 抵达目标点后切回正面 `R0: idle` 柔和呼吸与眨眼。
  - 在停步期间，以 `40%` 概率穿插一段 `2.5s` 的慢速随机视线扫视（调用 `R9–R10` 16 向注视帧，平滑插值角度，模拟好奇打量桌面代码）。
- **阶段 C · 低频可爱小彩蛋（约每 3–4 轮巡游触发 1 次）**：
  - 随机播放 `1.8s` 的 `waiting`（歪头问号）或 `waving`（开心挥手），随后自然切回 `idle` 并等待下一轮散步计时器（间隔 `15s ~ 35s`）。

### 3. 验收标准
- 无 OMP 任务静置 1 分钟后，可达鸭能自然在桌面底边/工作区左右侧面摇摆溜达，步态交替流畅、不穿出屏幕边界。
- 发起任意 OMP 任务（触发 `agent.started`）时，正在散步的可达鸭立刻停步转正并切入抱头念力状态；任务结束后恢复正常待机与巡游循环。
