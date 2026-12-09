#!/usr/bin/env node
/**
 * Offline self-test for omp-pet-remote.ts: loads the extension with a fake omp API
 * and a fake relay, replays a task's events, and checks what reaches the relay.
 *
 * Usage (Node 22+): node --experimental-strip-types extension-remote/selftest.mjs
 * Writes nothing outside a temporary HOME.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "omp-pet-selftest-"));
fs.mkdirSync(path.join(home, ".omp"));
fs.writeFileSync(path.join(home, ".omp", "omp-pet-remote.json"), JSON.stringify({ url: "http://relay.test", token: "t".repeat(32), enabled: true, companion: false }));
process.env.HOME = home;
delete process.env.OMP_PET_RELAY_URL;
delete process.env.OMP_PET_RELAY_TOKEN;

const sent = []; // { path, body }
const runtime = { selectedPetId: "psyduck", pets: [{ id: "psyduck" }, { id: "psyduck-xmas" }] };
globalThis.fetch = async (url, init = {}) => {
  const body = init.body ? JSON.parse(init.body) : null;
  const path = new URL(url).pathname;
  sent.push({ path, body });
  if (path === "/v1/control" && body?.action === "select") runtime.selectedPetId = body.petId;
  const data = path === "/v1/status" ? { ...runtime, visible: true, activeAgents: 0, pendingApprovals: 0 } : undefined;
  return new Response(JSON.stringify({ ok: true, ...(data ? { data } : {}) }), { status: 200 });
};

const handlers = new Map();
const commands = new Map();
const notes = [];
const pi = { setLabel() {}, registerCommand: (name, def) => commands.set(name, def.handler), on: (name, fn) => handlers.set(name, fn) };
const ctx = { cwd: "/work", isIdle: () => false, sessionManager: { getSessionFile: () => "/s.jsonl" }, ui: { notify: text => notes.push(text) } };
const pet = async args => commands.get("pet")(args, ctx);
const fire = async (name, event = {}) => handlers.get(name)(event, ctx);
const sleep = ms => new Promise(r => setTimeout(r, ms));

const mod = await import(new URL("./omp-pet-remote.ts", import.meta.url));
mod.default(pi);

const events = () => sent.filter(s => s.path === "/v1/events").flatMap(s => s.body.events);
const plays = () => sent.filter(s => s.path === "/v1/control" && s.body.action === "play").map(s => s.body.animation);

await fire("session_start");
await fire("agent_start");
await fire("tool_execution_start", { toolCallId: "a", toolName: "read", args: { i: "Read config" } });
await fire("tool_execution_end", { toolCallId: "a", toolName: "read", isError: false });
await fire("tool_execution_start", { toolCallId: "b", toolName: "bash", args: { i: "Run tests", command: "cd repo && pytest -q" } });
await fire("tool_execution_end", { toolCallId: "b", toolName: "bash", isError: true });
await fire("tool_execution_start", { toolCallId: "c", toolName: "bash", args: { i: "Run tests again" } });
await fire("tool_execution_end", { toolCallId: "c", toolName: "bash", isError: true });
await sleep(600);

const started = events().filter(e => e.type === "tool.started");
assert.equal(started.length, 3);
assert.equal(started[0].payload.detail, "第 1 步 · 在读文件");
assert.equal(started[1].payload.detail, "第 2 步 · 在跑测试", "test commands are described in plain words");
assert.equal(started[2].payload.detail, "第 3 步 · 失败 1 · 在跑命令");
const failed = events().filter(e => e.type === "tool.failed");
assert.equal(failed[0].payload.title, "Run tests", "a single failure names the step");
assert.equal(failed[1].payload.title, "头好痛…连续失败 2 次 · Run tests again", "a failure streak says so");
assert.deepEqual(plays(), ["failed"], "two failures in a row play 'failed' once");

await fire("agent_end", { willContinue: true });
await fire("agent_start");
await fire("tool_execution_start", { toolCallId: "d", toolName: "edit", args: { i: "Fix" } });
await sleep(50);
assert.equal(events().filter(e => e.type === "tool.started").at(-1).payload.detail, "第 4 步 · 失败 2 · 在改代码", "continuation keeps counters");
await fire("tool_execution_end", { toolCallId: "d", toolName: "edit", isError: false });
await sleep(50);
const snap = events().filter(e => e.type === "client.snapshot").at(-1);
assert.match(snap.payload.detail ?? "", /^第 4 步 · 失败 2/, "snapshot carries progress");
await fire("agent_end", { willContinue: false });
await sleep(600);
assert.deepEqual(plays(), ["failed", "jumping"], "completion plays 'jumping'");

await fire("agent_start");
await fire("tool_execution_start", { toolCallId: "e", toolName: "read", args: {} });
await sleep(50);
assert.equal(events().filter(e => e.type === "tool.started").at(-1).payload.detail, "第 1 步 · 在读文件", "new turn resets counters");

// Plain-language helpers.
assert.equal(mod.describeTool("wait"), "在等子代理回来");
assert.equal(mod.describeTool("bash", { command: "npm install" }), "在装依赖");
assert.equal(mod.describeTool("bash", { command: "git push origin main" }), "在弄 Git");
assert.equal(mod.describeTool("mystery_tool"), "在用 mystery_tool");
assert.equal(mod.formatDuration(100 * 60_000), "1 小时 40 分");
assert.equal(mod.formatDuration(23 * 60_000), "23 分钟");
assert.deepEqual(mod.localClock(Date.UTC(2026, 11, 8, 16, 5), "Asia/Shanghai"), { date: "2026-12-09", minute: 5, hhmm: "0:05" });

// Companion: greet once per day from a separate client, then leave.
await fire("tool_execution_end", { toolCallId: "e", toolName: "read", isError: false });
await fire("agent_end", { willContinue: false });
ctx.isIdle = () => true;
await sleep(500);
await pet("companion on");
const companionEvents = () => events().filter(e => e.instanceId.startsWith("companion-"));
await fire("session_start");
await sleep(1800);
const hello = companionEvents().filter(e => e.type === "tool.started");
assert.equal(hello.length, 1, "greets on the first session of the day");
assert.match(hello[0].payload.title, /今天第一次见面|这么晚/);
assert.equal(plays().at(-1), "waving", "greeting waves");
assert.ok(!events().some(e => e.type === "client.snapshot" && e.instanceId.startsWith("companion-")), "companion never snapshots");
await fire("session_start");
await sleep(1800);
assert.equal(companionEvents().filter(e => e.type === "tool.started").length, 1, "greets only once per day");
await pet("say 你好呀");
assert.equal(companionEvents().filter(e => e.type === "tool.started").at(-1).payload.title, "你好呀");
await pet("today");
assert.match(notes.at(-1), /完成 2 个任务/, "today counts completed tasks");
await pet("break 0");
await pet("tz Not/AZone");
assert.match(notes.at(-1), /当前时区: Asia\/Shanghai/);

// Seasonal outfit: on once per season, off again afterwards.
const selects = () => sent.filter(s => s.path === "/v1/control" && s.body.action === "select").map(s => s.body.petId);
assert.deepEqual(selects(), [], "no outfit outside the season");
const realNow = Date.now;
Date.now = () => Date.UTC(2026, 11, 21, 4, 0);
await fire("session_start");
await sleep(300);
assert.deepEqual(selects(), ["psyduck-xmas"], "puts the hat on in season");
runtime.selectedPetId = "psyduck"; // user switches back by hand
await fire("session_start");
await sleep(300);
assert.deepEqual(selects(), ["psyduck-xmas"], "respects a manual switch within the season");
runtime.selectedPetId = "psyduck-xmas";
Date.now = () => Date.UTC(2026, 11, 27, 4, 0);
await fire("session_start");
await sleep(300);
assert.deepEqual(selects(), ["psyduck-xmas", "psyduck"], "takes the hat off after the season");
Date.now = realNow;

// Pomodoro focus mode (Task D): background.snapshot on sessionId "focus", completion say + break + goodbye, and stop.
await pet("focus");
assert.match(notes.at(-1), /用法: \/pet focus/, "focus without args shows usage when idle");
process.env.OMP_PET_FOCUS_MINUTE_MS = "35";
const focusEvents = () => events().filter(e => e.instanceId.startsWith("companion-") && e.sessionId === "focus");
await pet("focus 2");
const firstSnap = focusEvents().find(e => e.type === "background.snapshot");
assert.ok(firstSnap, "focus start sends background.snapshot");
assert.equal(firstSnap.sessionId, "focus", "focus uses dedicated sessionId");
assert.match(firstSnap.payload.jobs[0].title, /^🍅 专注中/, "focus job title starts with tomato");
assert.ok(!events().some(e => e.type === "client.snapshot" && e.instanceId.startsWith("companion-")), "companion client never sends client.snapshot");
await pet("focus");
assert.match(notes.at(-1), /^🍅 专注中/, "focus without args shows remaining time while active");

// Wait for 2-unit focus (~70ms) to finish and enter 5-unit break (~175ms)
await sleep(140);
assert.ok(focusEvents().some(e => e.type === "client.goodbye"), "focus end sends client.goodbye on focus session");
assert.ok(
  companionEvents().some(e => e.type === "tool.started" && /专注 2 分钟完成/.test(e.payload?.title ?? "")),
  "focus completion speaks celebratory line",
);
assert.ok(
  focusEvents().some(e => e.type === "background.snapshot" && e.payload?.jobs?.[0]?.title?.startsWith("☕ 休息中")),
  "focus completion enters break phase",
);
await pet("today");
assert.match(notes.at(-1), /专注 2 分钟/, "today includes completed focus time");

// Wait for break (~175ms) to finish
await sleep(260);
assert.ok(
  companionEvents().some(e => e.type === "tool.started" && /休息结束/.test(e.payload?.title ?? "")),
  "break completion speaks end line",
);
assert.equal(focusEvents().at(-1).type, "client.goodbye", "break end sends client.goodbye");

// Stop cancels an active focus immediately with goodbye
const goodbyesBeforeStop = focusEvents().filter(e => e.type === "client.goodbye").length;
await pet("focus 10");
await sleep(30);
await pet("focus stop");
assert.equal(
  focusEvents().filter(e => e.type === "client.goodbye").length,
  goodbyesBeforeStop + 1,
  "focus stop sends client.goodbye",
);
delete process.env.OMP_PET_FOCUS_MINUTE_MS;

await fire("session_shutdown");
assert.equal(companionEvents().at(-1).type, "client.goodbye", "shutdown removes the companion bubble");
fs.rmSync(home, { recursive: true, force: true });
console.log("OK: progress details, reactions, companion lines and focus mode behave as expected.");
