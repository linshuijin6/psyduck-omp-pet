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
/** Companion lines: shared state file (all omp sessions on this host share it). */
const COMPANION_PATH = join(homedir(), ".omp", "omp-pet-companion.json");
/** How long a companion line stays on screen. */
const SAY_MS = 8000;
/** Wait after a task completes before speaking, so the completion jump plays first. */
const SAY_AFTER_COMPLETION_MS = 4000;
/** An idle gap this long ends a work streak (for break reminders). */
const BREAK_GAP_MS = 15 * 60_000;
const DEFAULT_BREAK_MINUTES = 90;
const DEFAULT_TIME_ZONE = "Asia/Shanghai";
const SUMMARY_FROM_MINUTE = 18 * 60;
const SUMMARY_MIN_TASKS = 3;
const LATE_FROM_MINUTE = 23 * 60 + 30;
const LATE_UNTIL_MINUTE = 5 * 60;
const LATE_REPEAT_MS = 60 * 60_000;
const COMPANION_TICK_MS = 60_000;
/** Seasonal outfit: base pet, outfit pet, and the local dates (MM-DD, inclusive) it is worn. */
const SEASONAL = { base: "psyduck", outfit: "psyduck-xmas", from: "12-20", to: "12-26" } as const;
const SEASONAL_CHECK_MS = 10 * 60_000;
const DEFAULT_FOCUS_MINUTES = 25;
const FOCUS_BREAK_MINUTES = 5;
const FOCUS_MIN_MINUTES = 1;
const FOCUS_MAX_MINUTES = 120;

function focusMinuteMs(): number {
  const v = Number(process.env.OMP_PET_FOCUS_MINUTE_MS);
  return Number.isFinite(v) && v >= 10 && v <= 60_000 ? v : 60_000;
}

function validFocusMinutes(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const s = typeof value === "string" ? value.trim() : String(value);
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= FOCUS_MIN_MINUTES && n <= FOCUS_MAX_MINUTES ? n : null;
}

interface FocusState {
  phase: "focus" | "break";
  startedAt: number;
  endsAt: number;
  plannedMinutes: number;
  breakMinutes: number;
}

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
  /** Companion lines: greetings, break reminders, late-night nudges, daily summary. Default on. */
  companion: boolean;
  /** Remind to take a break after this many minutes of continuous work; 0 turns it off. */
  breakMinutes: number;
  /** IANA time zone used for greetings and the daily summary. */
  timeZone: string;
  /** Wear seasonal outfits (Christmas hat from Dec 20 to Dec 26). Default on. */
  seasonal: boolean;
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

/** Plain-language phrases for tool names, shown as the bubble's status line. */
const TOOL_PHRASES: Record<string, string> = {
  read: "在读文件",
  edit: "在改代码",
  write: "在写文件",
  grep: "在搜代码",
  glob: "在找文件",
  find: "在找文件",
  ls: "在看目录",
  lsp: "在查代码结构",
  notebook: "在改 Notebook",
  inspect_image: "在看图片",
  browser: "在用浏览器",
  computer: "在操作桌面",
  task: "派子代理去干活",
  wait: "在等子代理回来",
  await: "在等子代理回来",
  todo: "在列计划",
  web_search: "在网上查资料",
  fetch: "在看网页",
  web_fetch: "在看网页",
  ask: "在等你回答",
};

/** Guess what a shell command is doing, so the bubble says "在跑测试" instead of "已运行命令". */
function describeCommand(command: string): string {
  const c = command.toLowerCase();
  if (/\b(pytest|jest|vitest|mocha|unittest|selftest|ctest)\b|\b(go|cargo|npm|pnpm|yarn|bun|deno) (run )?test\b/.test(c)) return "在跑测试";
  if (/\b(npm|pnpm|yarn|bun|pip3?|uv|conda|mamba|apt(-get)?|brew) (install|add|i|sync)\b/.test(c)) return "在装依赖";
  if (/\b(make|cmake|tsc|webpack|ninja)\b|\b(cargo|go|npm|pnpm|yarn|vite|bun) (run )?build\b/.test(c)) return "在构建";
  if (/\bgit (commit|push|pull|merge|rebase|checkout|switch|clone|fetch|cherry-pick|stash)\b/.test(c)) return "在弄 Git";
  if (/\bgit (status|diff|log|show|blame)\b/.test(c)) return "在看改动";
  if (/\b(nvidia-smi|squeue|sbatch|srun|scancel|qsub|qstat)\b/.test(c)) return "在看集群任务";
  if (/\b(docker|podman|kubectl)\b/.test(c)) return "在弄容器";
  if (/\b(curl|wget|ssh|scp|rsync)\b/.test(c)) return "在连网络";
  if (/\b(sleep|wait|tail -f)\b/.test(c)) return "在等命令跑完";
  if (/\b(ls|cat|head|tail|find|grep|rg|wc|tree|du|df)\b/.test(c)) return "在翻文件";
  if (/\b(python3?|node|bun|bash|sh|ruby|perl|rscript|julia)\s+\S+/.test(c)) return "在跑脚本";
  return "在跑命令";
}

