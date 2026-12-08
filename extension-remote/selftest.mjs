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
fs.writeFileSync(path.join(home, ".omp", "omp-pet-remote.json"), JSON.stringify({ url: "http://relay.test", token: "t".repeat(32), enabled: true }));
process.env.HOME = home;
delete process.env.OMP_PET_RELAY_URL;
delete process.env.OMP_PET_RELAY_TOKEN;

const sent = []; // { path, body }
globalThis.fetch = async (url, init = {}) => {
  const body = init.body ? JSON.parse(init.body) : null;
  sent.push({ path: new URL(url).pathname, body });
  return new Response(JSON.stringify({ ok: true }), { status: 200 });
};

const handlers = new Map();
const pi = { setLabel() {}, registerCommand() {}, on: (name, fn) => handlers.set(name, fn) };
const ctx = { cwd: "/work", isIdle: () => false, sessionManager: { getSessionFile: () => "/s.jsonl" }, ui: { notify() {} } };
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
await fire("tool_execution_start", { toolCallId: "b", toolName: "bash", args: { i: "Run tests" } });
await fire("tool_execution_end", { toolCallId: "b", toolName: "bash", isError: true });
await fire("tool_execution_start", { toolCallId: "c", toolName: "bash", args: { i: "Run tests again" } });
await fire("tool_execution_end", { toolCallId: "c", toolName: "bash", isError: true });
await sleep(600);

const started = events().filter(e => e.type === "tool.started");
assert.equal(started.length, 3);
assert.equal(started[0].payload.detail, "第 1 步 · read");
assert.equal(started[2].payload.detail, "第 3 步 · 失败 1 · 已运行命令");
assert.deepEqual(plays(), ["failed"], "two failures in a row play 'failed' once");

await fire("agent_end", { willContinue: true });
await fire("agent_start");
await fire("tool_execution_start", { toolCallId: "d", toolName: "edit", args: { i: "Fix" } });
await sleep(50);
assert.equal(events().filter(e => e.type === "tool.started").at(-1).payload.detail, "第 4 步 · 失败 2 · edit", "continuation keeps counters");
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
assert.equal(events().filter(e => e.type === "tool.started").at(-1).payload.detail, "第 1 步 · read", "new turn resets counters");

await fire("session_shutdown");
fs.rmSync(home, { recursive: true, force: true });
console.log("OK: progress details and reaction animations behave as expected.");
