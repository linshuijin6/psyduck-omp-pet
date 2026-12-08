// @bun
// src/activity.ts
var TITLE_LIMIT = 80;
var DETAIL_LIMIT = 220;
function record(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}
function oneLine(value, max = DETAIL_LIMIT) {
  if (typeof value !== "string")
    return null;
  const normalized = value.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  if (!normalized)
    return null;
  const characters = [...normalized];
  return characters.length > max ? `${characters.slice(0, max - 1).join("")}\u2026` : normalized;
}
function redactCommand(value) {
  const line = oneLine(value, DETAIL_LIMIT);
  if (!line)
    return null;
  return line.replace(/\b(authorization:\s*bearer)\s+\S+/gi, "$1 ***").replace(/\b(password|passwd|token|secret|api[_-]?key)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s;]+)/gi, "$1=***").replace(/(https?:\/\/[^\s:/@]+:)[^\s@]+@/gi, "$1***@");
}
function isCommandTool(name) {
  return ["bash", "shell", "exec", "exec_command", "powershell", "eval", "python"].includes(name.toLowerCase());
}
function toolActivity(toolName, argsValue, intent) {
  const args = record(argsValue);
  intent = intent ?? (typeof args?.i === "string" ? args.i : undefined);
  return {
    ...oneLine(intent, TITLE_LIMIT) ? { title: oneLine(intent, TITLE_LIMIT) } : {},
    detail: "\u5DF2\u8FD0\u884C\u547D\u4EE4",
    startedAt: Date.now(),
    background: args?.async === true || args?.background === true,
    command: true
  };
}
function backgroundJobPayload(snapshot) {
  return (snapshot?.running ?? []).map((job) => ({
    id: oneLine(job.id, 80) ?? "job",
    type: oneLine(job.type, 24) ?? "task",
    title: isCommandTool(job.type) ? "\u5DF2\u8FD0\u884C\u547D\u4EE4" : redactCommand(job.label) ?? "\u540E\u53F0\u4EFB\u52A1",
    startedAt: Number.isFinite(job.startTime) ? job.startTime : Date.now()
  }));
}
function latestText(value, fromStart = false) {
  if (typeof value !== "string")
    return null;
  const clean = value.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "").replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  const redacted = redactCommandFull(clean);
  return redacted ? (fromStart ? [...redacted].slice(0, 220) : [...redacted].slice(-220)).join("") : null;
}
function redactCommandFull(value) {
  return value.replace(/\b(authorization:\s*bearer)\s+\S+/gi, "$1 ***").replace(/\b(password|passwd|token|secret|api[_-]?key)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s;]+)/gi, "$1=***").replace(/(https?:\/\/[^\s:/@]+:)[^\s@]+@/gi, "$1***@");
}
function messageActivity(value) {
  const source = record(value);
  if (source?.role !== "assistant" || !Array.isArray(source.content))
    return {};
  let title = null;
  let detail = null;
  let summary = false;
  for (const raw of source.content) {
    const block = record(raw);
    if (block?.type === "toolCall") {
      const args = record(block.arguments);
      title = oneLine(args?.i, TITLE_LIMIT) ?? title;
      detail = "\u5DF2\u8FD0\u884C\u547D\u4EE4";
      summary = false;
    } else if (block?.type === "thinking") {
      const thinking = latestText(block.thinking, true);
      if (thinking) {
        detail = thinking;
        summary = true;
      }
    }
  }
  return { ...title ? { title } : {}, ...detail ? { detail } : {}, ...summary ? { summary: true } : {} };
}

// src/live-activity.ts
class LiveActivity {
  active = false;
  completedAt = null;
  startedAt = 0;
  phase = "";
  title = "";
  detail = "";
  commandDetail = null;
  tools = new Map;
  approvals = new Map;
  apply(type, payload = {}, now = Date.now()) {
    const id = String(payload.toolCallId ?? "unknown");
    if (type === "agent.started") {
      this.commandDetail = null;
      this.completedAt = null;
      this.title = "";
      this.detail = "";
      this.active = true;
      this.startedAt = now;
      this.phase = "\u6B63\u5728\u5904\u7406\u4EFB\u52A1";
    }
    if (type === "agent.completed") {
      this.completedAt = now;
      this.active = false;
      this.phase = "";
      this.tools.clear();
      this.approvals.clear();
    }
    if (type === "tool.started") {
      this.commandDetail = payload.command === true && typeof payload.detail === "string" ? payload.detail : null;
      this.update(typeof payload.title === "string" ? payload.title : undefined, typeof payload.detail === "string" ? payload.detail : undefined);
      this.tools.set(id, { ...payload, title: this.title || "\u6B63\u5728\u6267\u884C\u5DE5\u5177", detail: this.detail || null, id, startedAt: payload.startedAt ?? now });
    }
    if (type === "tool.completed" || type === "tool.failed")
      this.tools.delete(id);
    if (type === "approval.requested")
      this.approvals.set(id, { ...payload, id, startedAt: now });
    if (type === "approval.resolved")
      this.approvals.delete(id);
    if (type === "retry.started")
      this.phase = "\u6B63\u5728\u91CD\u8BD5";
  }
  update(title, detail, summary = false) {
    const previous = `${this.title}
${this.detail}
${this.commandDetail}`;
    if (summary)
      this.commandDetail = null;
    else if (detail === "\u5DF2\u8FD0\u884C\u547D\u4EE4")
      this.commandDetail = detail;
    if (title)
      this.title = title;
    if (detail)
      this.detail = detail;
    for (const tool of this.tools.values()) {
      if (tool.command === true && !summary)
        continue;
      if (this.title)
        tool.title = this.title;
      if (this.detail)
        tool.detail = this.detail;
    }
    return previous !== `${this.title}
${this.detail}
${this.commandDetail}`;
  }
  snapshot(idle, now = Date.now()) {
    const active = !idle || this.phase === "\u6B63\u5728\u6574\u7406\u4E0A\u4E0B\u6587";
    if (!active) {
      this.tools.clear();
      this.approvals.clear();
    }
    if (active && !this.active)
      this.startedAt = now;
    this.active = active;
    if (active)
      this.completedAt = null;
    return {
      active,
      completedAt: this.completedAt,
      startedAt: this.startedAt || now,
      title: this.title || this.phase || "\u6B63\u5728\u5904\u7406\u4EFB\u52A1",
      detail: this.commandDetail ?? (this.detail || null),
      tools: [...this.tools.values()].slice(-64),
      approvals: [...this.approvals.values()].slice(-64)
    };
  }
}