/** Plain-language status line for a tool call. */
export function describeTool(toolName: unknown, argsValue?: unknown): string {
  const name = typeof toolName === "string" ? toolName.trim() : "";
  const lower = name.toLowerCase();
  if (isCommandTool(lower)) {
    const args = record(argsValue);
    const command = typeof args?.command === "string" ? args.command : typeof args?.cmd === "string" ? args.cmd : "";
    if (lower === "python" && !command) return "在跑 Python";
    return command ? describeCommand(command) : "在跑命令";
  }
  if (TOOL_PHRASES[lower]) return TOOL_PHRASES[lower];
  const safe = oneLine(name, 28);
  return safe ? `在用 ${safe}` : "在干活";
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
    detail: describeTool(toolName, args),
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
      title: label && !isCommandTool(job.type) ? redactSecrets(label) : isCommandTool(job.type) ? "后台命令" : "后台任务",
      startedAt: Number.isFinite(job.startTime) ? job.startTime : Date.now(),
    };
  });
}

function messageActivity(value: unknown): { title?: string; detail?: string; summary?: boolean; pin?: boolean } {
  const source = record(value);
  if (source?.role !== "assistant" || !Array.isArray(source.content)) return {};
  let title: string | null = null;
  let detail: string | null = null;
  let summary = false;
  let pin = false;
  for (const raw of source.content) {
    const block = record(raw);
    if (block?.type === "toolCall") {
      const args = record(block.arguments);
      title = oneLine(args?.i, TITLE_LIMIT) ?? title;
      detail = describeTool(block.name ?? block.toolName, args);
      summary = false;
      pin = true;
    } else if (block?.type === "thinking" && typeof block.thinking === "string") {
      const clean = oneLine(block.thinking.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, ""), DETAIL_LIMIT);
      if (clean) {
        detail = redactSecrets(clean);
        summary = true;
        pin = false;
      }
    }
  }
  return { ...(title ? { title: redactSecrets(title) } : {}), ...(detail ? { detail } : {}), ...(summary ? { summary: true } : {}), ...(pin ? { pin: true } : {}) };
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

  update(title?: string, detail?: string, summary = false, pin = false): boolean {
    const previous = `${this.title}\n${this.detail}\n${this.commandDetail}`;
    if (summary) this.commandDetail = null;
    else if (pin && detail) this.commandDetail = detail;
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

interface DayStats {
  date: string;
  tasks: number;
  workMs: number;
  longestMs: number;
  failures: number;
  focusMs?: number;
}

interface CompanionState {
  /** Year the seasonal outfit was put on automatically, and the pet it replaced. */
  seasonalYear?: string;
  seasonalFrom?: string;
  today: DayStats;
  yesterday?: DayStats;
  greetedOn?: string;
  summaryOn?: string;
  lateAt?: number;
  breakAt?: number;
  streakStart?: number;
  lastActiveAt?: number;
}

function emptyDay(date: string): DayStats {
  return { date, tasks: 0, workMs: 0, longestMs: 0, failures: 0, focusMs: 0 };
}

/** Local calendar date and minute of day in the configured time zone. */
export function localClock(now: number, timeZone: string): { date: string; minute: number; hhmm: string } {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
  } catch {
    return localClock(now, DEFAULT_TIME_ZONE);
  }
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? "00";
  const hour = Number(get("hour")) % 24;
  const minute = Number(get("minute"));
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    minute: hour * 60 + minute,
    hhmm: `${hour}:${String(minute).padStart(2, "0")}`,
  };
}

/** "1 小时 40 分", "23 分钟", "不到 1 分钟". */
export function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "不到 1 分钟";
  if (minutes < 60) return `${minutes} 分钟`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)] as T;
}

function greeting(minute: number): string {
  if (minute < 5 * 60) return "这么晚还来干活呀";
  if (minute < 11 * 60) return "早呀！今天第一次见面";
  if (minute < 14 * 60) return "中午好！今天第一次见面";
  if (minute < 18 * 60) return "下午好！今天第一次见面";
  return "晚上好！今天第一次见面";
}

