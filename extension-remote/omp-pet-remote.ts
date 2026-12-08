import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";

const PROTOCOL_VERSION = 1;
const EVENT_SOURCE = "omp";
const DEFAULT_RELAY_URL = "http://127.0.0.1:18923";
const CONFIG_PATH = join(homedir(), ".omp", "omp-pet-remote.json");
const TOKEN_FALLBACK_PATH = join(homedir(), ".omp", "omp-pet-relay-token");
const HEARTBEAT_MS = 5000;
const REQUEST_TIMEOUT_MS = 1200;
const TITLE_LIMIT = 80;
const DETAIL_LIMIT = 220;
/** Delay before a reaction animation, so the triggering event reaches the runtime first. */
const REACTION_DELAY_MS = 400;
/** Turns at least this long get an extra wave after the completion jump. */
const LONG_TASK_MS = 5 * 60_000;
/** Play "failed" when this many tool calls in a row have failed. */
const FAILURE_STREAK_REACTION = 2;
const APPROVAL_NUDGE_MS = 60_000;
const APPROVAL_NUDGE_MAX = 3;

const ANIMATION_STATES = [
  "idle",
  "running",
  "running-right",
  "running-left",
  "waving",
  "jumping",
  "failed",
  "waiting",
  "review",
] as const;

interface RemoteConfig {
  url: string;
  token: string;
  enabled: boolean;
  /** Let the pet react to task progress (celebrate, frustration, nudges). Default on. */
  reactions: boolean;
}

interface PetSummary {
  id: string;
  displayName: string;
  description?: string;
  spriteVersionNumber?: 1 | 2;
  selected?: boolean;
}

interface RuntimeStatus {
  visible: boolean;
  selectedPetId: string | null;
  pets: PetSummary[];
  eventsEnabled: boolean;
  debugEnabled: boolean;
  animation: string;
  clients: number;
  activeAgents: number;
  activeTools: number;
  pendingApprovals: number;
  backgroundJobs: number;
}

interface RuntimeResponse<T = unknown> {
  ok: boolean;
  message?: string;
  data?: T;
}

interface PetEventEnvelope {
  protocolVersion: 1;
  source: "omp";
  timestamp: number;
  instanceId: string;
  sessionId: string;
  sequence: number;
  type: string;
  payload?: Record<string, unknown>;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function oneLine(value: unknown, max = DETAIL_LIMIT): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  if (!normalized) return null;
  const chars = [...normalized];
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : normalized;
}

function redactSecrets(text: string): string {
  return text
    .replace(/\b(authorization:\s*bearer)\s+\S+/gi, "$1 ***")
    .replace(/\b(password|passwd|token|secret|api[_-]?key)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s;]+)/gi, "$1=***")
    .replace(/(https?:\/\/[^\s:/@]+:)[^\s@]+@/gi, "$1***@");
}

function isCommandTool(name: string): boolean {
  return ["bash", "shell", "exec", "exec_command", "powershell", "eval", "python"].includes(name.toLowerCase());
}

function toolActivity(
  toolName: string,
  argsValue: unknown,
  intent: string | undefined,
): { title?: string; detail?: string; startedAt: number; background: boolean; command: boolean } {
  const args = record(argsValue);
  const resolvedIntent = intent ?? (typeof args?.i === "string" ? args.i : undefined);
  const title = oneLine(resolvedIntent, TITLE_LIMIT);
  return {
    ...(title ? { title: redactSecrets(title) } : {}),
    detail: isCommandTool(toolName) ? "已运行命令" : toolName,
    startedAt: Date.now(),
    background: args?.async === true || args?.background === true,
    command: isCommandTool(toolName),
  };
}

function backgroundJobPayload(
  ctx: ExtensionContext,
): Array<{ id: string; type: string; title: string; startedAt: number }> {
  const snapshot = typeof ctx.getAsyncJobSnapshot === "function" ? ctx.getAsyncJobSnapshot() : null;
  return (snapshot?.running ?? []).map(job => {
    const label = oneLine(job.label, DETAIL_LIMIT);
    return {
      id: oneLine(job.id, 80) ?? "job",
      type: oneLine(job.type, 24) ?? "task",
      title: isCommandTool(job.type) ? "已运行命令" : (label ? redactSecrets(label) : "后台任务"),
      startedAt: Number.isFinite(job.startTime) ? job.startTime : Date.now(),
    };
  });
}

