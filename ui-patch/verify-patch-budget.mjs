#!/usr/bin/env node
/**
 * Offline verifier for ui-patch/apply-custom-ui.ps1.
 *
 * Extracts the embedded `$nodeBuilder` script from `ui-patch/apply-custom-ui.ps1`,
 * feeds it the factory CSS & JS from `docs/factory-runtime-reference/`, and checks:
 *   1. All `mustReplace(...)` hooks still match the factory JS.
 *   2. Patched JS passes `vm.Script` syntax validation.
 *   3. Brotli (quality 11) compressed CSS <= 2316 bytes and JS <= 9920 bytes.
 *   4. Smoke run: patched JS executes top to bottom against stubbed DOM/Tauri
 *      globals, which catches references to identifiers removed by trims.
 *
 * Usage:
 *   node ui-patch/verify-patch-budget.mjs
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const ps1Path = path.join(repoRoot, "ui-patch", "apply-custom-ui.ps1");
const origCssPath = path.join(repoRoot, "docs", "factory-runtime-reference", "orig-style.css");
const origJsPath = path.join(repoRoot, "docs", "factory-runtime-reference", "orig-main.js");

const ps1 = fs.readFileSync(ps1Path, "utf8");
const match = ps1.match(/\$nodeBuilder\s*=\s*@'\r?\n([\s\S]*?)\r?\n'@/);
if (!match) {
  console.error("ERROR: Could not locate `$nodeBuilder = @' ... '@` block in apply-custom-ui.ps1");
  process.exit(1);
}
const nodeBuilder = match[1];

const origCss = fs.readFileSync(origCssPath, "utf8");
const origJs = fs.readFileSync(origJsPath, "utf8");

const brOpts = { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } };
const inputPayload = JSON.stringify({
  cssB64: zlib.brotliCompressSync(Buffer.from(origCss, "utf8"), brOpts).toString("base64"),
  jsB64: zlib.brotliCompressSync(Buffer.from(origJs, "utf8"), brOpts).toString("base64"),
});

let rawOut;
try {
  rawOut = execFileSync(process.execPath, ["-e", nodeBuilder], {
    input: inputPayload,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
} catch (err) {
  console.error("FAILED: Builder threw an error while patching factory assets.");
  if (err.stderr) console.error(err.stderr);
  process.exit(1);
}

const res = JSON.parse(rawOut);
const cssRemain = res.cssMax - res.cssLen;
const jsRemain = res.jsMax - res.jsLen;

console.log(`CSS Brotli: ${res.cssLen} / ${res.cssMax} bytes (headroom: ${cssRemain} bytes)`);
console.log(`JS  Brotli: ${res.jsLen} / ${res.jsMax} bytes (headroom: ${jsRemain} bytes)`);

if (res.cssLen > res.cssMax || res.jsLen > res.jsMax) {
  console.error("FAILED: Compressed payload exceeds PE64 embedded asset slot budget!");
  process.exit(1);
}

// Smoke run: every global access returns a stub; awaiting a stub resolves to a
// non-thenable stub. A ReferenceError here means a trim removed something in use.
{
  const patchedJs = zlib.brotliDecompressSync(Buffer.from(res.jsB64, "base64")).toString("utf8");
  let settled;
  const handler = {
    get(t, p) {
      if (p === "then") return t.settled ? undefined : (ok) => ok(settled);
      if (p === Symbol.toPrimitive) return () => 0;
      if (p === Symbol.iterator) return function* () {};
      if (p === "length") return 0;
      return stub;
    },
    apply: () => stub,
    construct: () => stub,
  };
  const stub = new Proxy(function () {}, handler);
  const settledFn = function () {};
  settledFn.settled = true;
  settled = new Proxy(settledFn, handler);
  const ctx = { console, Promise, Math, Date, JSON, Object, Array, Set, Map, WeakMap, Number, String, Symbol, Error, TypeError, Uint8Array,
    setTimeout: () => 0, clearTimeout() {}, requestAnimationFrame: () => 0, cancelAnimationFrame() {}, performance: { now: () => 0 } };
  for (const n of ["window", "document", "localStorage", "matchMedia", "MutationObserver", "ResizeObserver", "screen", "devicePixelRatio",
    "navigator", "Image", "getComputedStyle", "addEventListener", "HTMLElement", "CSS", "CSSStyleSheet"]) ctx[n] = stub;
  // The skin loader chains real promises off fetch; the relay is "offline" here.
  ctx.fetch = () => Promise.reject(new Error("offline"));
  vm.createContext(ctx);
  try {
    await new vm.Script("(async()=>{\n" + patchedJs + "\n})()").runInContext(ctx, { timeout: 3000 });
  } catch (err) {
    console.error(`FAILED: Smoke run of patched JS threw ${err.constructor?.name}: ${err.message}`);
    process.exit(1);
  }
  console.log("Smoke run: patched JS executed end to end against stubbed globals.");
}

console.log("OK: All hooks matched, JS syntax is valid, and Brotli sizes fit within PE64 slots.");