/**
 * Companion behaviour that lives entirely in the extension: greetings, break reminders,
 * late-night nudges and a daily summary. State is shared through a small JSON file so
 * several omp sessions on the same host greet and summarise only once.
 */
class Companion {
  #op: Promise<unknown> = Promise.resolve();
  #pendingFailures = 0;
  #lastTick = 0;
  #timer: NodeJS.Timeout | null = null;

  readonly speak: (title: string, detail: string | null, animation?: string) => Promise<boolean>;
  readonly config: () => RemoteConfig;
  readonly isFocusing: () => boolean;

  constructor(
    speak: (title: string, detail: string | null, animation?: string) => Promise<boolean>,
    config: () => RemoteConfig,
    isFocusing: () => boolean = () => false,
  ) {
    this.speak = speak;
    this.config = config;
    this.isFocusing = isFocusing;
  }

  async recordFocus(durationMs: number, now = Date.now()): Promise<void> {
    if (durationMs <= 0) return;
    await this.#update(state => {
      state.today.focusMs = (state.today.focusMs ?? 0) + durationMs;
    }, now);
  }

  /** Called for every omp event the bridge sees. */
  observe(type: string, turnStartedAt: number, _failureStreak: number, now = Date.now()): void {
    if (type === "tool.failed") {
      this.#pendingFailures += 1;
    } else if (type === "agent.started") {
      void this.#update(state => {
        if (!state.streakStart || !state.lastActiveAt || now - state.lastActiveAt > BREAK_GAP_MS) state.streakStart = now;
        state.lastActiveAt = now;
      }, now);
    } else if (type === "agent.completed") {
      const duration = turnStartedAt > 0 ? Math.max(0, now - turnStartedAt) : 0;
      const failures = this.#pendingFailures;
      this.#pendingFailures = 0;
      void this.#update(state => {
        state.today.tasks += 1;
        state.today.workMs += duration;
        state.today.longestMs = Math.max(state.today.longestMs, duration);
        state.today.failures += failures;
        state.lastActiveAt = now;
      }, now);
      this.#later(() => this.check("completed"), SAY_AFTER_COMPLETION_MS);
    }
  }

  /** Heartbeat hook while this session is idle; only the daily summary can fire here. */
  tick(now = Date.now()): void {
    if (now - this.#lastTick < COMPANION_TICK_MS) return;
    this.#lastTick = now;
    void this.check("tick", now);
  }

  /** Greet once per day, shortly after a session connects. */
  greetSoon(delayMs = 1500): void {
    this.#later(() => this.check("session"), delayMs);
  }

  stop(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  async stats(now = Date.now()): Promise<CompanionState> {
    return this.#update(() => undefined, now);
  }

  /** Read-modify-write of the shared state file; the callback's return value is passed through. */
  async mutate<T>(fn: (state: CompanionState) => T, now = Date.now()): Promise<T> {
    let result!: T;
    await this.#update(state => {
      result = fn(state);
    }, now);
    return result;
  }

  /** Decide whether to say something now; at most one line per call. */
  async check(reason: "session" | "completed" | "tick", now = Date.now()): Promise<string | null> {
    const cfg = this.config();
    if (!cfg.companion) return null;
    const clock = localClock(now, cfg.timeZone);
    // claim() re-checks eligibility on the freshly read shared file and marks the line as said.
    let line: { title: string; detail: string | null; animation?: string; claim: (s: CompanionState) => boolean; undo: (s: CompanionState) => void } | null = null;
    const state = await this.stats(now);

    if (reason === "session" && state.greetedOn !== clock.date) {
      const y = state.yesterday;
      line = {
        title: greeting(clock.minute),
        detail: y && y.tasks > 0 ? `昨天一起完成了 ${y.tasks} 个任务` : pick(["今天也一起加油", "有我在，放心干", "嘎～准备好了"]),
        animation: "waving",
        claim: s => s.greetedOn !== clock.date && ((s.greetedOn = clock.date), true),
        undo: s => delete s.greetedOn,
      };
    } else if (reason === "completed") {
      const late = clock.minute >= LATE_FROM_MINUTE || clock.minute < LATE_UNTIL_MINUTE;
      const breakMs = cfg.breakMinutes * 60_000;
      if (late && (!state.lateAt || now - state.lateAt >= LATE_REPEAT_MS)) {
        line = {
          title: `已经 ${clock.hhmm} 了，早点休息吧`,
          detail: pick(["剩下的明天再说～", "头都要痛了……", "睡饱了脑子才转得动"]),
          animation: "failed",
          claim: s => (!s.lateAt || now - s.lateAt >= LATE_REPEAT_MS) && ((s.lateAt = now), true),
          undo: s => delete s.lateAt,
        };
      } else if (
        !this.isFocusing() &&
        breakMs > 0 &&
        state.streakStart &&
        now - state.streakStart >= breakMs &&
        (!state.breakAt || now - state.breakAt >= breakMs)
      ) {
        line = {
          title: `已经连着干了 ${formatDuration(now - state.streakStart)}`,
          detail: pick(["起来走走、喝口水吧", "伸个懒腰再继续？", "眼睛也要休息一下哦"]),
          animation: "waving",
          claim: s => {
            if (s.breakAt && now - s.breakAt < breakMs) return false;
            s.breakAt = now;
            s.streakStart = now;
            return true;
          },
          undo: s => {
            delete s.breakAt;
            s.streakStart = state.streakStart;
          },
        };
      }
    }
    if (
      !line &&
      reason !== "session" &&
      clock.minute >= SUMMARY_FROM_MINUTE &&
      state.summaryOn !== clock.date &&
      state.today.tasks >= SUMMARY_MIN_TASKS
    ) {
      const t = state.today;
      const parts = [`完成 ${t.tasks} 个任务`, `一起干活 ${formatDuration(t.workMs)}`, `最长一次 ${formatDuration(t.longestMs)}`];
      if ((t.focusMs ?? 0) >= 60_000) parts.push(`专注 ${formatDuration(t.focusMs ?? 0)}`);
      if (t.failures > 0) parts.push(`翻车 ${t.failures} 次`);
      line = {
        title: "今天辛苦啦",
        detail: parts.join(" · "),
        animation: "jumping",
        claim: s => s.summaryOn !== clock.date && ((s.summaryOn = clock.date), true),
        undo: s => delete s.summaryOn,
      };
    }
    if (!line) return null;
    const chosen = line;
    // Claim the line in the shared file first so parallel sessions do not repeat it.
    let claimed = false;
    await this.#update(s => {
      claimed = chosen.claim(s);
    }, now);
    if (!claimed) return null;
    const ok = await this.speak(chosen.title, chosen.detail, chosen.animation);
    if (!ok) {
      // Not shown (busy or disconnected): undo the claim so it can fire later.
      await this.#update(s => chosen.undo(s), now);
      return null;
    }
    return chosen.title;
  }

  #later(fn: () => unknown, ms: number): void {
    const timer = setTimeout(() => void fn(), ms);
    timer.unref?.();
  }

  /** Serialised read-modify-write of the shared state file. */
  #update(mutate: (state: CompanionState) => void, now: number): Promise<CompanionState> {
    const run = async () => {
      const date = localClock(now, this.config().timeZone).date;
      let state: CompanionState = { today: emptyDay(date) };
      try {
        const parsed = JSON.parse(await readFile(COMPANION_PATH, "utf8")) as CompanionState;
        if (parsed && typeof parsed === "object" && parsed.today && typeof parsed.today.date === "string") state = parsed;
      } catch {
        // First run or unreadable file: start fresh.
      }
      if (state.today.date !== date) {
        state.yesterday = state.today;
        state.today = emptyDay(date);
      }
      mutate(state);
      try {
        await mkdir(dirname(COMPANION_PATH), { recursive: true });
        await writeFile(COMPANION_PATH, `${JSON.stringify(state)}\n`, "utf8");
      } catch {
        // Companion state is best effort.
      }
      return state;
    };
    const next = this.#op.then(run, run);
    this.#op = next.catch(() => undefined);
    return next;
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
    companion: fileCfg.companion !== false,
    breakMinutes: validBreakMinutes(fileCfg.breakMinutes) ?? DEFAULT_BREAK_MINUTES,
    timeZone: validTimeZone(fileCfg.timeZone) ?? DEFAULT_TIME_ZONE,
    seasonal: fileCfg.seasonal !== false,
  };
}