// src/bridge.ts
import { spawn } from "child_process";
import { createHash, randomUUID } from "crypto";
import { access, readFile } from "fs/promises";

// ../core/src/codex-assets.ts
var STANDARD_ANIMATIONS = [
  { state: "idle", row: 0, frames: 6, frameDurationsMs: [1680, 660, 660, 840, 840, 1920], loop: true },
  { state: "running-right", row: 1, frames: 8, frameDurationsMs: [120, 120, 120, 120, 120, 120, 120, 220], loop: true },
  { state: "running-left", row: 2, frames: 8, frameDurationsMs: [120, 120, 120, 120, 120, 120, 120, 220], loop: true },
  { state: "waving", row: 3, frames: 4, frameDurationsMs: [140, 140, 140, 280], loop: true },
  { state: "jumping", row: 4, frames: 5, frameDurationsMs: [140, 140, 140, 140, 280], loop: true },
  { state: "failed", row: 5, frames: 8, frameDurationsMs: [140, 140, 140, 140, 140, 140, 140, 240], loop: true },
  { state: "waiting", row: 6, frames: 6, frameDurationsMs: [150, 150, 150, 150, 150, 260], loop: true },
  { state: "running", row: 7, frames: 6, frameDurationsMs: [120, 120, 120, 120, 120, 220], loop: true },
  { state: "review", row: 8, frames: 6, frameDurationsMs: [150, 150, 150, 150, 150, 280], loop: true }
];
var LOOK_DIRECTIONS = Array.from({ length: 16 }, (_, index) => ({
  degrees: index * 22.5,
  row: index < 8 ? 9 : 10,
  column: index % 8
}));
// ../core/src/command-parser.ts
function tokenizeCommandLine(input) {
  const tokens = [];
  let current = "";
  let quote = null;
  const source = input.trim();
  for (let index = 0;index < source.length; index += 1) {
    const character = source[index];
    if (character === "\\") {
      const next = source[index + 1];
      const escapesSyntax = next === "\\" || next === quote || !quote && !!next && /\s/.test(next);
      if (escapesSyntax && next) {
        current += next;
        index += 1;
      } else {
        current += "\\";
      }
      continue;
    }
    if (quote) {
      if (character === quote)
        quote = null;
      else
        current += character;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }
    if (/\s/.test(character)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += character;
  }
  if (quote)
    throw new Error("Unclosed quote in /pet command");
  if (current)
    tokens.push(current);
  return tokens;
}
function parsePetCommand(input) {
  const [name = "show", ...args] = tokenizeCommandLine(input);
  return { name: name.toLowerCase(), args };
}
// ../core/src/protocol.ts
var PET_PROTOCOL_VERSION = 1;
var PET_EVENT_SOURCE = "omp";
function isRuntimeDescriptor(value) {
  if (!value || typeof value !== "object")
    return false;
  const item = value;
  return item.protocolVersion === PET_PROTOCOL_VERSION && item.source === PET_EVENT_SOURCE && typeof item.pid === "number" && Number.isInteger(item.pid) && item.pid > 0 && typeof item.port === "number" && Number.isInteger(item.port) && item.port > 0 && item.port <= 65535 && typeof item.token === "string" && item.token.length >= 24 && typeof item.startedAt === "number";
}
function createPetEvent(input) {
  return {
    protocolVersion: PET_PROTOCOL_VERSION,
    source: PET_EVENT_SOURCE,
    timestamp: input.timestamp ?? Date.now(),
    instanceId: input.instanceId,
    sessionId: input.sessionId,
    sequence: input.sequence,
    type: input.type,
    ...input.payload ? { payload: input.payload } : {}
  };
}
// ../core/src/reducer.ts
class PetEventReducer {
  #clients = new Map;
  #clientTimeoutMs;
  #failedDurationMs;
  #reviewDurationMs;
  #runningCycleMs;
  #waitingCycleMs;
  #failedUntil = 0;
  #reviewUntil = 0;
  #runningUntil = 0;
  #waitingUntil = 0;
  #manual = null;
  #bubble = null;
  #bubbleOwnerKey = null;
  #eventsEnabled = true;
  #lastState = {
    animation: "idle",
    changedAt: 0,
    reason: "initial",
    bubble: null,
    backgroundBubbles: []
  };
  constructor(options = {}) {
    this.#clientTimeoutMs = options.clientTimeoutMs ?? 15000;
    this.#failedDurationMs = options.failedDurationMs ?? 3660;
    this.#reviewDurationMs = options.reviewDurationMs ?? 3090;
    this.#runningCycleMs = options.runningCycleMs ?? 2460;
    this.#waitingCycleMs = options.waitingCycleMs ?? 3030;
  }
  dismissCompletedBubble(bubbleId, now) {
    const current = this.state(now).bubble;
    if (current?.kind !== "completed" || current.id !== bubbleId)
      return false;
    const client = this.#bubbleOwnerKey ? this.#clients.get(this.#bubbleOwnerKey) : undefined;
    if (!client)
      return false;
    client.dismissedCompletedAt = client.completedAt;
    this.#bubble = null;
    this.#bubbleOwnerKey = null;
    return true;
  }
  setEventsEnabled(enabled) {
    this.#eventsEnabled = enabled;
    if (!enabled) {
      this.#failedUntil = 0;
      this.#reviewUntil = 0;
      this.#runningUntil = 0;
      this.#waitingUntil = 0;
      this.#bubble = null;
      for (const client of this.#clients.values()) {
        client.activeAgent = false;
        client.completedAt = undefined;
        client.activeTools.clear();
        client.backgroundJobs.clear();
        client.pendingApprovals.clear();
      }
    }
  }
  setManual(animation, now, durationMs) {
    const oneCycleMs = animation === "running" ? this.#runningCycleMs : animation === "waiting" ? this.#waitingCycleMs : durationMs ?? (STANDARD_ANIMATIONS.find((item) => item.state === animation)?.frameDurationsMs.reduce((a, b) => a + b, 0) ?? 2200) * (animation === "idle" ? 1 : 3);
    this.#manual = { animation, until: now + Math.max(0, oneCycleMs) };
  }
  apply(event) {
    if (!this.#eventsEnabled && !event.type.startsWith("client."))
      return;
    const key = `${event.instanceId}:${event.sessionId}`;
    if (event.type === "client.snapshot") {
      for (const owner of this.#clients.keys())
        if (owner.startsWith(`${event.instanceId}:`) && owner !== key)
          this.#clients.delete(owner);
    }
    const client = this.#clients.get(key) ?? {
      lastSeen: event.timestamp,
      activeAgent: false,
      activeTools: new Map,
      backgroundJobs: new Map,
      pendingApprovals: new Set
    };
    client.lastSeen = event.timestamp;
    const toolCallId = typeof event.payload?.toolCallId === "string" ? event.payload.toolCallId : "unknown";
    const toolAction = describeToolAction(event.payload?.toolName);
    const toolOperation = {
      title: safeLine(event.payload?.title, 80) ?? toolAction,
      detail: safeLine(event.payload?.detail, 220),
      startedAt: safeTimestamp(event.payload?.startedAt, event.timestamp),
      background: event.payload?.background === true
    };
    let bubble = null;
    switch (event.type) {
      case "client.snapshot": {
        if (!this.#eventsEnabled)
          break;
        client.activeAgent = event.payload?.active === true;
        client.completedAt = !client.activeAgent && typeof event.payload?.completedAt === "number" && event.payload.completedAt > 0 ? event.payload.completedAt : undefined;
        client.intent = toolOperation;
        client.activeTools = parseOperations(event.payload?.tools, event.timestamp);
        client.pendingApprovals = new Set(parseOperations(event.payload?.approvals, event.timestamp).keys());
        client.backgroundJobs = parseBackgroundJobs(event.payload?.jobs, event.timestamp);
        if (this.#bubbleOwnerKey === key && this.#bubble?.expiresAt === null)
          this.#bubble = null;
        break;
      }
      case "client.goodbye":
        this.#clients.delete(key);
        return;
      case "agent.started":
        client.completedAt = undefined;
        client.activeAgent = true;
        client.intent = { title: "OMP \u6B63\u5728\u5904\u7406", detail: "\u6B63\u5728\u5904\u7406\u4EFB\u52A1", startedAt: event.timestamp, background: false };
        this.#pulseRunning(event.timestamp);
        this.#reviewUntil = 0;
        if (!this.#bubble || this.#bubbleOwnerKey === key)
          bubble = {
            title: "OMP \u6B63\u5728\u5904\u7406",
            detail: "\u51C6\u5907\u4EFB\u52A1\u2026",
            startedAt: event.timestamp,
            background: false,
            kind: "info",
            durationMs: null
          };
        break;
      case "agent.completed":
        client.completedAt = event.timestamp;
        client.activeAgent = false;
        client.activeTools.clear();
        client.pendingApprovals.clear();
        this.#runningUntil = 0;
        this.#reviewUntil = Math.max(this.#reviewUntil, event.timestamp + this.#reviewDurationMs);
        if (this.#bubbleOwnerKey === key && this.#bubble?.kind !== "error")
          this.#bubble = null;
        break;
      case "tool.started":
        client.activeTools.set(toolCallId, toolOperation);
        this.#pulseRunning(event.timestamp);
        bubble = { ...toolOperation, kind: "tool", durationMs: null };
        break;
      case "tool.completed":
        client.activeTools.delete(toolCallId);
        bubble = this.#latestActiveBubble();
        break;
      case "tool.failed":
        client.activeTools.delete(toolCallId);
        this.#failedUntil = Math.max(this.#failedUntil, event.timestamp + this.#failedDurationMs);
        bubble = {
          ...completedBubble("\u6B65\u9AA4\u5931\u8D25", event.timestamp, 3000),
          detail: toolOperation.title,
          kind: "error"
        };
        break;
      case "approval.requested":
        client.pendingApprovals.add(toolCallId);
        this.#waitingUntil = Math.max(this.#waitingUntil, event.timestamp + this.#waitingCycleMs);
        bubble = {
          ...toolOperation,
          title: "\u9700\u8981\u6279\u51C6",
          detail: toolOperation.title,
          kind: "approval",
          durationMs: null
        };
        break;
      case "approval.resolved":
        client.pendingApprovals.delete(toolCallId);
        bubble = {
          title: event.payload?.approved === true ? "\u5DF2\u6279\u51C6\uFF0C\u7EE7\u7EED\u6267\u884C" : "\u64CD\u4F5C\u672A\u83B7\u6279\u51C6",
          detail: null,
          startedAt: event.timestamp,
          background: false,
          kind: event.payload?.approved === true ? "success" : "error",
          durationMs: 2400
        };
        break;
      case "retry.started":
        this.#failedUntil = Math.max(this.#failedUntil, event.timestamp + this.#failedDurationMs);
        bubble = {
          title: "\u6B63\u5728\u91CD\u8BD5",
          detail: safeLine(event.payload?.detail, 220),
          startedAt: event.timestamp,
          background: false,
          kind: "retry",
          durationMs: null
        };
        break;
      case "background.snapshot": {
        const previousJobIds = new Set(client.backgroundJobs.keys());
        client.backgroundJobs = parseBackgroundJobs(event.payload?.jobs, event.timestamp);
        if ([...client.backgroundJobs.keys()].some((id) => !previousJobIds.has(id))) {
          this.#pulseRunning(event.timestamp);
        }
        break;
      }
      default:
        break;
    }
    this.#clients.set(key, client);
    if (event.type === "agent.completed" && ![...this.#clients.values()].some((item) => item.pendingApprovals.size > 0)) {
      this.#waitingUntil = 0;
    }
    if (event.type === "approval.resolved") {
      const pendingClient = [...this.#clients.entries()].find(([, item]) => item.pendingApprovals.size > 0);
      if (pendingClient) {
        bubble = {
          ownerKey: pendingClient[0],
          title: "\u4ECD\u6709\u64CD\u4F5C\u7B49\u5F85\u6279\u51C6",
          detail: null,
          startedAt: event.timestamp,
          background: false,
          kind: "approval",
          durationMs: null
        };
      }
    }
    if (bubble)
      this.#showBubble(event, bubble);
  }
  sweep(now) {
    for (const [key, client] of this.#clients) {
      if (now - client.lastSeen > this.#clientTimeoutMs)
        this.#clients.delete(key);
    }
    if (this.#manual && this.#manual.until <= now)
      this.#manual = null;
    if (this.#bubble && this.#bubble.expiresAt !== null && this.#bubble.expiresAt <= now) {
      this.#bubble = null;
    }
  }
  state(now) {
    this.sweep(now);
    if (this.#bubbleOwnerKey && !this.#clients.has(this.#bubbleOwnerKey)) {
      this.#bubble = null;
      this.#bubbleOwnerKey = null;
    }
    if (this.#bubble?.kind === "completed" && this.#activeFallback())
      this.#bubble = null;
    if (this.#eventsEnabled && !this.#bubble) {
      const spec = this.#activeFallback();
      if (spec) {
        this.#bubbleOwnerKey = spec.ownerKey;
        this.#bubble = {
          id: `${spec.ownerKey}:active:${spec.kind}:${spec.startedAt}`,
          title: spec.title,
          detail: spec.detail,
          kind: spec.kind,
          changedAt: now,
          expiresAt: null,
          startedAt: spec.startedAt,
          background: false
        };
      }
      if (!this.#bubble) {
        const completed = [...this.#clients.entries()].filter(([, c]) => c.completedAt !== undefined && c.completedAt !== c.dismissedCompletedAt).sort((a, b) => b[1].completedAt - a[1].completedAt)[0];
        if (completed) {
          const [owner, client] = completed;
          this.#bubbleOwnerKey = owner;
          this.#bubble = {
            id: `${owner}:completed:${client.completedAt}`,
            title: "\u5DF2\u5B8C\u6210",
            detail: "\u70B9\u51FB\u8FD4\u56DE OMP \u5E76\u5173\u95ED\u63D0\u793A",
            kind: "completed",
            changedAt: client.completedAt,
            expiresAt: null,
            startedAt: null,
            background: false
          };
        }
      }
    }
    let animation = "idle";
    let reason = "idle";
    if (this.#manual && this.#manual.until > now) {
      animation = this.#manual.animation;
      reason = "manual";
    } else if (this.#eventsEnabled && this.#failedUntil > now) {
      animation = "failed";
      reason = "recent failure";
    } else if (this.#eventsEnabled && this.#waitingUntil > now) {
      animation = "waiting";
      reason = "approval pending";
    } else if (this.#eventsEnabled && this.#runningUntil > now) {
      animation = "running";
      reason = "OMP work active";
    } else if (this.#eventsEnabled && this.#reviewUntil > now) {
      animation = "review";
      reason = "OMP work completed";
    }
    const bubble = this.#bubble ? { ...this.#bubble } : null;
    const backgroundBubbles = this.#backgroundBubbles();
    if (animation !== this.#lastState.animation || reason !== this.#lastState.reason || JSON.stringify(bubble) !== JSON.stringify(this.#lastState.bubble) || JSON.stringify(backgroundBubbles) !== JSON.stringify(this.#lastState.backgroundBubbles)) {
      this.#lastState = { animation, changedAt: now, reason, bubble, backgroundBubbles };
    }
    return {
      ...this.#lastState,
      bubble: this.#lastState.bubble ? { ...this.#lastState.bubble } : null,
      backgroundBubbles: this.#lastState.backgroundBubbles.map((item) => ({ ...item }))
    };
  }
  #showBubble(event, bubble) {
    this.#bubbleOwnerKey = bubble.ownerKey ?? `${event.instanceId}:${event.sessionId}`;
    this.#bubble = {
      id: `${event.instanceId}:${event.sessionId}:${event.sequence}`,
      title: bubble.title,
      detail: bubble.detail,
      kind: bubble.kind,
      changedAt: event.timestamp,
      expiresAt: bubble.durationMs === null ? null : event.timestamp + bubble.durationMs,
      startedAt: bubble.startedAt,
      background: bubble.background
    };
  }
  #pulseRunning(now) {
    this.#runningUntil = Math.max(this.#runningUntil, now + this.#runningCycleMs);
  }
  #latestActiveBubble() {
    const operations = [...this.#clients.entries()].flatMap(([ownerKey, client]) => [...client.activeTools.values()].map((operation) => ({ ...operation, ownerKey })));
    const latest = operations.sort((left, right) => right.startedAt - left.startedAt)[0];
    return latest ? { ...latest, kind: "tool", durationMs: null } : null;
  }
  #activeFallback() {
    const pending = [...this.#clients.entries()].find(([, c]) => c.pendingApprovals.size > 0);
    if (pending)
      return {
        ownerKey: pending[0],
        title: "\u9700\u8981\u6279\u51C6",
        detail: null,
        startedAt: pending[1].intent?.startedAt ?? pending[1].lastSeen,
        background: false,
        kind: "approval",
        durationMs: null
      };
    const tool = this.#latestActiveBubble();
    if (tool)
      return tool;
    const active = [...this.#clients.entries()].filter(([, c]) => c.activeAgent).sort((a, b) => b[1].lastSeen - a[1].lastSeen)[0];
    return active ? { ...active[1].intent ?? { title: "OMP \u6B63\u5728\u5904\u7406", detail: null, startedAt: active[1].lastSeen, background: false }, ownerKey: active[0], kind: "info", durationMs: null } : null;
  }
  #backgroundBubbles() {
    return [...this.#clients.entries()].flatMap(([clientKey, client]) => [...client.backgroundJobs.entries()].map(([jobId, operation]) => ({
      id: `${clientKey}:background:${jobId}`,
      title: operation.title,
      detail: operation.detail,
      kind: "tool",
      changedAt: operation.startedAt,
      expiresAt: null,
      startedAt: operation.startedAt,
      background: true
    }))).sort((left, right) => left.startedAt - right.startedAt || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  }
  snapshot(now) {
    const clients = [...this.#clients.values()];
    return {
      state: this.state(now),
      eventsEnabled: this.#eventsEnabled,
      clients: clients.length,
      activeAgents: clients.filter((client) => client.activeAgent).length,
      activeTools: clients.reduce((sum, client) => sum + client.activeTools.size, 0),
      pendingApprovals: clients.reduce((sum, client) => sum + client.pendingApprovals.size, 0),
      backgroundJobs: clients.reduce((sum, client) => sum + client.backgroundJobs.size, 0)
    };
  }
}
function completedBubble(title, timestamp, durationMs) {
  return {
    title,
    detail: null,
    startedAt: timestamp,
    background: false,
    kind: "success",
    durationMs
  };
}
function safeLine(value, max) {
  if (typeof value !== "string")
    return null;
  const normalized = value.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  if (!normalized)
    return null;
  const characters = [...normalized];
  return characters.length > max ? `${characters.slice(0, max - 1).join("")}\u2026` : normalized;
}
function safeTimestamp(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}
function parseBackgroundJobs(value, fallback) {
  const jobs = new Map;
  if (!Array.isArray(value))
    return jobs;
  for (const item of value) {
    if (!item || typeof item !== "object")
      continue;
    const candidate = item;
    const id = safeLine(candidate.id, 80);
    if (!id)
      continue;
    const type = safeLine(candidate.type, 24) ?? "task";
    jobs.set(id, {
      title: safeLine(candidate.title, 80) ?? "\u540E\u53F0\u4EFB\u52A1",
      detail: `\u540E\u53F0 ${type} \u4EFB\u52A1`,
      startedAt: safeTimestamp(candidate.startedAt, fallback),
      background: true
    });
  }
  return jobs;
}
function describeToolAction(value) {
  const original = typeof value === "string" ? value.trim() : "";
  const normalized = original.toLowerCase();
  const known = {
    read: "\u6B63\u5728\u8BFB\u53D6\u6587\u4EF6",
    bash: "\u6B63\u5728\u8FD0\u884C\u547D\u4EE4",
    edit: "\u6B63\u5728\u7F16\u8F91\u6587\u4EF6",
    write: "\u6B63\u5728\u5199\u5165\u6587\u4EF6",
    grep: "\u6B63\u5728\u641C\u7D22\u5DE5\u4F5C\u533A",
    glob: "\u6B63\u5728\u67E5\u627E\u6587\u4EF6",
    lsp: "\u6B63\u5728\u68C0\u67E5\u4EE3\u7801",
    python: "\u6B63\u5728\u8FD0\u884C Python",
    notebook: "\u6B63\u5728\u66F4\u65B0 Notebook",
    inspect_image: "\u6B63\u5728\u67E5\u770B\u56FE\u7247",
    browser: "\u6B63\u5728\u4F7F\u7528\u6D4F\u89C8\u5668",
    computer: "\u6B63\u5728\u64CD\u4F5C\u684C\u9762",
    task: "\u6B63\u5728\u8FD0\u884C\u5B50\u4EFB\u52A1",
    todo: "\u6B63\u5728\u66F4\u65B0\u4EFB\u52A1\u5217\u8868",
    web_search: "\u6B63\u5728\u641C\u7D22\u7F51\u9875",
    ask: "\u6B63\u5728\u7B49\u5F85\u56DE\u7B54"
  };
  if (known[normalized])
    return known[normalized];
  const safeName = [...original.replace(/\s+/g, " ")].slice(0, 28).join("");
  return safeName ? `\u6B63\u5728\u4F7F\u7528 ${safeName}` : "\u6B63\u5728\u4F7F\u7528\u5DE5\u5177";
}
function parseOperations(value, now) {
  const result = new Map;
  if (Array.isArray(value))
    for (const item of value.slice(0, 64)) {
      if (!item || typeof item !== "object")
        continue;
      const id = safeLine(item.id, 160);
      if (id)
        result.set(id, { title: safeLine(item.title, 80) ?? "\u6B63\u5728\u6267\u884C\u5DE5\u5177", detail: safeLine(item.detail, 220), startedAt: safeTimestamp(item.startedAt, now), background: false });
    }
  return result;
}
// src/paths.ts
import { homedir } from "os";
import { readFileSync } from "fs";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";
function getPetDataRoot() {
  const override = process.env.OMP_PET_DATA_DIR?.trim();
  if (override)
    return resolve(override);
  if (process.platform === "win32") {
    return join(homedir(), ".omp", "omp-pet");
  }
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support", "oh-my-pi", "omp-pet");
  }
  return join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "oh-my-pi", "omp-pet");
}
function runtimeDescriptorPath(runtimeId) {
  if (!runtimeId)
    return join(getPetDataRoot(), "runtime.json");
  if (!/^[a-zA-Z0-9._-]{1,96}$/.test(runtimeId)) {
    throw new Error("Invalid OMP pet runtime id");
  }
  return join(getPetDataRoot(), "runtimes", `${runtimeId}.json`);
}
function runtimeExecutableCandidates() {
  const override = process.env.OMP_PET_RUNTIME?.trim();
  const moduleFile = fileURLToPath(import.meta.url);
  const packageRoot = resolve(dirname(moduleFile), "..");
  const workspaceRoot = resolve(packageRoot, "..", "..");
  const executable = process.platform === "win32" ? "omp-pet-runtime.exe" : "omp-pet-runtime";
  const platformArch = `${process.platform}-${process.arch}`;
  const packagedBinRoot = join(packageRoot, "bin", platformArch);
  let packagedCurrent = null;
  try {
    const relative = readFileSync(join(packagedBinRoot, "runtime-current.txt"), "utf8").trim().replaceAll("\\", "/");
    if (/^[a-f0-9]{12}\/omp-pet-runtime\.exe$/.test(relative)) {
      packagedCurrent = join(packagedBinRoot, ...relative.split("/"));
    }
  } catch {}
  return [
    ...override ? [resolve(override)] : [],
    ...packagedCurrent ? [packagedCurrent] : [],
    join(packagedBinRoot, executable),
    join(workspaceRoot, "runtime", "src-tauri", "target", "release", executable),
    join(workspaceRoot, "runtime", "src-tauri", "target", "debug", executable)
  ];
}

// src/bridge.ts
function sessionIdFor(ctx) {
  const sessionFile = ctx.sessionManager.getSessionFile();
  const stableInput = sessionFile || ctx.cwd || "omp-session";
  return createHash("sha256").update(stableInput).digest("hex").slice(0, 20);
}
async function pathExists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}
async function withTimeout(promise, timeoutMs) {
  const controller = new AbortController;
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        controller.signal.addEventListener("abort", () => reject(new Error("OMP pet request timed out")), {
          once: true
        });
      })
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

class PetBridge {
  instanceId = randomUUID();
  runtimeId = `session-${this.instanceId}`;
  #descriptorPath = runtimeDescriptorPath(this.runtimeId);
  #sequence = 0;
  #descriptor = null;
  #connected = false;
  #queue = [];
  #flushPromise = null;
  #heartbeat = null;
  #heartbeatContext = null;
  #lastContext = null;
  #pets = [];
  #heartbeatTicks = 0;
  #backgroundFingerprint = "";
  #live = new LiveActivity;
  #sessionKey = "";
  #recovering = false;
  #desiredVisible = false;
  get connected() {
    return this.#connected;
  }
  get cachedPets() {
    return this.#pets;
  }
  rememberContext(ctx) {
    const key = sessionIdFor(ctx);
    if (this.#sessionKey && key !== this.#sessionKey) {
      this.#live = new LiveActivity;
      this.#queue = [];
      this.#backgroundFingerprint = "";
    }
    this.#sessionKey = key;
    this.#lastContext = ctx;
  }
  async connectIfRunning(ctx) {
    this.rememberContext(ctx);
    const descriptor = await this.#readHealthyDescriptor();
    if (!descriptor)
      return false;
    this.#descriptor = descriptor;
    this.#connected = true;
    this.startHeartbeat(ctx);
    this.enqueue("client.hello", ctx);
    return true;
  }
  async ensureRuntime() {
    const existing = await this.#readHealthyDescriptor();
    if (existing) {
      this.#descriptor = existing;
      this.#connected = true;
      return existing;
    }
    const candidates = runtimeExecutableCandidates();
    const executable = await this.#firstExisting(candidates);
    if (!executable) {
      throw new Error(`OMP pet runtime is not built. Run \`bun run runtime:build\` or set OMP_PET_RUNTIME. Checked: ${candidates.join(", ")}`);
    }
    const child = spawn(executable, [], {
      detached: true,
      env: { ...process.env, OMP_PET_RUNTIME_ID: this.runtimeId, OMP_PET_OWNER_PID: String(process.pid) },
      stdio: "ignore",
      windowsHide: true
    });
    child.unref();
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      await Bun.sleep(80);
      const descriptor = await this.#readHealthyDescriptor();
      if (descriptor) {
        this.#descriptor = descriptor;
        this.#connected = true;
        return descriptor;
      }
    }
    throw new Error("OMP pet runtime did not become ready within 4 seconds");
  }
  async control(request) {
    await this.ensureRuntime();
    if (request.action === "show")
      this.#desiredVisible = true;
    if (request.action === "hide" || request.action === "stop")
      this.#desiredVisible = false;
    return this.#request("/v1/control", {
      method: "POST",
      body: JSON.stringify(request)
    });
  }
  async status(startIfMissing = true) {
    if (startIfMissing)
      await this.ensureRuntime();
    else if (!await this.#readHealthyDescriptor()) {
      throw new Error("OMP pet runtime is not running");
    }
    const response = await this.#request("/v1/status", { method: "GET" });
    if (response.data)
      this.#pets = response.data.pets;
    return response;
  }
  async listPets(startIfMissing = true) {
    const response = await this.status(startIfMissing);
    return response.data?.pets ?? this.#pets;
  }
  startHeartbeat(ctx) {
    this.rememberContext(ctx);
    this.syncActivity(ctx);
    if (this.#heartbeat)
      return;
    this.#heartbeatContext = ctx;
    this.#syncBackgroundJobs(ctx);
    this.#heartbeat = ctx.setInterval(() => {
      const current = this.#lastContext;
      if (!current)
        return;
      this.#heartbeatTicks += 1;
      if (this.#heartbeatTicks % 5 !== 0)
        return;
      if (!this.#connected) {
        this.#recover(current);
        return;
      }
      this.syncActivity(current);
      this.#syncBackgroundJobs(current);
    }, 1000);
  }
  stopHeartbeat() {
    if (this.#heartbeat && this.#heartbeatContext) {
      this.#heartbeatContext.clearTimer(this.#heartbeat);
    }
    this.#heartbeat = null;
    this.#heartbeatContext = null;
    this.#heartbeatTicks = 0;
    this.#backgroundFingerprint = "";
  }
  enqueue(type, ctx, payload) {
    this.rememberContext(ctx);
    this.#live.apply(type, payload);
    if (!this.#connected)
      return;
    const event = createPetEvent({
      instanceId: this.instanceId,
      sessionId: sessionIdFor(ctx),
      sequence: ++this.#sequence,
      type,
      ...payload ? { payload } : {}
    });
    if (this.#queue.length >= 64) {
      this.#queue = [];
      this.syncActivity(ctx);
      return;
    }
    this.#queue.push(event);
    this.#startFlush();
  }
  #startFlush() {
    if (this.#flushPromise || this.#queue.length === 0)
      return;
    this.#flushPromise = this.#drain().finally(() => {
      this.#flushPromise = null;
      if (this.#queue.length > 0 && this.#connected)
        queueMicrotask(() => this.#startFlush());
    });
  }
  async disconnect(ctx) {
    const current = ctx ?? this.#lastContext;
    if (current && this.#connected) {
      this.enqueue("client.goodbye", current);
      await this.#flushPromise?.catch(() => {
        return;
      });
    }
    this.stopHeartbeat();
    this.#connected = false;
    this.#descriptor = null;
    this.#queue = [];
  }
  async stopSession(ctx) {
    const current = ctx ?? this.#lastContext;
    if (current && this.#connected) {
      this.enqueue("client.goodbye", current);
      await this.#flushPromise?.catch(() => {
        return;
      });
    }
    const descriptor = await this.#readHealthyDescriptor();
    if (descriptor) {
      await this.#request("/v1/control", {
        method: "POST",
        body: JSON.stringify({ action: "stop" })
      }).catch(() => {
        return;
      });
    }
    this.stopHeartbeat();
    this.#connected = false;
    this.#descriptor = null;
    this.#queue = [];
  }
  activity(ctx, update) {
    this.rememberContext(ctx);
    if (this.#live.update(update.title, update.detail, update.summary))
      this.syncActivity(ctx);
  }
  phase(ctx, title) {
    this.rememberContext(ctx);
    if (this.#live.phase === title)
      return;
    this.#live.phase = title;
    this.syncActivity(ctx);
  }
  syncActivity(ctx) {
    this.rememberContext(ctx);
    const activity = this.#live.snapshot(ctx.isIdle?.() ?? !this.#live.active);
    this.enqueue("client.snapshot", ctx, { ...activity, jobs: backgroundJobPayload(ctx.getAsyncJobSnapshot()) });
  }
  async#recover(ctx) {
    if (this.#recovering)
      return;
    this.#recovering = true;
    try {
      await this.ensureRuntime();
      if (!this.#heartbeat)
        return;
      this.#queue = [];
      this.#backgroundFingerprint = "";
      this.syncActivity(ctx);
      if (this.#desiredVisible)
        await this.#request("/v1/control", { method: "POST", body: JSON.stringify({ action: "show" }) });
    } catch {} finally {
      this.#recovering = false;
    }
  }
  #syncBackgroundJobs(ctx) {
    const jobs = backgroundJobPayload(ctx.getAsyncJobSnapshot());
    const fingerprint = JSON.stringify(jobs);
    if (fingerprint === this.#backgroundFingerprint)
      return;
    this.#backgroundFingerprint = fingerprint;
    this.enqueue("background.snapshot", ctx, { jobs });
  }
  async#drain() {
    while (this.#queue.length > 0 && this.#connected) {
      const events = this.#queue.splice(0, this.#queue.length);
      try {
        await this.#request("/v1/events", {
          method: "POST",
          body: JSON.stringify({ protocolVersion: PET_PROTOCOL_VERSION, events })
        });
      } catch {
        this.#lastContext?.ui?.notify("\u5BA0\u7269\u4E8B\u4EF6\u8FDE\u63A5\u4E2D\u65AD\uFF0C\u6B63\u5728\u81EA\u52A8\u6062\u590D", "warning");
        this.#connected = false;
        this.#descriptor = null;
      }
    }
  }
  async#request(path, init) {
    const descriptor = this.#descriptor ?? await this.#readHealthyDescriptor();
    if (!descriptor)
      throw new Error("OMP pet runtime is not running");
    this.#descriptor = descriptor;
    const response = await withTimeout(fetch(`http://127.0.0.1:${descriptor.port}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${descriptor.token}`,
        "content-type": "application/json",
        ...init.headers
      },
      signal: AbortSignal.timeout(800)
    }), 800);
    const body = await response.json();
    if (!response.ok || !body.ok)
      throw new Error(body.message || `OMP pet runtime returned ${response.status}`);
    this.#connected = true;
    return body;
  }
  async#readHealthyDescriptor() {
    try {
      const raw = JSON.parse(await readFile(this.#descriptorPath, "utf8"));
      if (!isRuntimeDescriptor(raw))
        return null;
      this.#descriptor = raw;
      const response = await withTimeout(fetch(`http://127.0.0.1:${raw.port}/v1/health`, {
        headers: { authorization: `Bearer ${raw.token}` },
        signal: AbortSignal.timeout(500)
      }), 500);
      if (!response.ok)
        return null;
      return raw;
    } catch {
      return null;
    }
  }
  async#firstExisting(paths) {
    for (const path of paths) {
      if (await pathExists(path))
        return path;
    }
    return null;
  }
}