function messageActivity(value: unknown): { title?: string; detail?: string; summary?: boolean } {
  const source = record(value);
  if (source?.role !== "assistant" || !Array.isArray(source.content)) return {};
  let title: string | null = null;
  let detail: string | null = null;
  let summary = false;
  for (const raw of source.content) {
    const block = record(raw);
    if (block?.type === "toolCall") {
      const args = record(block.arguments);
      title = oneLine(args?.i, TITLE_LIMIT) ?? title;
      detail = "已运行命令";
      summary = false;
    } else if (block?.type === "thinking" && typeof block.thinking === "string") {
      const clean = oneLine(block.thinking.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, ""), DETAIL_LIMIT);
      if (clean) {
        detail = redactSecrets(clean);
        summary = true;
      }
    }
  }
  return { ...(title ? { title: redactSecrets(title) } : {}), ...(detail ? { detail } : {}), ...(summary ? { summary: true } : {}) };
}

class LiveActivity {
  active = false;
  completedAt: number | null = null;
  startedAt = 0;
  phase = "";
  title = "";
  detail = "";
  commandDetail: string | null = null;
  tools = new Map<string, Record<string, unknown>>();
  approvals = new Map<string, Record<string, unknown>>();
  /** Per-turn counters; a turn spans agent_start .. agent_end without willContinue. */
  steps = 0;
  failures = 0;
  failureStreak = 0;

  /** Short progress line such as "第 7 步 · 失败 1", or "" before the first tool. */
  progress(): string {
    if (this.steps === 0) return "";
    return this.failures > 0 ? `第 ${this.steps} 步 · 失败 ${this.failures}` : `第 ${this.steps} 步`;
  }

  /** Prefix a bubble detail line with the progress summary. */
  withProgress(detail: string | null): string | null {
    const progress = this.progress();
    if (!progress) return detail;
    return oneLine(detail ? `${progress} · ${detail}` : progress);
  }

  apply(type: string, payload: Record<string, unknown> = {}, now = Date.now()): void {
    const id = String(payload.toolCallId ?? "unknown");
    if (type === "agent.started") {
      if (!this.active || this.completedAt !== null) {
        this.steps = 0;
        this.failures = 0;
        this.failureStreak = 0;
      }
      this.commandDetail = null;
      this.completedAt = null;
      this.title = "";
      this.detail = "";
      this.active = true;
      this.startedAt = now;
      this.phase = "正在处理任务";
    } else if (type === "agent.completed") {
      this.completedAt = now;
      this.active = false;
      this.phase = "";
      this.tools.clear();
      this.approvals.clear();
    } else if (type === "tool.started") {
      this.commandDetail = payload.command === true && typeof payload.detail === "string" ? payload.detail : null;
      this.update(
        typeof payload.title === "string" ? payload.title : undefined,
        typeof payload.detail === "string" ? payload.detail : undefined,
      );
      this.steps += 1;
      this.tools.set(id, {
        ...payload,
        id,
        title: this.title || "正在执行工具",
        detail: this.detail || null,
        startedAt: payload.startedAt ?? now,
      });
    } else if (type === "tool.completed" || type === "tool.failed") {
      this.tools.delete(id);
      if (type === "tool.failed") {
        this.failures += 1;
        this.failureStreak += 1;
      } else {
        this.failureStreak = 0;
      }
    } else if (type === "approval.requested") {
      this.approvals.set(id, { ...payload, id, startedAt: now });
    } else if (type === "approval.resolved") {
      this.approvals.delete(id);
    } else if (type === "retry.started") {
      this.phase = "正在重试";
    }
  }

  update(title?: string, detail?: string, summary = false): boolean {
    const previous = `${this.title}\n${this.detail}\n${this.commandDetail}`;
    if (summary) this.commandDetail = null;
    else if (detail === "已运行命令") this.commandDetail = detail;
    if (title) this.title = title;
    if (detail) this.detail = detail;
    for (const tool of this.tools.values()) {
      if (tool.command === true && !summary) continue;
      if (this.title) tool.title = this.title;
      if (this.detail) tool.detail = this.detail;
    }
    return previous !== `${this.title}\n${this.detail}\n${this.commandDetail}`;
  }

