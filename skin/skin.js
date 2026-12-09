/*
 * Psyduck pet skin script (round 2). Served by the local relay from
 * %USERPROFILE%\.omp\omp-pet\skin\skin.js and run once by the UI patch's skin loader.
 * It only touches the page DOM plus the tiny window.P API the patch exposes:
 *   P.play(animation)  play a one-shot animation (same as the right-click menu)
 *   P.s                current runtime state ({ animation, reason, bubble, ... })
 * Everything here is optional decoration: any failure leaves the pet working as before.
 */
(() => {
  if (window.__psySkin) return;
  window.__psySkin = 1;

  const $ = s => document.querySelector(s);
  const app = $("#app") || document.body;
  const pet = $("#pet");
  const bubble = $("#bubble");
  const title = $("#bubble-title");
  const detail = $("#bubble-detail");
  const menu = $("#pet-controls") || $("nav");
  const P = window.P || {};
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
  };
  const pick = list => list[Math.floor(Math.random() * list.length)];
  const today = () => new Date().toLocaleDateString("sv");

  /* ---------- theme toggle in the right-click menu ---------- */
  let themeButton = null;
  function setWarm(on) {
    document.body.classList.toggle("warm", on);
    store.set("ompSkinWarm", on ? "1" : "0");
    if (themeButton) themeButton.textContent = on ? "鸭黄主题：开" : "鸭黄主题：关";
  }
  if (menu) {
    themeButton = document.createElement("button");
    themeButton.type = "button";
    themeButton.addEventListener("click", () => {
      setWarm(!document.body.classList.contains("warm"));
      menu.hidden = true;
    });
    // Insert first: the patch addresses its own roam toggle by position from the end.
    menu.prepend(themeButton);
  }
  setWarm(store.get("ompSkinWarm") === "1");

  /* ---------- mirror the animation state onto <body> for CSS ---------- */
  let lastAnim = "";
  setInterval(() => {
    const anim = (P.s && P.s.animation) || "idle";
    if (anim !== lastAnim) {
      lastAnim = anim;
      document.body.dataset.anim = anim;
    }
  }, 250);

  /* ---------- little effects around the duck ---------- */
  function fx(chars, count, cls) {
    if (reduced.matches || !pet) return;
    const r = pet.getBoundingClientRect();
    const a = app.getBoundingClientRect();
    for (let i = 0; i < count; i++) {
      const el = document.createElement("span");
      el.className = "sk-fx" + (cls ? " " + cls : "");
      el.textContent = Array.isArray(chars) ? pick(chars) : chars;
      el.style.left = `${r.left - a.left + r.width * (0.28 + Math.random() * 0.44)}px`;
      el.style.top = `${r.top - a.top + r.height * (0.26 + Math.random() * 0.22)}px`;
      el.style.animationDelay = `${i * 110}ms`;
      el.style.setProperty("--dx", `${Math.round(Math.random() * 44 - 22)}px`);
      el.style.setProperty("--dy", `${Math.round(-16 - Math.random() * 24)}px`);
      if (cls === "star") el.style.color = pick(["#fbbf24", "#34d399", "#60a5fa", "#f472b6"]);
      app.append(el);
      setTimeout(() => el.remove(), 1700 + i * 110);
    }
  }

  // A short line next to the duck, only when no task bubble is showing.
  let sayEl = null;
  let sayTimer = 0;
  function chirp(text, sub) {
    if (bubble && !bubble.hidden) return;
    if (!sayEl) {
      sayEl = document.createElement("div");
      sayEl.className = "sk-say";
      app.append(sayEl);
    }
    sayEl.replaceChildren();
    const b = document.createElement("span");
    b.textContent = text;
    sayEl.append(b);
    if (sub) {
      const s = document.createElement("small");
      s.textContent = sub;
      sayEl.append(s);
    }
    sayEl.classList.remove("on");
    void sayEl.offsetWidth;
    sayEl.classList.add("on");
    clearTimeout(sayTimer);
    sayTimer = setTimeout(() => sayEl.classList.remove("on"), 2600);
  }

  /* ---------- pat the duck: double-click; poke too much and its head hurts ---------- */
  const PAT_LINES = ["嘿嘿，再摸一下～", "嘎～好舒服", "头好像没那么痛了", "你也辛苦啦", "嘎？"];
  const pokes = [];
  let sulkUntil = 0;
  let lastUp = { t: 0, x: 0, y: 0 };
  let down = { x: 0, y: 0 };

  function patCount() {
    let rec = { d: today(), n: 0 };
    try {
      const saved = JSON.parse(store.get("ompSkinPats") || "null");
      if (saved && saved.d === rec.d) rec = saved;
    } catch { /* ignore */ }
    rec.n += 1;
    store.set("ompSkinPats", JSON.stringify(rec));
    return rec.n;
  }

  function pat() {
    const now = Date.now();
    if (now < sulkUntil) return;
    pokes.push(now);
    while (pokes.length && now - pokes[0] > 5000) pokes.shift();
    if (pokes.length >= 5) {
      pokes.length = 0;
      sulkUntil = now + 6000;
      P.play && P.play("running");
      fx(["💫", "💢"], 3, "star");
      chirp("别戳了，头更痛了……");
      return;
    }
    const n = patCount();
    P.play && P.play("waving");
    fx("♥", 3);
    chirp(pick(PAT_LINES), `今天被摸了 ${n} 次`);
  }

  if (pet) {
    pet.addEventListener("pointerdown", e => {
      down = { x: e.screenX, y: e.screenY };
    });
    pet.addEventListener("pointerup", e => {
      if (e.button !== 0) return;
      if (Math.abs(e.screenX - down.x) + Math.abs(e.screenY - down.y) > 6) return; // a drag, not a click
      const now = performance.now();
      const near = Math.abs(e.screenX - lastUp.x) + Math.abs(e.screenY - lastUp.y) < 12;
      if (now - lastUp.t < 380 && near) {
        lastUp = { t: 0, x: 0, y: 0 };
        pat();
      } else {
        lastUp = { t: now, x: e.screenX, y: e.screenY };
      }
    });
  }

  /* ---------- finished: show how long it took, and a small burst ---------- */
  if (bubble && title) {
    const WORK = new Set(["tool", "info", "approval", "retry", "review", "error"]);
    let workStart = 0;
    let doneSuffix = "";
    let lastKind = "";

    const fmt = ms => {
      const s = Math.round(ms / 1000);
      if (s < 60) return `${s} 秒`;
      const m = Math.floor(s / 60);
      if (m < 60) return `${m} 分 ${String(s % 60).padStart(2, "0")} 秒`;
      return `${Math.floor(m / 60)} 小时 ${m % 60} 分`;
    };
    const decorate = () => {
      if (bubble.dataset.kind !== "completed" || !doneSuffix) return;
      const text = title.textContent || "";
      if (!text.includes("用时")) title.textContent = `${text} · ${doneSuffix}`;
    };
    const onChange = () => {
      const kind = bubble.hidden ? "" : bubble.dataset.kind || "";
      if (WORK.has(kind) && !workStart) {
        workStart = Date.now();
        doneSuffix = "";
      }
      if (kind === "completed" && lastKind !== "completed" && workStart) {
        const ms = Date.now() - workStart;
        workStart = 0;
        doneSuffix = ms >= 3000 ? `用时 ${fmt(ms)}` : "";
        fx(["✦", "★", "✧"], 7, "star");
      }
      lastKind = kind;
      decorate();
    };
    new MutationObserver(onChange).observe(bubble, { attributes: true, attributeFilter: ["data-kind", "hidden"] });
    new MutationObserver(decorate).observe(title, { childList: true, characterData: true, subtree: true });
    onChange();
  }

  /* ---------- task step progress segments (Task B) ---------- */
  if (bubble && detail) {
    const STEP_KINDS = new Set(["tool", "info", "retry", "approval"]);
    const STEP_RE = /^第 (\d+) 步(?: · 失败 (\d+))?(?: · (.*))?$/;
    const stepsEl = document.createElement("div");
    stepsEl.className = "sk-steps";
    stepsEl.hidden = true;
    const lblEl = document.createElement("span");
    lblEl.className = "sk-steps-lbl";
    const moreEl = document.createElement("span");
    moreEl.className = "sk-steps-more";
    moreEl.textContent = "…";
    moreEl.hidden = true;
    const barEl = document.createElement("div");
    barEl.className = "sk-steps-bar";
    const failEl = document.createElement("span");
    failEl.className = "sk-steps-fail";
    failEl.hidden = true;
    stepsEl.append(lblEl, moreEl, barEl, failEl);
    const metaEl = bubble.querySelector(".bubble-meta");
    if (metaEl && metaEl.nextSibling) bubble.insertBefore(stepsEl, metaEl.nextSibling);
    else bubble.append(stepsEl);

    let lastStripped = null;
    let lastCount = -1;
    let lastFail = -1;

    const renderSteps = (n, fails) => {
      const segs = Math.min(n, 8);
      if (n !== lastCount) {
        lblEl.textContent = `第 ${n} 步`;
        moreEl.hidden = n <= 8;
        barEl.replaceChildren();
        for (let i = 0; i < segs; i++) {
          const s = document.createElement("span");
          s.className = i === segs - 1 ? "sk-seg cur" : "sk-seg";
          barEl.append(s);
        }
        lastCount = n;
      }
      if (fails !== lastFail) {
        failEl.hidden = fails <= 0;
        if (fails > 0) failEl.textContent = `失败 ${fails}`;
        lastFail = fails;
      }
      stepsEl.hidden = false;
    };

    const syncSteps = () => {
      const kind = bubble.hidden ? "" : bubble.dataset.kind || "";
      if (!STEP_KINDS.has(kind)) {
        stepsEl.hidden = true;
        lastStripped = null;
        return;
      }
      const raw = detail.textContent || "";
      const m = STEP_RE.exec(raw);
      if (m) {
        const n = Math.max(1, parseInt(m[1], 10));
        const fails = m[2] ? parseInt(m[2], 10) : 0;
        const rest = (m[3] || "").trim();
        renderSteps(n, fails);
        lastStripped = rest;
        if (detail.textContent !== rest) detail.textContent = rest;
        detail.hidden = !rest;
        return;
      }
      if (lastStripped !== null && raw === lastStripped) {
        stepsEl.hidden = false;
        return;
      }
      lastStripped = null;
      stepsEl.hidden = true;
    };

    new MutationObserver(syncSteps).observe(bubble, { attributes: true, attributeFilter: ["data-kind", "hidden"] });
    new MutationObserver(syncSteps).observe(detail, { childList: true, characterData: true, subtree: true });
    syncSteps();
  }

  /* ---------- subagent one-line summary (Task C) ---------- */
  const bgToggle = $("#background-toggle");
  const bgList = $("#background-bubbles");
  const bgCount = $("#background-count");
  if (bgToggle && bgList) {
    const bgHeader = bgToggle.querySelector("header");
    const bgHeading = bgToggle.querySelector(".group-heading");
    const bgStrong = bgToggle.querySelector(".group-heading strong");
    const bgChevron = bgToggle.querySelector(".bubble-chevron");

    const dotsEl = document.createElement("span");
    dotsEl.className = "sk-dots";
    dotsEl.setAttribute("aria-hidden", "true");
    if (bgHeading) bgHeading.append(dotsEl);

    const maxTimeEl = document.createElement("span");
    maxTimeEl.className = "sk-max-time";
    maxTimeEl.hidden = true;
    if (bgHeader) {
      if (bgChevron) bgHeader.insertBefore(maxTimeEl, bgChevron);
      else bgHeader.append(maxTimeEl);
    }

    const parseElapsedSec = text => {
      const s = (text || "").trim();
      if (!/^\d+(?::\d{2}){1,2}$/.test(s)) return -1;
      const parts = s.split(":").map(Number);
      return parts.reduce((acc, v) => acc * 60 + v, 0);
    };

    let lastDotSig = "";
    const syncSubagents = () => {
      const cards = [...bgList.children].filter(el => el.classList && el.classList.contains("background-bubble"));
      const fallbackN = bgCount ? parseInt(bgCount.textContent || "0", 10) || 0 : 0;
      const count = cards.length > 0 ? cards.length : fallbackN;

      if (bgStrong && count > 0) {
        const label = `${count} 个子代理在帮忙`;
        if (bgStrong.textContent !== label) bgStrong.textContent = label;
      }

      const focusFlags = [];
      let bestSec = -1;
      let bestText = "";
      for (const card of cards) {
        const st = card.querySelector("strong");
        const isFocus = !!(st && (st.textContent || "").trim().startsWith("🍅"));
        card.classList.toggle("sk-focus", isFocus);
        focusFlags.push(isFocus ? "1" : "0");
        const tm = card.querySelector("time");
        if (tm && !tm.hidden) {
          const tText = (tm.textContent || "").trim();
          const sec = parseElapsedSec(tText);
          if (sec > bestSec) {
            bestSec = sec;
            bestText = tText;
          }
        }
      }

      const dotSig = `${count}:${focusFlags.slice(0, 6).join("")}`;
      if (dotSig !== lastDotSig) {
        dotsEl.replaceChildren();
        const shown = Math.min(count, 6);
        for (let i = 0; i < shown; i++) {
          const d = document.createElement("span");
          d.className = focusFlags[i] === "1" ? "sk-dot focus" : "sk-dot";
          d.style.animationDelay = `${i * 180}ms`;
          dotsEl.append(d);
        }
        if (count > 6) {
          const more = document.createElement("span");
          more.className = "sk-dots-more";
          more.textContent = `+${count - 6}`;
          dotsEl.append(more);
        }
        lastDotSig = dotSig;
      }

      if (bestSec >= 0 && bestText) {
        maxTimeEl.textContent = `最久 ${bestText}`;
        maxTimeEl.hidden = false;
      } else {
        maxTimeEl.hidden = true;
      }
    };

    new MutationObserver(syncSubagents).observe(bgList, { childList: true, subtree: true, characterData: true });
    if (bgCount) new MutationObserver(syncSubagents).observe(bgCount, { childList: true, characterData: true, subtree: true });
    setInterval(syncSubagents, 1000);
    syncSubagents();
  }
})();