// src/commands.ts
var SUBCOMMANDS = [
  "show",
  "list",
  "select",
  "use",
  "next",
  "prev",
  "hide",
  "stop",
  "events",
  "debug",
  "play",
  "import",
  "status",
  "doctor",
  "help"
];
var MANUAL_ANIMATIONS = [
  "idle",
  "waving",
  "jumping",
  "failed",
  "waiting",
  "running",
  "review"
];
function notify(ctx, message, level = "info") {
  ctx.ui.notify(message, level);
}
function formatPets(pets) {
  if (pets.length === 0)
    return "No OMP pets installed. Use /pet import <folder> when a pet is ready.";
  return pets.map((pet) => `${pet.selected ? "\u25CF" : "\u25CB"} ${pet.id} \u2014 ${pet.displayName} (Codex v${pet.spriteVersionNumber})`).join(`
`);
}
function formatStatus(status) {
  return [
    `OMP pet: ${status.visible ? "visible" : "hidden"}`,
    `Selected: ${status.selectedPetId ?? "none"}`,
    `Animation: ${status.animation}`,
    `Events: ${status.eventsEnabled ? "on" : "off"}`,
    `Debug: ${status.debugEnabled ? "on" : "off"}`,
    `Clients: ${status.clients}, agents: ${status.activeAgents}, tools: ${status.activeTools}, approvals: ${status.pendingApprovals}, background: ${status.backgroundJobs}`
  ].join(`
`);
}
async function control(bridge, ctx, request) {
  const response = await bridge.control(request);
  notify(ctx, response.message);
}
async function handlePetCommand(rawArgs, ctx, bridge) {
  const command = parsePetCommand(rawArgs);
  bridge.rememberContext(ctx);
  try {
    switch (command.name) {
      case "show":
        await control(bridge, ctx, { action: "show" });
        bridge.startHeartbeat(ctx);
        bridge.enqueue("client.hello", ctx);
        return;
      case "list": {
        notify(ctx, formatPets(await bridge.listPets()));
        return;
      }
      case "select": {
        const pets = await bridge.listPets();
        if (pets.length === 0) {
          notify(ctx, formatPets(pets), "warning");
          return;
        }
        const labels = pets.map((pet) => `${pet.id} \u2014 ${pet.displayName}`);
        const selected = await ctx.ui.select("Select OMP desktop pet", labels);
        if (!selected)
          return;
        const petId = selected.split(" \u2014 ", 1)[0];
        await control(bridge, ctx, { action: "select", petId });
        return;
      }
      case "use": {
        const petId = command.args[0];
        if (!petId)
          throw new Error("Usage: /pet use <pet-id>");
        await control(bridge, ctx, { action: "select", petId });
        return;
      }
      case "next":
        await control(bridge, ctx, { action: "next" });
        return;
      case "prev":
      case "previous":
        await control(bridge, ctx, { action: "previous" });
        return;
      case "hide":
        await control(bridge, ctx, { action: "hide" });
        return;
      case "stop":
        await control(bridge, ctx, { action: "stop" });
        await bridge.disconnect(ctx);
        return;
      case "events": {
        const value = command.args[0]?.toLowerCase();
        if (value !== "on" && value !== "off")
          throw new Error("Usage: /pet events on|off");
        await control(bridge, ctx, { action: "events", enabled: value === "on" });
        return;
      }
      case "debug": {
        const value = (command.args[0] ?? "status").toLowerCase();
        if (value === "status") {
          const response = await bridge.status();
          if (!response.data)
            throw new Error("Runtime returned no status data");
          notify(ctx, `OMP pet debug overlay: ${response.data.debugEnabled ? "on" : "off"}`);
          return;
        }
        if (value !== "on" && value !== "off") {
          throw new Error("Usage: /pet debug on|off|status");
        }
        await control(bridge, ctx, { action: "debug", enabled: value === "on" });
        return;
      }
      case "play": {
        const animation = command.args[0];
        if (!animation || !MANUAL_ANIMATIONS.includes(animation)) {
          throw new Error(`Usage: /pet play <${MANUAL_ANIMATIONS.join("|")}>`);
        }
        await control(bridge, ctx, { action: "play", animation });
        return;
      }
      case "import": {
        const path = command.args[0];
        if (!path)
          throw new Error('Usage: /pet import "<pet-folder>"');
        await control(bridge, ctx, { action: "import", path, force: command.args.includes("--force") });
        return;
      }
      case "status": {
        const response = await bridge.status();
        if (!response.data)
          throw new Error("Runtime returned no status data");
        notify(ctx, formatStatus(response.data));
        return;
      }
      case "doctor":
        await control(bridge, ctx, { action: "doctor" });
        return;
      case "help":
        notify(ctx, "Commands: /pet, /pet list, /pet select, /pet use <id>, /pet next|prev, /pet hide|show|stop, /pet events on|off, /pet debug on|off|status, /pet play <state>, /pet import <folder>, /pet status, /pet doctor");
        return;
      default:
        throw new Error(`Unknown /pet command: ${command.name}. Use /pet help.`);
    }
  } catch (error) {
    notify(ctx, error instanceof Error ? error.message : String(error), "error");
  }
}
function petArgumentCompletions(prefix, bridge) {
  const normalized = prefix.trimStart();
  const firstSpace = normalized.indexOf(" ");
  if (firstSpace < 0) {
    return SUBCOMMANDS.filter((item) => item.startsWith(normalized)).map((item) => ({
      value: item,
      label: item,
      description: item === "use" ? "Switch to an installed pet" : undefined
    }));
  }
  const command = normalized.slice(0, firstSpace).toLowerCase();
  const valuePrefix = normalized.slice(firstSpace + 1).trimStart().toLowerCase();
  if (command === "play") {
    return MANUAL_ANIMATIONS.filter((item) => item.startsWith(valuePrefix)).map((item) => ({
      value: `${command} ${item}`,
      label: item
    }));
  }
  if (command === "events" || command === "debug") {
    const values = command === "debug" ? ["on", "off", "status"] : ["on", "off"];
    return values.filter((item) => item.startsWith(valuePrefix)).map((item) => ({
      value: `${command} ${item}`,
      label: item
    }));
  }
  if (command === "use") {
    return bridge.cachedPets.filter((pet) => pet.id.startsWith(valuePrefix)).map((pet) => ({
      value: `${command} ${pet.id}`,
      label: pet.id,
      description: pet.displayName
    }));
  }
  return null;
}