  snapshot(idle: boolean, now = Date.now()): Record<string, unknown> {
    const active = !idle || this.phase === "正在整理上下文";
    if (!active) {
      this.tools.clear();
      this.approvals.clear();
    }
    if (active && !this.active) this.startedAt = now;
    this.active = active;
    if (active) this.completedAt = null;
    return {
      active,
      completedAt: this.completedAt,
      startedAt: this.startedAt || now,
      title: this.title || this.phase || "正在处理任务",
      detail: active ? this.withProgress(this.commandDetail ?? (this.detail || null)) : this.commandDetail ?? (this.detail || null),
      tools: [...this.tools.values()].slice(-64).map(tool => ({
        ...tool,
        detail: this.withProgress(typeof tool.detail === "string" ? tool.detail : null),
      })),
      approvals: [...this.approvals.values()].slice(-64),
    };
  }
}

function sessionIdFor(ctx: ExtensionContext): string {
  const sessionFile = ctx.sessionManager?.getSessionFile?.() ?? "";
  const stableInput = sessionFile || ctx.cwd || "omp-remote-session";
  return createHash("sha256").update(stableInput).digest("hex").slice(0, 20);
}

async function loadConfig(): Promise<RemoteConfig> {
  let fileCfg: Partial<RemoteConfig> = {};
  try {
    const parsed = JSON.parse(await readFile(CONFIG_PATH, "utf8")) as Partial<RemoteConfig>;
    if (parsed && typeof parsed === "object") fileCfg = parsed;
  } catch {
    // Config file is optional.
  }

  let fallbackToken = "";
  if (!fileCfg.token && !process.env.OMP_PET_RELAY_TOKEN) {
    try {
      fallbackToken = (await readFile(TOKEN_FALLBACK_PATH, "utf8")).trim();
    } catch {
      // Optional plain-text token file.
    }
  }

  return {
    url: (process.env.OMP_PET_RELAY_URL || fileCfg.url || DEFAULT_RELAY_URL).trim().replace(/\/+$/, ""),
    token: (process.env.OMP_PET_RELAY_TOKEN || fileCfg.token || fallbackToken || "").trim(),
    enabled: fileCfg.enabled !== false,
    reactions: fileCfg.reactions !== false,
  };
}

