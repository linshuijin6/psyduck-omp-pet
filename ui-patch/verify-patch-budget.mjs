#!/usr/bin/env node
/**
 * Offline verifier for ui-patch/apply-custom-ui.ps1.
 *
 * Extracts the embedded `$nodeBuilder` script from `ui-patch/apply-custom-ui.ps1`,
 * feeds it the factory CSS & JS from `docs/factory-runtime-reference/`, and checks:
 *   1. All `mustReplace(...)` hooks still match the factory JS.
 *   2. Patched JS passes `vm.Script` syntax validation.
 *   3. Brotli (quality 11) compressed CSS <= 2316 bytes and JS <= 9920 bytes.
 *
 * Usage:
 *   node ui-patch/verify-patch-budget.mjs
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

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

console.log("OK: All hooks matched, JS syntax is valid, and Brotli sizes fit within PE64 slots.");