// src/index.ts
function ompPetExtension(pi) {
  const bridge = new PetBridge;
  pi.setLabel("OMP Desktop Pet");
  pi.registerCommand("pet", {
    description: "Summon, switch, and manage the isolated OMP desktop pet",
    getArgumentCompletions: (prefix) => petArgumentCompletions(prefix, bridge),
    handler: (args, ctx) => handlePetCommand(args, ctx, bridge)
  });
  pi.on("session_start", async (_event, ctx) => {
    await bridge.connectIfRunning(ctx);
  });
  pi.on("agent_start", (_event, ctx) => bridge.enqueue("agent.started", ctx));
  pi.on("agent_end", (event, ctx) => {
    if (!event.willContinue)
      bridge.enqueue("agent.completed", ctx);
  });
  pi.on("tool_execution_start", (event, ctx) => bridge.enqueue("tool.started", ctx, {
    toolCallId: event.toolCallId,
    toolName: event.toolName,
    ...toolActivity(event.toolName, event.args, event.intent)
  }));
  pi.on("tool_execution_end", (event, ctx) => {
    bridge.enqueue(event.isError ? "tool.failed" : "tool.completed", ctx, {
      toolCallId: event.toolCallId,
      toolName: event.toolName
    });
    if (!event.isError)
      bridge.syncActivity(ctx);
  });
  pi.on("tool_approval_requested", (event, ctx) => bridge.enqueue("approval.requested", ctx, {
    toolCallId: event.toolCallId,
    toolName: event.toolName
  }));
  pi.on("tool_approval_resolved", (event, ctx) => bridge.enqueue("approval.resolved", ctx, {
    toolCallId: event.toolCallId,
    toolName: event.toolName,
    approved: event.approved
  }));
  pi.on("session_switch", (_event, ctx) => bridge.syncActivity(ctx));
  pi.on("message_update", (event, ctx) => bridge.activity(ctx, messageActivity(event.message)));
  pi.on("auto_compaction_start", (_event, ctx) => bridge.phase(ctx, "\u6B63\u5728\u6574\u7406\u4E0A\u4E0B\u6587"));
  pi.on("auto_compaction_end", (_event, ctx) => bridge.phase(ctx, "\u6B63\u5728\u5904\u7406\u4EFB\u52A1"));
  pi.on("auto_retry_end", (_event, ctx) => bridge.phase(ctx, "\u6B63\u5728\u5904\u7406\u4EFB\u52A1"));
  pi.on("auto_retry_start", (_event, ctx) => bridge.enqueue("retry.started", ctx));
  pi.on("session_shutdown", async (_event, ctx) => {
    await bridge.stopSession(ctx).catch(() => {
      return;
    });
  });
}
export {
  ompPetExtension as default
};