async function saveConfig(next: RemoteConfig): Promise<void> {
  await mkdir(dirname(CONFIG_PATH), { recursive: true });
  await writeFile(CONFIG_PATH, `${JSON.stringify(next, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  await chmod(CONFIG_PATH, 0o600).catch(() => undefined);
}

class RemotePetBridge {
  readonly instanceId = `linux-${randomUUID()}`;
  #sequence = 0;
  #connected = false;
  #queue: PetEventEnvelope[] = [];
  #flushPromise: Promise<void> | null = null;
  #heartbeat: NodeJS.Timeout | null = null;
  #lastContext: ExtensionContext | null = null;
  #live = new LiveActivity();
  #backgroundFingerprint = "";
  #config: RemoteConfig = { url: DEFAULT_RELAY_URL, token: "", enabled: true, reactions: true };
  #configLoaded = false;

  async getConfig(forceReload = false): Promise<RemoteConfig> {
    if (!this.#configLoaded || forceReload) {
      this.#config = await loadConfig();
      this.#configLoaded = true;
    }
    return this.#config;
  }

  async updateConfig(patch: Partial<RemoteConfig>): Promise<RemoteConfig> {
    const current = await this.getConfig(true);
    const next: RemoteConfig = {
      url: patch.url ? patch.url.trim().replace(/\/+$/, "") : current.url,
      token: patch.token !== undefined ? patch.token.trim() : current.token,
      enabled: patch.enabled !== undefined ? patch.enabled : current.enabled,
      reactions: patch.reactions !== undefined ? patch.reactions : current.reactions,
    };
    await saveConfig(next);
    this.#config = next;
    this.#configLoaded = true;
    return next;
  }

  rememberContext(ctx: ExtensionContext): void {
    this.#lastContext = ctx;
  }

  async connect(ctx: ExtensionContext, showWindow = false): Promise<boolean> {
    this.rememberContext(ctx);
    const cfg = await this.getConfig(true);
    if (!cfg.enabled || !cfg.token) return false;
    try {
      await this.request("/v1/health", { method: "GET" }, cfg);
      this.#connected = true;
      this.#startHeartbeat();
      this.enqueue("client.hello", ctx);
      this.syncActivity(ctx);
      if (showWindow) {
        await this.request(
          "/v1/control",
          {
            method: "POST",
            body: JSON.stringify({ action: "show" }),
          },
          cfg,
        );
      }
      return true;
    } catch {
      this.#connected = false;
      this.#startHeartbeat();
      return false;
    }
  }

  async request<T = unknown>(
    path: string,
    init: RequestInit = {},
    overrideCfg?: RemoteConfig,
  ): Promise<RuntimeResponse<T>> {
    const cfg = overrideCfg ?? (await this.getConfig());
    if (!cfg.token) {
      throw new Error("未配置 relay token，请先运行 /pet token <密钥>");
    }
    const response = await fetch(`${cfg.url}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const text = await response.text();
    let parsed: RuntimeResponse<T>;
    try {
      parsed = JSON.parse(text) as RuntimeResponse<T>;
    } catch {
      parsed = { ok: response.ok, message: text || `HTTP ${response.status}` };
    }
    if (!response.ok || parsed.ok === false) {
      throw new Error(parsed.message || `Relay returned HTTP ${response.status}`);
    }
    return parsed;
  }

  enqueue(type: string, ctx: ExtensionContext, payload?: Record<string, unknown>): void {
    this.rememberContext(ctx);
    const turnStartedAt = this.#live.startedAt;
    this.#live.apply(type, payload);
    this.#react(type, turnStartedAt);
    if (!this.#config.enabled || !this.#config.token) return;
    if (type === "tool.started" && payload) {
      payload = { ...payload, detail: this.#live.withProgress(typeof payload.detail === "string" ? payload.detail : null) };
    }
    const envelope: PetEventEnvelope = {
      protocolVersion: PROTOCOL_VERSION,
      source: EVENT_SOURCE,
      timestamp: Date.now(),
      instanceId: this.instanceId,
      sessionId: sessionIdFor(ctx),
      sequence: ++this.#sequence,
      type,
      ...(payload ? { payload } : {}),
    };
    if (this.#queue.length >= 64) {
      this.#queue = [];
      this.syncActivity(ctx);
      return;
    }
    this.#queue.push(envelope);
    if (this.#connected) this.#startFlush();
  }

  activity(ctx: ExtensionContext, update: { title?: string; detail?: string; summary?: boolean }): void {
    this.rememberContext(ctx);
    if (this.#live.update(update.title, update.detail, update.summary)) {
      this.syncActivity(ctx);
    }
  }

  phase(ctx: ExtensionContext, title: string): void {
    this.rememberContext(ctx);
    if (this.#live.phase === title) return;
    this.#live.phase = title;
    this.syncActivity(ctx);
  }

  syncActivity(ctx: ExtensionContext): void {
    this.rememberContext(ctx);
    const idle = typeof ctx.isIdle === "function" ? ctx.isIdle() : !this.#live.active;
    const activity = this.#live.snapshot(idle);
    this.enqueue("client.snapshot", ctx, { ...activity, jobs: backgroundJobPayload(ctx) });
  }

  /**
   * Pick a one-shot animation for notable moments. The runtime plays it for three
   * cycles and then settles back to the state animation, so this never sticks.
   */
  #react(type: string, turnStartedAt: number): void {
    const live = this.#live;
    if (type === "agent.completed") {
      this.#clearApprovalNudge();
      const longTask = turnStartedAt > 0 && Date.now() - turnStartedAt >= LONG_TASK_MS;
      // Let the completion event reach the runtime first so the bubble and the jump line up.
      this.#playLater("jumping", REACTION_DELAY_MS);
      if (longTask) this.#playLater("waving", REACTION_DELAY_MS + 2600);
    } else if (type === "tool.failed" && live.failureStreak === FAILURE_STREAK_REACTION) {
      this.#playLater("failed", REACTION_DELAY_MS);
    } else if (type === "approval.requested") {
      this.#startApprovalNudge();
    } else if (type === "approval.resolved") {
      if (live.approvals.size === 0) this.#clearApprovalNudge();
    }
  }

  #approvalNudge: NodeJS.Timeout | null = null;
  #approvalNudges = 0;

  /** While an approval is pending, play "waiting" every minute (at most three times). */
  #startApprovalNudge(): void {
    if (this.#approvalNudge) return;
    this.#approvalNudges = 0;
    this.#approvalNudge = setInterval(() => {
      if (this.#live.approvals.size === 0 || this.#approvalNudges >= APPROVAL_NUDGE_MAX) {
        this.#clearApprovalNudge();
        return;
      }
      this.#approvalNudges += 1;
      void this.#play("waiting");
    }, APPROVAL_NUDGE_MS);
    this.#approvalNudge.unref?.();
  }

  #clearApprovalNudge(): void {
    if (this.#approvalNudge) {
      clearInterval(this.#approvalNudge);
      this.#approvalNudge = null;
    }
  }

  #playLater(animation: string, delayMs: number): void {
    const timer = setTimeout(() => void this.#play(animation), delayMs);
    timer.unref?.();
  }

  async #play(animation: string): Promise<void> {
    const cfg = this.#config;
    if (!this.#connected || !cfg.enabled || !cfg.reactions || !cfg.token) return;
    try {
      await this.request("/v1/control", { method: "POST", body: JSON.stringify({ action: "play", animation }) }, cfg);
    } catch {
      // Reactions are cosmetic; the heartbeat handles reconnects.
    }
  }

  async disconnect(ctx?: ExtensionContext): Promise<void> {
    const current = ctx ?? this.#lastContext;
    this.#stopHeartbeat();
    this.#clearApprovalNudge();
    if (current && this.#connected && this.#config.token) {
      try {
        await this.request("/v1/events", {
          method: "POST",
          body: JSON.stringify({
            protocolVersion: PROTOCOL_VERSION,
            events: [
              {
                protocolVersion: PROTOCOL_VERSION,
                source: EVENT_SOURCE,
                timestamp: Date.now(),
                instanceId: this.instanceId,
                sessionId: sessionIdFor(current),
                sequence: ++this.#sequence,
                type: "client.goodbye",
              },
            ],
          }),
        });
      } catch {
        // Ignore transport error during shutdown.
      }
    }
    this.#connected = false;
    this.#queue = [];
  }

  #startHeartbeat(): void {
    if (this.#heartbeat) return;
    this.#heartbeat = setInterval(() => {
      void this.#tick();
    }, HEARTBEAT_MS);
    this.#heartbeat.unref?.();
  }

  #stopHeartbeat(): void {
    if (this.#heartbeat) {
      clearInterval(this.#heartbeat);
      this.#heartbeat = null;
    }
  }

  async #tick(): Promise<void> {
    const ctx = this.#lastContext;
    if (!ctx) return;
    const cfg = await this.getConfig();
    if (!cfg.enabled || !cfg.token) return;

    if (!this.#connected) {
      try {
        await this.request("/v1/health", { method: "GET" }, cfg);
        this.#connected = true;
        this.#queue = [];
        this.#backgroundFingerprint = "";
        this.enqueue("client.hello", ctx);
        this.syncActivity(ctx);
      } catch {
        return;
      }
    } else {
      const jobs = backgroundJobPayload(ctx);
      const fingerprint = JSON.stringify(jobs);
      if (fingerprint !== this.#backgroundFingerprint) {
        this.#backgroundFingerprint = fingerprint;
        this.enqueue("background.snapshot", ctx, { jobs });
      }
      this.syncActivity(ctx);
    }
  }

  #startFlush(): void {
    if (this.#flushPromise || this.#queue.length === 0) return;
    this.#flushPromise = this.#drain().finally(() => {
      this.#flushPromise = null;
      if (this.#queue.length > 0 && this.#connected) {
        queueMicrotask(() => this.#startFlush());
      }
    });
  }

  async #drain(): Promise<void> {
    while (this.#queue.length > 0 && this.#connected) {
      const events = this.#queue.splice(0, this.#queue.length);
      try {
        await this.request("/v1/events", {
          method: "POST",
          body: JSON.stringify({ protocolVersion: PROTOCOL_VERSION, events }),
        });
      } catch {
        this.#connected = false;
        return;
      }
    }
  }
}