function validBreakMinutes(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 600 ? Math.round(n) : null;
}

function validTimeZone(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value.trim() });
    return value.trim();
  } catch {
    return null;
  }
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
  #config: RemoteConfig = {
    url: DEFAULT_RELAY_URL,
    token: "",
    enabled: true,
    reactions: true,
    companion: true,
    breakMinutes: DEFAULT_BREAK_MINUTES,
    timeZone: DEFAULT_TIME_ZONE,
    seasonal: true,
  };
  #seasonalCheckedAt = 0;
  #companion = new Companion(
    (title, detail, animation) => this.say(title, detail, animation),
    () => this.#config,
    () => this.#focus !== null,
  );
  readonly #companionInstance = `companion-${randomUUID().slice(0, 8)}`;
  #sayTimer: NodeJS.Timeout | null = null;
  #focus: FocusState | null = null;
  #focusKeepalive: NodeJS.Timeout | null = null;
  #focusEndTimer: NodeJS.Timeout | null = null;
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
      companion: patch.companion !== undefined ? patch.companion : current.companion,
      breakMinutes: patch.breakMinutes !== undefined ? patch.breakMinutes : current.breakMinutes,
      timeZone: patch.timeZone !== undefined ? patch.timeZone : current.timeZone,
      seasonal: patch.seasonal !== undefined ? patch.seasonal : current.seasonal,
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
    const failedTool = type === "tool.failed" ? this.#live.tools.get(String(payload?.toolCallId ?? "unknown")) : undefined;
    this.#live.apply(type, payload);
    this.#react(type, turnStartedAt);
    this.#companion.observe(type, turnStartedAt, this.#live.failureStreak);
    if (!this.#config.enabled || !this.#config.token) return;
    if (type === "tool.started" && payload) {
      payload = { ...payload, detail: this.#live.withProgress(typeof payload.detail === "string" ? payload.detail : null) };
    }
    if (type === "tool.failed") {
      // The runtime shows this title as the failure bubble's detail line.
      const what = typeof failedTool?.title === "string" && failedTool.title !== "正在执行工具" ? failedTool.title : describeTool(payload?.toolName);
      const streak = this.#live.failureStreak;
      const title = oneLine(streak >= FAILURE_STREAK_REACTION ? `头好痛…连续失败 ${streak} 次 · ${what}` : what, TITLE_LIMIT);
      if (title) payload = { ...payload, title };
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

  activity(ctx: ExtensionContext, update: { title?: string; detail?: string; summary?: boolean; pin?: boolean }): void {
    this.rememberContext(ctx);
    if (this.#live.update(update.title, update.detail, update.summary, update.pin)) {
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

  async #play(animation: string, force = false): Promise<void> {
    const cfg = this.#config;
    if (!this.#connected || !cfg.enabled || (!cfg.reactions && !force) || !cfg.token) return;
    try {
      await this.request("/v1/control", { method: "POST", body: JSON.stringify({ action: "play", animation }) }, cfg);
    } catch {
      // Reactions are cosmetic; the heartbeat handles reconnects.
    }
  }

  /**
   * Put the seasonal outfit on once per season (only if the base pet is showing and the
   * outfit pack is installed), and take it off again after the season if we put it on.
   * A pet the user picks by hand is never overridden.
   */
  async seasonal(force = false, now = Date.now()): Promise<string | null> {
    const cfg = this.#config;
    if (!this.#connected || !cfg.enabled || !cfg.token || !cfg.seasonal) return null;
    if (!force && now - this.#seasonalCheckedAt < SEASONAL_CHECK_MS) return null;
    this.#seasonalCheckedAt = now;
    const clock = localClock(now, cfg.timeZone);
    const mmdd = clock.date.slice(5);
    const year = clock.date.slice(0, 4);
    const inSeason = mmdd >= SEASONAL.from && mmdd <= SEASONAL.to;
    let status: RuntimeStatus | undefined;
    try {
      status = (await this.request<RuntimeStatus>("/v1/status", { method: "GET" }, cfg)).data;
    } catch {
      return null;
    }
    if (!status) return null;
    const selected = status.selectedPetId;
    const installed = (status.pets ?? []).some(p => p.id === SEASONAL.outfit);
    const select = async (petId: string) => {
      await this.request("/v1/control", { method: "POST", body: JSON.stringify({ action: "select", petId }) }, cfg);
    };
    if (inSeason && installed && selected === SEASONAL.base) {
      const claim = await this.#companion.mutate(s => {
        if (s.seasonalYear === year) return false;
        s.seasonalYear = year;
        s.seasonalFrom = SEASONAL.base;
        return true;
      }, now);
      if (!claim) return null;
      try {
        await select(SEASONAL.outfit);
      } catch {
        await this.#companion.mutate(s => {
          delete s.seasonalYear;
          delete s.seasonalFrom;
        }, now);
        return null;
      }
      if (cfg.companion) void this.say("圣诞快乐！", "换上圣诞帽啦，陪你到 12 月 26 日", "jumping");
      return SEASONAL.outfit;
    }
    if (!inSeason && selected === SEASONAL.outfit) {
      const from = await this.#companion.mutate(s => {
        const f = s.seasonalFrom;
        delete s.seasonalFrom;
        return f;
      }, now);
      if (!from) return null;
      try {
        await select(from);
      } catch {
        return null;
      }
      return from;
    }
    return null;
  }

  get companion(): Companion {
    return this.#companion;
  }

  /**
   * Show a short companion line in the main bubble. It is sent as a tool call from a
   * separate "companion" client, so it never replaces a real session's state; saying
   * goodbye from that client removes the bubble again. Only speaks when no omp session
   * is working or waiting for approval.
   */
  async say(title: string, detail: string | null, animation?: string, force = false): Promise<boolean> {
    const cfg = this.#config;
    if (!this.#connected || !cfg.enabled || !cfg.token) return false;
    if (!force && this.#live.active) return false;
    try {
      const status = await this.request<RuntimeStatus>("/v1/status", { method: "GET" }, cfg);
      const d = status.data;
      if (!force && d && ((d.activeAgents ?? 0) > 0 || (d.pendingApprovals ?? 0) > 0 || d.visible === false)) return false;
      const now = Date.now();
      await this.request(
        "/v1/events",
        {
          method: "POST",
          body: JSON.stringify({
            protocolVersion: PROTOCOL_VERSION,
            events: [
              this.#companionEvent("tool.started", {
                toolCallId: "say",
                toolName: "companion",
                title: oneLine(title, TITLE_LIMIT) ?? "嘎？",
                ...(detail ? { detail: oneLine(detail) } : {}),
                startedAt: now,
              }),
            ],
          }),
        },
        cfg,
      );
    } catch {
      return false;
    }
    if (animation) void this.#play(animation, true);
    if (this.#sayTimer) clearTimeout(this.#sayTimer);
    this.#sayTimer = setTimeout(() => void this.#unsay(), SAY_MS);
    this.#sayTimer.unref?.();
    return true;
  }

  async #unsay(): Promise<void> {
    if (this.#sayTimer) {
      clearTimeout(this.#sayTimer);
      this.#sayTimer = null;
    }
    if (!this.#config.token) return;
    try {
      await this.request("/v1/events", {
        method: "POST",
        body: JSON.stringify({ protocolVersion: PROTOCOL_VERSION, events: [this.#companionEvent("client.goodbye")] }),
      });
    } catch {
      // The runtime drops silent clients after its timeout anyway.
    }
  }

  #companionEvent(type: string, payload?: Record<string, unknown>, sessionId = "companion"): PetEventEnvelope {
    return {
      protocolVersion: PROTOCOL_VERSION,
      source: EVENT_SOURCE,
      timestamp: Date.now(),
      instanceId: this.#companionInstance,
      sessionId,
      sequence: ++this.#sequence,
      type,
      ...(payload ? { payload } : {}),
    };
  }

  focusStatus(): { phase: "focus" | "break"; remainingMinutes: number; plannedMinutes: number } | null {
    if (!this.#focus) return null;
    return {
      phase: this.#focus.phase,
      remainingMinutes: this.#focusRemainingMinutes(this.#focus),
      plannedMinutes: this.#focus.plannedMinutes,
    };
  }

  #focusRemainingMinutes(f: FocusState, now = Date.now()): number {
    const unit = focusMinuteMs();
    const remMs = Math.max(0, f.endsAt - now);
    // Round up, so a fresh 25-minute focus reads "还剩 25 分" rather than 24.
    return Math.max(1, Math.ceil(remMs / unit));
  }

  #focusTitle(f: FocusState, now = Date.now()): string {
    const rem = this.#focusRemainingMinutes(f, now);
    return f.phase === "focus" ? `🍅 专注中 · 还剩 ${rem} 分` : `☕ 休息中 · 还剩 ${rem} 分`;
  }

  #clearFocusTimers(): void {
    if (this.#focusKeepalive) {
      clearInterval(this.#focusKeepalive);
      this.#focusKeepalive = null;
    }
    if (this.#focusEndTimer) {
      clearTimeout(this.#focusEndTimer);
      this.#focusEndTimer = null;
    }
  }

  async #sendFocusEvents(events: PetEventEnvelope[]): Promise<boolean> {
    const cfg = this.#config;
    if (!cfg.enabled || !cfg.token) return false;
    try {
      await this.request(
        "/v1/events",
        {
          method: "POST",
          body: JSON.stringify({ protocolVersion: PROTOCOL_VERSION, events }),
        },
        cfg,
      );
      return true;
    } catch {
      return false;
    }
  }

  async #pushFocusJob(): Promise<boolean> {
    const f = this.#focus;
    if (!f) return false;
    const job = {
      id: "focus",
      type: "focus",
      title: this.#focusTitle(f),
      startedAt: f.startedAt,
    };
    return this.#sendFocusEvents([this.#companionEvent("background.snapshot", { jobs: [job] }, "focus")]);
  }

  async #goodbyeFocus(): Promise<void> {
    await this.#sendFocusEvents([
      this.#companionEvent("background.snapshot", { jobs: [] }, "focus"),
      this.#companionEvent("client.goodbye", undefined, "focus"),
    ]);
  }

  #scheduleFocusPhase(f: FocusState, onDone: () => Promise<void>): void {
    this.#clearFocusTimers();
    const unit = focusMinuteMs();
    const durationMs = Math.max(10, f.endsAt - Date.now());
    const keepMs = Math.min(HEARTBEAT_MS, Math.max(40, Math.floor(unit / 2)));
    this.#focusKeepalive = setInterval(() => {
      void this.#pushFocusJob();
    }, keepMs);
    this.#focusKeepalive.unref?.();
    this.#focusEndTimer = setTimeout(() => {
      void onDone();
    }, durationMs);
    this.#focusEndTimer.unref?.();
  }

  async startFocus(minutes = DEFAULT_FOCUS_MINUTES, breakMinutes = FOCUS_BREAK_MINUTES): Promise<boolean> {
    await this.getConfig(true);
    if (!this.#config.enabled || !this.#config.token) return false;
    this.#clearFocusTimers();
    const unit = focusMinuteMs();
    const now = Date.now();
    this.#focus = {
      phase: "focus",
      startedAt: now,
      endsAt: now + minutes * unit,
      plannedMinutes: minutes,
      breakMinutes,
    };
    const ok = await this.#pushFocusJob();
    if (!ok) {
      this.#focus = null;
      return false;
    }
    this.#scheduleFocusPhase(this.#focus, () => this.#onFocusComplete());
    return true;
  }

  async #onFocusComplete(): Promise<void> {
    const prev = this.#focus;
    if (!prev || prev.phase !== "focus") return;
    this.#clearFocusTimers();
    this.#focus = null;
    await this.#goodbyeFocus();
    await this.#companion.recordFocus(prev.plannedMinutes * 60_000);
    await this.say(`专注 ${prev.plannedMinutes} 分钟完成！`, `休息 ${prev.breakMinutes} 分钟吧`, "jumping", true);
    const unit = focusMinuteMs();
    const now = Date.now();
    this.#focus = {
      phase: "break",
      startedAt: now,
      endsAt: now + prev.breakMinutes * unit,
      plannedMinutes: prev.plannedMinutes,
      breakMinutes: prev.breakMinutes,
    };
    await this.#pushFocusJob();
    this.#scheduleFocusPhase(this.#focus, () => this.#onBreakComplete());
  }

  async #onBreakComplete(): Promise<void> {
    const prev = this.#focus;
    if (!prev || prev.phase !== "break") return;
    this.#clearFocusTimers();
    this.#focus = null;
    await this.#goodbyeFocus();
    await this.say("休息结束～", null, "waving", true);
  }

  async stopFocus(): Promise<boolean> {
    if (!this.#focus) return false;
    this.#clearFocusTimers();
    this.#focus = null;
    await this.#goodbyeFocus();
    return true;
  }

  async disconnect(ctx?: ExtensionContext): Promise<void> {
    const current = ctx ?? this.#lastContext;
    this.#stopHeartbeat();
    this.#clearApprovalNudge();
    this.#companion.stop();
    if (this.#focus) await this.stopFocus();
    if (this.#sayTimer) await this.#unsay();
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
        this.#companion.greetSoon();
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
      if (!this.#live.active) {
        this.#companion.tick();
        void this.seasonal();
      }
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
    "  /pet companion on|off     开启 / 关闭陪伴（早安晚安、久坐提醒、深夜提醒、今日小结）",
    "  /pet break <分钟>         连续干活多久提醒休息（默认 90，0 为关闭）",
    "  /pet tz <时区>            问候与小结用的时区（默认 Asia/Shanghai）",
    "  /pet today                查看今天一起完成的任务统计",
    "  /pet focus [分钟|stop]    番茄专注计时（默认 25 分钟，完成后自动 5 分钟休息）",
    "  /pet seasonal on|off      节日换装（12/20 到 12/26 自动戴圣诞帽，也可 /pet use psyduck-xmas）",
    "  /pet say <一句话>         让桌宠说一句话（测试用）",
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

          case "companion": {
            if (rest !== "on" && rest !== "off") {
              const cfg = await bridge.getConfig(true);
              notify(ctx, `陪伴功能当前${cfg.companion ? "已开启" : "已关闭"}，用法: /pet companion on|off`, "info");
              return;
            }
            await bridge.updateConfig({ companion: rest === "on" });
            notify(ctx, rest === "on" ? "已开启陪伴功能" : "已关闭陪伴功能", "info");
            return;
          }

          case "break": {
            const minutes = validBreakMinutes(rest);
            if (minutes === null) {
              const cfg = await bridge.getConfig(true);
              notify(ctx, `当前${cfg.breakMinutes > 0 ? `连续干活 ${cfg.breakMinutes} 分钟提醒休息` : "已关闭休息提醒"}，用法: /pet break <分钟>（0 为关闭）`, "info");
              return;
            }
            await bridge.updateConfig({ breakMinutes: minutes });
            notify(ctx, minutes > 0 ? `连续干活 ${minutes} 分钟后提醒休息` : "已关闭休息提醒", "info");
            return;
          }

          case "tz": {
            const zone = validTimeZone(rest);
            if (!zone) {
              const cfg = await bridge.getConfig(true);
              notify(ctx, `当前时区: ${cfg.timeZone}，用法: /pet tz Asia/Shanghai`, rest ? "warning" : "info");
              return;
            }
            await bridge.updateConfig({ timeZone: zone });
            notify(ctx, `时区已设为 ${zone}，现在是 ${localClock(Date.now(), zone).hhmm}`, "info");
            return;
          }

          case "seasonal": {
            if (rest !== "on" && rest !== "off") {
              const cfg = await bridge.getConfig(true);
              notify(ctx, `节日换装当前${cfg.seasonal ? "已开启" : "已关闭"}（圣诞帽 12/20 到 12/26），用法: /pet seasonal on|off`, "info");
              return;
            }
            await bridge.updateConfig({ seasonal: rest === "on" });
            notify(ctx, rest === "on" ? "已开启节日换装" : "已关闭节日换装（可用 /pet use psyduck 换回）", "info");
            return;
          }

          case "today": {
            const state = await bridge.companion.stats();
            const t = state.today;
            const focusPart = (t.focusMs ?? 0) > 0 ? ` · 专注 ${formatDuration(t.focusMs ?? 0)}` : "";
            notify(
              ctx,
              `今天（${t.date}）：完成 ${t.tasks} 个任务 · 一起干活 ${formatDuration(t.workMs)} · 最长一次 ${formatDuration(t.longestMs)}${focusPart} · 失败 ${t.failures} 步`,
              "info",
            );
            return;
          }

          case "focus": {
            const arg = rest.toLowerCase();
            if (arg === "stop") {
              const stopped = await bridge.stopFocus();
              notify(ctx, stopped ? "已结束番茄专注" : "当前没有正在进行的专注计时", "info");
              return;
            }
            if (!arg) {
              const st = bridge.focusStatus();
              if (st) {
                const label = st.phase === "focus" ? `🍅 专注中 · 还剩 ${st.remainingMinutes} 分` : `☕ 休息中 · 还剩 ${st.remainingMinutes} 分`;
                notify(ctx, `${label}（运行 /pet focus stop 可提前结束）`, "info");
              } else {
                notify(ctx, "用法: /pet focus <分钟>（默认 25，可填 5–120，如 /pet focus 25 或 /pet focus start）或 /pet focus stop", "info");
              }
              return;
            }
            const minutes = arg === "start" ? DEFAULT_FOCUS_MINUTES : validFocusMinutes(arg);
            if (minutes === null) {
              notify(ctx, "分钟数需为 1–120 的整数（推荐 5–120），用法: /pet focus 25 或 /pet focus stop", "warning");
              return;
            }
            const ok = await bridge.startFocus(minutes, FOCUS_BREAK_MINUTES);
            notify(
              ctx,
              ok ? `🍅 开始专注 ${minutes} 分钟！完成后提醒休息 ${FOCUS_BREAK_MINUTES} 分钟` : "无法连接桌宠中继，请先确认 /pet doctor 正常",
              ok ? "info" : "warning",
            );
            return;
          }

          case "say": {
            await bridge.getConfig(true);
            const ok = await bridge.say(rest || "嘎？", rest ? null : "我在这儿呢", "waving", true);
            notify(ctx, ok ? "桌宠说完了" : "没说出来：请先确认 /pet doctor 能连上", ok ? "info" : "warning");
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
    if (await bridge.connect(ctx, false)) {
      bridge.companion.greetSoon();
      void bridge.seasonal(true);
    }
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
