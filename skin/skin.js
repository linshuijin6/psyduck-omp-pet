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

  /* ---------- theme & bond buttons in the right-click menu ---------- */
  let themeButton = null;
  let bondButton = null;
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

    bondButton = document.createElement("button");
    bondButton.type = "button";
    bondButton.addEventListener("click", () => {
      const b = loadBond();
      const info = bondSummary(b);
      chirp(info.title, info.sub, true);
      menu.hidden = true;
    });
    menu.prepend(bondButton);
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

  // A short line next to the duck, normally only when no task bubble is showing (force overrides for level-up / menu click).
  let sayEl = null;
  let sayTimer = 0;
  function chirp(text, sub, force = false) {
    if (!force && bubble && !bubble.hidden) return;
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
    sayTimer = setTimeout(() => sayEl.classList.remove("on"), 3000);
  }

  /* ---------- intimacy / bond system (Task E) ---------- */
  const BOND_LEVELS = [
    { lv: 1, min: 0, reward: "基础陪伴" },
    { lv: 2, min: 30, reward: "摸头新增 4 句专属台词" },
    { lv: 3, min: 100, reward: "摸头 30% 跳跃 + 5 颗爱心" },
    { lv: 4, min: 250, reward: "空闲时随机说贴心话" },
    { lv: 5, min: 500, reward: "金色爱心 · 最好的朋友" },
  ];
  const PAT_LINES = ["嘿嘿，再摸一下～", "嘎～好舒服", "头好像没那么痛了", "你也辛苦啦", "嘎？"];
  const PAT_LINES_LV2 = [
    "就知道你会来找我玩～",
    "有你在旁边写代码超安心",
    "嘎嘎～今天也要开心哦",
    "偷偷给你加满好运 buff！",
  ];
  const IDLE_CARE_LINES = [
    "坐久啦，记得眨眨眼喝口水～",
    "偷偷看你一眼，状态不错嘛",
    "嘎～需要我帮忙加油打气吗？",
    "伸个懒腰，肩膀放松一下吧",
    "随时叫我，我一直在这儿陪你",
    "今天也辛苦啦，记得劳逸结合",
  ];

  function levelForPts(pts) {
    let lv = 1;
    for (const item of BOND_LEVELS) {
      if (pts >= item.min) lv = item.lv;
    }
    return lv;
  }

  function loadBond() {
    const d = today();
    let rec = { pts: 0, day: d, dayPat: 0, lv: 1, dayChirp: 0 };
    try {
      const raw = JSON.parse(store.get("ompSkinBond") || "null");
      if (raw && typeof raw === "object") {
        rec.pts = Math.max(0, Number(raw.pts) || 0);
        rec.lv = Math.max(1, Number(raw.lv) || levelForPts(rec.pts));
        if (raw.day === d) {
          rec.dayPat = Math.max(0, Number(raw.dayPat) || 0);
          rec.dayChirp = Math.max(0, Number(raw.dayChirp) || 0);
        }
      }
    } catch { /* ignore */ }
    return rec;
  }

  function saveBond(rec) {
    store.set("ompSkinBond", JSON.stringify(rec));
  }

  function bondSummary(rec) {
    const next = BOND_LEVELS.find(x => x.lv === rec.lv + 1);
    if (!next) {
      return {
        label: `亲密度 Lv${rec.lv} · ${rec.pts} MAX`,
        title: `亲密度 Lv${rec.lv} · ${rec.pts} 分`,
        sub: "最好的朋友 · 已解锁全部奖励",
      };
    }
    return {
      label: `亲密度 Lv${rec.lv} · ${rec.pts}/${next.min}`,
      title: `亲密度 Lv${rec.lv} · ${rec.pts}/${next.min}`,
      sub: `Lv${next.lv} 解锁：${next.reward}`,
    };
  }

  function refreshBondMenu() {
    if (!bondButton) return;
    bondButton.textContent = bondSummary(loadBond()).label;
  }

  function addBond(delta, isPat = false) {
    const rec = loadBond();
    if (isPat) {
      if (rec.dayPat >= 20) return { rec, leveledUp: false };
      rec.dayPat += 1;
    }
    rec.pts += delta;
    const nextLv = levelForPts(rec.pts);
    const leveledUp = nextLv > rec.lv;
    if (leveledUp) rec.lv = nextLv;
    saveBond(rec);
    refreshBondMenu();
    if (leveledUp) {
      const info = BOND_LEVELS.find(x => x.lv === rec.lv);
      chirp(`亲密度升到 Lv${rec.lv} 啦！`, info ? `已解锁：${info.reward}` : undefined, true);
      fx(["✦", "★", "✧"], 7, "star");
    }
    return { rec, leveledUp };
  }

  refreshBondMenu();
  if (menu) {
    new MutationObserver(() => {
      if (!menu.hidden) refreshBondMenu();
    }).observe(menu, { attributes: true, attributeFilter: ["hidden"] });
  }

  // Lv4 idle care chirp: every 20-40 min when idle & no bubble, max 6 per day
  function scheduleIdleCare() {
    const delayMs = (20 + Math.random() * 20) * 60_000;
    setTimeout(() => {
      try {
        const rec = loadBond();
        const anim = (P.s && P.s.animation) || "idle";
        const noBubble = !bubble || bubble.hidden;
        if (rec.lv >= 4 && rec.dayChirp < 6 && anim === "idle" && noBubble && (!menu || menu.hidden)) {
          rec.dayChirp += 1;
          saveBond(rec);
          chirp(pick(IDLE_CARE_LINES), rec.lv >= 5 ? "最好的朋友" : undefined);
        }
      } catch { /* ignore */ }
      scheduleIdleCare();
    }, delayMs);
  }
  scheduleIdleCare();

  /* ---------- pat the duck: double-click; poke too much and its head hurts ---------- */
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
    const { rec, leveledUp } = addBond(1, true);
    const anim = rec.lv >= 3 && Math.random() < 0.3 ? "jumping" : "waving";
    const hearts = rec.lv >= 3 ? 5 : 3;
    const heartCls = rec.lv >= 5 ? "gold" : "";
    P.play && P.play(anim);
    fx("♥", hearts, heartCls);
    if (!leveledUp) {
      const pool = rec.lv >= 2 ? [...PAT_LINES, ...PAT_LINES_LV2] : PAT_LINES;
      const sub = rec.lv >= 5 ? `最好的朋友 · 今天被摸了 ${n} 次` : `今天被摸了 ${n} 次`;
      chirp(pick(pool), sub);
    }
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
        addBond(2, false);
      }
      if (kind === "say" && lastKind !== "say") {
        addBond(1, false);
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