function helpText(): string {
  return [
    "OMP Remote Desktop Pet (Linux -> Windows omp-pet relay)",
    "  /pet | /pet show          连接中继并显示 Windows 桌宠",
    "  /pet hide                 隐藏 Windows 桌宠",
    "  /pet token <relay-token>  保存 Windows 中继密钥并测试连接",
    "  /pet url <relay-url>      设置中继地址 (默认 http://127.0.0.1:18923)",
    "  /pet list                 查看 Windows 端已导入宠物",
    "  /pet use <id>             切换宠物",
    "  /pet next | /pet prev     切换下一个 / 上一个宠物",
    "  /pet play <state>         预览动画 (idle/running/waving/jumping/failed/waiting/review)",
    "  /pet status | /pet doctor 检查连接与桌宠状态",
    "  /pet on | /pet off        启用 / 暂停远程推送",
    "  /pet reactions on|off     开启 / 关闭任务反应动画（完成跳跃、连续失败、等待确认提醒）",
  ].join("\n");
}

function notify(ctx: ExtensionContext, text: string, level: "info" | "warning" | "error" = "info"): void {
  if (ctx.ui?.notify) ctx.ui.notify(text, level);
}

export default function ompPetRemoteExtension(pi: ExtensionAPI): void {
  const bridge = new RemotePetBridge();
  pi.setLabel?.("OMP Remote Desktop Pet");

  pi.registerCommand("pet", {
    description: "Control the Windows OMP desktop pet over SSH reverse tunnel / relay",
    handler: async (rawArgs: string, ctx: ExtensionContext) => {
      const tokens = (rawArgs || "").trim().split(/\s+/).filter(Boolean);
      const sub = (tokens[0] || "show").toLowerCase();
      const rest = tokens.slice(1).join(" ").trim();

      try {
        switch (sub) {
          case "help":
            notify(ctx, helpText(), "info");
            return;

          case "token": {
            if (!rest) {
              notify(ctx, "用法: /pet token <Windows relay-token.txt 中的密钥>", "warning");
              return;
            }
            const cfg = await bridge.updateConfig({ token: rest, enabled: true });
            const ok = await bridge.connect(ctx, true);
            notify(
              ctx,
              ok
                ? `密钥已保存到 ${CONFIG_PATH}，并已连上 Windows 桌宠 (${cfg.url})`
                : `密钥已保存到 ${CONFIG_PATH}，但暂时连不上 ${cfg.url}（请确认 Windows 端中继和 SSH 反向隧道已启动）`,
              ok ? "info" : "warning",
            );
            return;
          }

          case "url": {
            if (!rest) {
              const cfg = await bridge.getConfig(true);
              notify(ctx, `当前中继地址: ${cfg.url}`, "info");
              return;
            }
            const cfg = await bridge.updateConfig({ url: rest });
            notify(ctx, `中继地址已更新为 ${cfg.url}，可用 /pet doctor 测试连接`, "info");
            return;
          }

          case "on": {
            await bridge.updateConfig({ enabled: true });
            const ok = await bridge.connect(ctx, true);
            notify(ctx, ok ? "已开启远程桌宠同步" : "已开启远程同步，等待隧道连接", ok ? "info" : "warning");
            return;
          }

          case "off": {
            await bridge.disconnect(ctx);
            await bridge.updateConfig({ enabled: false });
            notify(ctx, "已暂停远程桌宠事件同步", "info");
            return;
          }

          case "reactions": {
            if (rest !== "on" && rest !== "off") {
              const cfg = await bridge.getConfig(true);
              notify(ctx, `任务反应动画当前${cfg.reactions ? "已开启" : "已关闭"}，用法: /pet reactions on|off`, "info");
              return;
            }
            await bridge.updateConfig({ reactions: rest === "on" });
            notify(ctx, rest === "on" ? "已开启任务反应动画" : "已关闭任务反应动画", "info");
            return;
          }

          case "show": {
            const cfg = await bridge.getConfig(true);
            if (!cfg.token) {
              notify(ctx, "请先执行 /pet token <密钥> 配置 Windows 中继密钥", "warning");
              return;
            }
            const ok = await bridge.connect(ctx, true);
            notify(
              ctx,
              ok ? "已连接 Windows 桌宠并显示窗口" : `无法连接 ${cfg.url}，请确认 SSH 反向隧道与 Windows 中继正在运行`,
              ok ? "info" : "error",
            );
            return;
          }

          case "hide": {
            await bridge.request("/v1/control", {
              method: "POST",
              body: JSON.stringify({ action: "hide" }),
            });
            notify(ctx, "已隐藏 Windows 桌宠", "info");
            return;
          }

          case "list": {
            const res = await bridge.request<RuntimeStatus>("/v1/status", { method: "GET" });
            const pets = res.data?.pets ?? [];
            if (pets.length === 0) {
              notify(ctx, "Windows 端尚未导入任何宠物包", "warning");
              return;
            }
            const lines = pets.map(p => `${p.selected || p.id === res.data?.selectedPetId ? "*" : " "} ${p.id} (${p.displayName})`);
            notify(ctx, `已安装宠物:\n${lines.join("\n")}`, "info");
            return;
          }

          case "use":
          case "select": {
            if (!rest) {
              notify(ctx, "用法: /pet use <pet-id>", "warning");
              return;
            }
            const res = await bridge.request("/v1/control", {
              method: "POST",
              body: JSON.stringify({ action: "select", petId: rest }),
            });
            notify(ctx, res.message || `已切换宠物: ${rest}`, "info");
            return;
          }

          case "next":
          case "prev":
          case "previous": {
            const action = sub === "next" ? "next" : "previous";
            const res = await bridge.request("/v1/control", {
              method: "POST",
              body: JSON.stringify({ action }),
            });
            notify(ctx, res.message || `已切换宠物 (${action})`, "info");
            return;
          }

          case "play": {
            const anim = rest || "waving";
            if (!ANIMATION_STATES.includes(anim as (typeof ANIMATION_STATES)[number])) {
              notify(ctx, `不支持的动画 "${anim}"，可选: ${ANIMATION_STATES.join(", ")}`, "warning");
              return;
            }
            await bridge.request("/v1/control", {
              method: "POST",
              body: JSON.stringify({ action: "play", animation: anim }),
            });
            notify(ctx, `正在播放动画: ${anim}`, "info");
            return;
          }

          case "status":
          case "doctor": {
            const cfg = await bridge.getConfig(true);
            if (!cfg.token) {
              notify(ctx, `配置缺失: 未设置 token（可运行 /pet token <密钥>；当前 URL: ${cfg.url}）`, "warning");
              return;
            }
            const res = await bridge.request<RuntimeStatus>("/v1/status", { method: "GET" }, cfg);
            const d = res.data;
            notify(
              ctx,
              `Relay OK (${cfg.url}) | enabled=${cfg.enabled} | visible=${d?.visible} | pet=${d?.selectedPetId ?? "none"} | anim=${d?.animation ?? "?"} | clients=${d?.clients ?? "?"}`,
              "info",
            );
            return;
          }

          default:
            notify(ctx, helpText(), "warning");
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        notify(ctx, `OMP Pet 错误: ${msg}`, "error");
      }
    },
  });

  pi.on("session_start", async (_event, ctx) => {
    await bridge.connect(ctx, false);
  });

  pi.on("agent_start", (_event, ctx) => {
    bridge.enqueue("agent.started", ctx);
  });

  pi.on("agent_end", (event, ctx) => {
    if (!event?.willContinue) {
      bridge.enqueue("agent.completed", ctx);
    }
  });

  pi.on("tool_execution_start", (event, ctx) => {
    bridge.enqueue("tool.started", ctx, {
      toolCallId: event.toolCallId,
      toolName: event.toolName,
      ...toolActivity(event.toolName, event.args, event.intent),
    });
  });

  pi.on("tool_execution_end", (event, ctx) => {
    bridge.enqueue(event.isError ? "tool.failed" : "tool.completed", ctx, {
      toolCallId: event.toolCallId,
      toolName: event.toolName,
    });
    if (!event.isError) bridge.syncActivity(ctx);
  });

  pi.on("tool_approval_requested", (event, ctx) => {
    bridge.enqueue("approval.requested", ctx, {
      toolCallId: event.toolCallId,
      toolName: event.toolName,
    });
  });

  pi.on("tool_approval_resolved", (event, ctx) => {
    bridge.enqueue("approval.resolved", ctx, {
      toolCallId: event.toolCallId,
      toolName: event.toolName,
      approved: event.approved,
    });
  });

  pi.on("session_switch", (_event, ctx) => bridge.syncActivity(ctx));
  pi.on("message_update", (event, ctx) => bridge.activity(ctx, messageActivity(event.message)));
  pi.on("auto_compaction_start", (_event, ctx) => bridge.phase(ctx, "正在整理上下文"));
  pi.on("auto_compaction_end", (_event, ctx) => bridge.phase(ctx, "正在处理任务"));
  pi.on("auto_retry_start", (_event, ctx) => bridge.enqueue("retry.started", ctx));
  pi.on("auto_retry_end", (_event, ctx) => bridge.phase(ctx, "正在处理任务"));

  pi.on("session_shutdown", async (_event, ctx) => {
    await bridge.disconnect(ctx).catch(() => undefined);
  });
}
