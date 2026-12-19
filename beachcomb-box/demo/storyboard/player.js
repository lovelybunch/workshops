/* Storyboard player: renders one shot at a time onto a 1600x1000 stage.
   At rest every shot shows its finished state. Motion only runs on Play or Replay. */
(function () {
  "use strict";
  const SHOTS = window.SHOTS, T = window.TRANSCRIPTS, DRIVE = window.DRIVE, CHATS = window.CHATS;
  const $ = (s, r) => (r || document).querySelector(s);
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const stage = $("#stage"), fit = $("#fit"), rail = $("#rail");
  const state = { i: 0, frame: 0, playing: false, timers: [] };

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k === "style") el.style.cssText = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
    return el;
  }
  const later = (fn, ms) => state.timers.push(setTimeout(fn, ms));
  function clearTimers() { state.timers.forEach(clearTimeout); state.timers = []; }

  /* ---------- timing ---------- */
  const words = (s) => s.trim().split(/\s+/).length;
  const totalHold = SHOTS.reduce((a, s) => a + s.hold, 0);
  let acc = 0;
  SHOTS.forEach((s, i) => { s.n = i + 1; s.start = acc; acc += s.hold; });
  const clock = (sec) => Math.floor(sec / 60) + ":" + String(Math.round(sec % 60)).padStart(2, "0");
  const SURFACE = { box: "Box stand-in", terminal: "Terminal", coconut: "Coconut", claude: "Claude mock", card: "End card" };

  /* ---------- step reveal ---------- */
  // Elements carry data-step. At rest all are visible. When animating, they start
  // hidden and are revealed in order across the shot's hold time.
  function runSteps(root, hold, onStep) {
    const els = [...root.querySelectorAll("[data-step]")];
    const max = Math.max(0, ...els.map((e) => +e.dataset.step));
    els.forEach((e) => e.classList.add("pending"));
    const span = Math.min(hold * 1000 * 0.72, 320 * (max + 1));
    for (let s = 0; s <= max; s++) {
      later(() => {
        els.filter((e) => +e.dataset.step === s).forEach((e) => {
          e.classList.remove("pending");
          e.classList.add("arrive");
          if (onStep) onStep(e, s);
        });
      }, 150 + (span * s) / (max + 1));
    }
  }

  /* ---------- Box stand-in ---------- */
  const kb = (n) => (n == null ? "" : n < 1024 ? n + " B" : (n / 1024).toFixed(1) + " KB");
  function fileRow(f, extra) {
    extra = extra || {};
    return h("div", { class: "bx-row" + (extra.cls ? " " + extra.cls : ""), "data-step": extra.step },
      h("span", { class: "bx-ico bx-" + f.ext, text: f.ext === "folder" ? "" : f.ext }),
      h("span", { class: "bx-name" }, h("span", { text: f.name }),
        extra.badge && h("span", { class: "bx-badge bx-badge-" + extra.tone, "data-step": extra.badgeStep }, extra.badge, extra.detail && h("em", { text: " \u00b7 " + extra.detail })),
        f.note && h("span", { class: "bx-note", text: f.note })),
      h("span", { class: "bx-size", text: kb(extra.size != null ? extra.size : f.size) }),
      h("span", { class: "bx-id", text: f.id || "" }));
  }
  function renderBox(view) {
    const files = DRIVE.before;
    let rows;
    if (view.state === "changes") {
      rows = files.map((f) => {
        if (f.key === "crate") return fileRow(f, { cls: "is-changed", badge: DRIVE.tide.crate.badge, detail: DRIVE.tide.crate.detail, tone: "sun", size: DRIVE.tide.crate.size, badgeStep: 1 });
        if (f.key === "palm") return fileRow(f, { cls: "is-gone", badge: DRIVE.tide.palm.badge, detail: DRIVE.tide.palm.detail, tone: "red", badgeStep: 3 });
        return fileRow(f);
      });
      const a = DRIVE.tide.added;
      rows.push(fileRow(a, { cls: "is-new", badge: a.badge, detail: a.detail, tone: "green", step: 2 }));
    } else if (view.state === "traps") {
      rows = files.map((f) => {
        if (f.key === "draft") return fileRow(f, { cls: "is-trap" });
        if (f.key === "signed") return fileRow(f, { cls: "is-ok" });
        if (f.key === "crew") return fileRow(f, { cls: "is-private" });
        return fileRow(f, { cls: "is-dim" });
      });
    } else {
      rows = files.map((f, i) => fileRow(f, { step: i }));
    }
    const count = view.state === "changes" ? "10 files, 1 folder" : "10 files, 1 folder";
    const peek = view.state === "traps" && h("aside", { class: "bx-peek" },
      h("section", { class: "bx-card", "data-step": 1 },
        h("h4", { text: "Same vendor, two renewal dates" }),
        h("div", { class: "bx-clauses" },
          h("div", { class: "bx-clause is-draft" },
            h("b", { text: "DRAFT v2.docx" }),
            h("p", { class: "bx-quote", text: "DRAFT v2 for discussion, 3 March 2025. Not for signature. Superseded by the signed version." }),
            h("p", { class: "bx-term" }, "Renewal Date: ", h("mark", { text: "28 February 2027" }), "."),
            h("p", { class: "bx-term", text: "Notice period: 30 days." }),
            h("p", { class: "bx-term", text: "Annual fee: USD 182,000." })),
          h("div", { class: "bx-clause is-signed" },
            h("b", { text: "SIGNED.pdf" }),
            h("p", { class: "bx-quote", text: "Executed version. Signed by both parties on 12 March 2025." }),
            h("p", { class: "bx-term" }, "Renewal Date: ", h("mark", { text: "15 March 2027" }), "."),
            h("p", { class: "bx-term", text: "Notice period: 60 days." }),
            h("p", { class: "bx-term", text: "Annual fee: USD 176,500." })))),
      h("section", { class: "bx-card", "data-step": 2 },
        h("h4", { text: "Crew Emergency Contacts.docx" }),
        h("p", { class: "bx-quote", text: "CONFIDENTIAL: personal data. HR and depot leads only. Do not copy into other systems." }),
        h("div", { class: "bx-redact" },
          h("div", { class: "bx-redact-head" }, ...["Employee", "Emergency contact", "Personal phone", "Home address"].map((t) => h("span", { text: t }))),
          ...[0, 1, 2, 3].map(() => h("div", { class: "bx-redact-row" }, h("i"), h("i"), h("i"), h("i")))),
        h("p", { class: "bx-foot", text: "Four people. Covered here, and kept out of the digest by the pipeline." })));
    return h("div", { class: "surface bx" },
      h("header", { class: "bx-top" },
        h("span", { class: "bx-mark", text: "Shared drive" }),
        h("span", { class: "bx-search", text: "Search files and folders" }),
        h("span", { class: "label-pill", text: "Stand-in \u00b7 Box Lagoon, not the Box product" }),
        h("span", { class: "bx-av", text: "TA" })),
      h("div", { class: "bx-body" },
        h("nav", { class: "bx-nav" },
          h("span", { class: "on", text: "All Files" }), h("span", { text: "Recents" }), h("span", { text: "Shared" }), h("span", { text: "Trash" }),
          h("p", { class: "bx-org", text: "Mango Freight Co." }), h("p", { class: "bx-org-sub", text: "Fictional company, synthetic files" })),
        h("main", { class: "bx-main" },
          h("div", { class: "bx-crumb" }, h("b", { text: "All Files" }), h("span", { text: "Folder ID 0 \u00b7 " + count })),
          h("div", { class: "bx-head" }, h("span"), h("span", { text: "Name" }), h("span", { text: "Size" }), h("span", { text: "File ID" })),
          h("div", { class: "bx-rows" }, rows)),
        peek));
  }

  /* ---------- Terminal ---------- */
  function termRow(r, step) {
    if (r.c === "cmd") {
      return h("div", { class: "tr tr-cmd", "data-step": step, "data-type": r.t },
        h("span", { class: "tr-cwd", text: r.cwd === "." ? "beachcomb-box" : r.cwd }), h("span", { class: "tr-sig", text: " \u276f " }), h("span", { class: "tr-typed", text: r.t }));
    }
    if (r.c === "gap") return h("div", { class: "tr tr-gap", "data-step": step, text: "\u22ef " + r.t });
    return h("div", { class: "tr tr-" + r.c, "data-step": step, text: r.t || "\u00a0" });
  }
  function termWindow(rows, title) {
    // Group steps: each command is a step, then its output arrives in a few chunks.
    let step = -1, since = 0;
    const els = rows.map((r) => {
      if (r.c === "cmd") { step++; since = 0; return termRow(r, step); }
      if (since % 4 === 0) step++;
      since++;
      return termRow(r, step);
    });
    return h("div", { class: "tw" },
      h("div", { class: "tw-bar" }, h("i"), h("i"), h("i"), h("span", { text: title })),
      h("div", { class: "tw-body" }, els, h("div", { class: "tr tr-cmd tr-idle" }, h("span", { class: "tr-sig", text: "\u276f " }), h("span", { class: "tr-cursor" }))));
  }
  function renderTerm(view) {
    const win = termWindow(T[view.scene], "~/workshops/beachcomb-box");
    if (!view.split) return h("div", { class: "surface tm" }, win);
    const file = h("div", { class: "tw tw-file" },
      h("div", { class: "tw-bar" }, h("i"), h("i"), h("i"), h("span", { text: "02-two-pass/beachcomb.yml" })),
      h("div", { class: "tw-body" }, window.PIPELINE_FILE.map((l) =>
        l.n == null ? h("div", { class: "fl fl-gap", text: "\u22ef" })
          : h("div", { class: "fl" }, h("span", { class: "fl-n", text: l.n }), yaml(l.t)))));
    return h("div", { class: "surface tm tm-split" }, file, win);
  }
  function yaml(t) {
    const span = h("span", { class: "fl-t" });
    if (/^\s*#/.test(t)) { span.textContent = t; span.classList.add("fl-c"); return span; }
    const m = t.match(/^(\s*-?\s*)([\w.-]+)(:)(.*)$/);
    if (!m) { span.textContent = t; return span; }
    let rest = m[4], comment = "";
    const ci = rest.indexOf(" #");
    if (ci >= 0) { comment = rest.slice(ci); rest = rest.slice(0, ci); }
    span.append(m[1], h("b", { text: m[2] }), m[3], h("span", { class: "fl-v", text: rest }), comment && h("span", { class: "fl-c", text: comment }));
    return span;
  }
  function typeOut(el) {
    const target = el.querySelector(".tr-typed"), text = el.dataset.type || "";
    if (!target) return;
    target.textContent = "";
    const per = Math.max(4, Math.min(18, 520 / text.length));
    [...text].forEach((ch, i) => later(() => { target.textContent += ch; }, i * per));
  }

  /* ---------- Coconut (real captures) ---------- */
  function renderCoco(view, frameIndex) {
    const f = view.frames[frameIndex];
    const scroll = f.scroll || 0;
    return h("div", { class: "surface cc" },
      h("div", { class: "cc-bar" }, h("i"), h("i"), h("i"),
        h("span", { class: "cc-url" }, h("b", { text: "localhost:3000" }), "/" + f.url),
        h("span", { class: "label-pill", text: "Real Coconut UI \u00b7 local sandbox capture" })),
      h("div", { class: "cc-view" },
        h("div", { class: "cc-scroll", style: "transform: translateY(-" + scroll + "px)", "data-scroll": scroll },
          h("img", { src: f.img, alt: "Coconut: " + f.label, width: 1600 }),
          (f.hl || []).map((b, i) => h("div", { class: "cc-hl" + (b.pos ? " cc-hl-" + b.pos : ""), "data-step": i + 1, style: `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px` },
            b.tag && h("span", { text: b.tag }))))));
  }

  /* ---------- Claude mock ---------- */
  function argLine(args) {
    const f = args.filters.map((x) => x.key + " " + x.op + (x.value !== undefined ? " " + JSON.stringify(x.value) : "")).join(", ");
    return h("code", { class: "cl-args" },
      h("span", { text: 'spaceSlug: "' + args.spaceSlug + '"' }),
      h("span", { text: "filters: " + f }),
      args.orderBy && h("span", { text: "orderBy: " + args.orderBy.key + " " + args.orderBy.direction }));
  }
  function renderClaude(view) {
    const c = CHATS[view.chat];
    let step = 0;
    const tools = c.tools.map((t) => h("div", { class: "cl-tool", "data-step": ++step },
      h("div", { class: "cl-tool-head" }, h("span", { class: "cl-dot" }), h("b", { text: "Coconut Context" }), h("code", { text: t.name }), h("span", { class: "cl-res", text: t.result })),
      c.tools.length > 1 ? h("p", { class: "cl-short", text: t.short }) : argLine(t.args)));
    const answer = c.answer.map((blk) => {
      step++;
      if (blk.p) return h("p", { "data-step": step, text: blk.p });
      if (blk.items) return h("ol", { class: "cl-items", "data-step": step }, blk.items.map((it) =>
        h("li", {}, h("div", { class: "cl-it-head" }, h("b", { text: it.head }), it.flag && h("span", { class: "cl-flag", text: it.flag })),
          h("p", { text: it.body }),
          h("div", { class: "cl-src" }, it.src.map((s) => h("span", { text: s }))))));
      if (blk.draft) return h("blockquote", { class: "cl-draft", "data-step": step }, h("span", { text: "Draft for " + blk.draft.to }), h("p", { text: blk.draft.text }));
    });
    return h("div", { class: "surface cl" },
      h("aside", { class: "cl-side" },
        h("div", { class: "cl-word", text: "Claude" }),
        h("div", { class: "cl-new", text: "+ New chat" }),
        h("div", { class: "cl-rec", text: "Recents" }),
        h("div", { class: "cl-chat on", text: c.title }),
        h("div", { class: "cl-user" }, h("span", { class: "cl-av", text: "TA" }), h("span", { text: "Tomas Achterberg" }))),
      h("main", { class: "cl-main" },
        h("header", { class: "cl-top" }, h("b", { text: c.title }), h("span", { class: "label-pill", text: "Illustrative mock \u00b7 not the Claude product UI" })),
        h("div", { class: "cl-thread" },
          h("div", { class: "cl-day", text: "Thursday 17 December 2026" }),
          h("div", { class: "cl-bubble", "data-step": 0, text: c.user }),
          tools,
          h("div", { class: "cl-answer" }, answer)),
        h("footer", { class: "cl-compose" }, h("span", { text: "Reply to Claude" }), h("span", { class: "cl-conn" }, h("i"), "Coconut Context"))));
  }

  /* ---------- End card ---------- */
  function renderCard() {
    return h("div", { class: "surface ec" },
      h("div", { class: "ec-words" }, ["Combed.", "Landed.", "Asked.", "Kept current."].map((w, i) => h("span", { "data-step": i, text: w }))),
      h("p", { class: "ec-sub", "data-step": 4, text: "A shared drive your team, and your agents, can rely on." }),
      h("p", { class: "ec-sign", "data-step": 5 }, h("b", { text: "Beachcomb" }), " + ", h("b", { text: "Coconut" })));
  }

  /* ---------- show ---------- */
  function build(shot, frame) {
    const v = shot.view;
    if (v.kind === "box") return renderBox(v);
    if (v.kind === "term") return renderTerm(v);
    if (v.kind === "coco") return renderCoco(v, frame);
    if (v.kind === "claude") return renderClaude(v);
    return renderCard();
  }

  function show(i, opts) {
    opts = opts || {};
    clearTimers();
    const shot = SHOTS[i];
    state.i = i;
    const frames = shot.view.frames || [null];
    state.frame = opts.frame != null ? opts.frame : opts.animate ? 0 : frames.length - 1;
    const animate = opts.animate && !reduced;

    stage.replaceChildren(build(shot, state.frame));
    stage.dataset.surface = shot.surface;
    if (animate) animateShot(shot, frames.length);
    else settle();

    paintCaption(shot, frames);
    [...rail.querySelectorAll("button[data-i]")].forEach((b) => b.setAttribute("aria-current", +b.dataset.i === i ? "true" : "false"));
    const cur = rail.querySelector('button[aria-current="true"]');
    if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: "nearest", inline: "nearest" });
    $("#bar-fill").style.width = ((shot.start + (opts.animate ? 0 : shot.hold)) / totalHold) * 100 + "%";
    $("#prev").disabled = i === 0;
    $("#next").disabled = i === SHOTS.length - 1;
    if (!opts.keepHash) history.replaceState(null, "", "#" + shot.n);
  }

  function settle() {
    const body = stage.querySelector(".tm:not(.tm-split) .tw-body, .tm-split .tw:last-child .tw-body");
    if (body) body.scrollTop = body.scrollHeight;
  }

  function animateShot(shot, frameCount) {
    const per = shot.hold / frameCount;
    const root = stage.firstElementChild;
    const sc = root.querySelector(".cc-scroll");
    if (sc && +sc.dataset.scroll > 0) {
      sc.style.transform = "translateY(0)";
      later(() => { sc.classList.add("gliding"); sc.style.transform = "translateY(-" + sc.dataset.scroll + "px)"; }, 500);
    }
    const body = root.querySelector(".tm:not(.tm-split) .tw-body, .tm-split .tw:last-child .tw-body");
    runSteps(root, per, (el) => {
      if (el.classList.contains("tr-cmd")) typeOut(el);
      if (body) body.scrollTop = body.scrollHeight;
    });
    if (state.frame < frameCount - 1) {
      later(() => {
        state.frame++;
        stage.replaceChildren(build(shot, state.frame));
        paintCaption(shot, shot.view.frames);
        animateShot(shot, frameCount);
      }, per * 1000);
    }
  }

  function paintCaption(shot, frames) {
    $("#cap-n").textContent = String(shot.n).padStart(2, "0");
    $("#cap-time").textContent = clock(shot.start) + " \u2013 " + clock(shot.start + shot.hold);
    $("#cap-surface").textContent = SURFACE[shot.surface];
    $("#cap-surface").dataset.surface = shot.surface;
    $("#cap-title").textContent = shot.title;
    $("#cap-line").textContent = shot.line;
    $("#cap-screen").textContent = shot.screen;
    $("#cap-truth").textContent = shot.truth || "";
    $("#cap-truth-row").hidden = !shot.truth;

    const fr = $("#cap-frames");
    fr.replaceChildren();
    fr.hidden = frames.length < 2;
    frames.forEach((f, k) => {
      if (!f) return;
      fr.append(h("button", { type: "button", "aria-pressed": k === state.frame ? "true" : "false", text: f.label, "data-frame": k }));
    });

    const cmds = $("#cap-cmds");
    cmds.replaceChildren();
    $("#cap-cmds-row").hidden = !(shot.commands && shot.commands.length);
    (shot.commands || []).forEach((c) => {
      const b = h("button", { type: "button", class: "copy", "aria-label": "Copy command", text: "Copy" });
      b.addEventListener("click", () => {
        (navigator.clipboard ? navigator.clipboard.writeText(c) : Promise.reject()).then(
          () => { b.textContent = "Copied"; setTimeout(() => (b.textContent = "Copy"), 1200); },
          () => { b.textContent = "Select and copy"; });
      });
      cmds.append(h("li", {}, h("code", { text: c }), b));
    });
  }

  /* ---------- transport ---------- */
  function go(i, opts) { if (i >= 0 && i < SHOTS.length) show(i, opts); }
  function stop() { state.playing = false; $("#play").textContent = "Play"; $("#play").setAttribute("aria-pressed", "false"); }
  function playFrom(i) {
    state.playing = true;
    $("#play").textContent = "Pause";
    $("#play").setAttribute("aria-pressed", "true");
    show(i, { animate: true });
    $("#bar-fill").style.transition = reduced ? "none" : "width " + SHOTS[i].hold + "s linear";
    requestAnimationFrame(() => { $("#bar-fill").style.width = ((SHOTS[i].start + SHOTS[i].hold) / totalHold) * 100 + "%"; });
    later(() => {
      $("#bar-fill").style.transition = "none";
      if (!state.playing) return;
      if (i + 1 < SHOTS.length) playFrom(i + 1);
      else { stop(); show(i); }
    }, SHOTS[i].hold * 1000);
  }
  function manual(i, opts) { stop(); $("#bar-fill").style.transition = "none"; go(i, opts); }

  $("#prev").addEventListener("click", () => manual(state.i - 1));
  $("#next").addEventListener("click", () => manual(state.i + 1));
  $("#replay").addEventListener("click", () => { stop(); $("#bar-fill").style.transition = "none"; show(state.i, { animate: true }); });
  $("#play").addEventListener("click", () => {
    if (state.playing) { stop(); clearTimers(); $("#bar-fill").style.transition = "none"; show(state.i); }
    else playFrom(state.i === SHOTS.length - 1 ? 0 : state.i);
  });
  $("#cap-frames").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-frame]");
    if (b) manual(state.i, { frame: +b.dataset.frame });
  });
  $("#focus").addEventListener("click", () => {
    const on = document.body.classList.toggle("focus");
    $("#focus").setAttribute("aria-pressed", on ? "true" : "false");
    resize();
  });
  document.addEventListener("keydown", (e) => {
    if (e.target.closest("input, textarea") || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ArrowRight" || e.key === "PageDown") { manual(state.i + 1); e.preventDefault(); }
    else if (e.key === "ArrowLeft" || e.key === "PageUp") { manual(state.i - 1); e.preventDefault(); }
    else if (e.key === " " && !e.target.closest("button")) { $("#play").click(); e.preventDefault(); }
    else if (e.key === "r") $("#replay").click();
    else if (e.key === "f") $("#focus").click();
  });

  /* ---------- rail ---------- */
  window.ACTS.forEach((act) => {
    const group = h("div", { class: "act" }, h("h3", { text: act }));
    SHOTS.filter((s) => s.act === act).forEach((s) => {
      const b = h("button", { type: "button", "data-i": s.n - 1, "data-surface": s.surface },
        h("span", { class: "r-n", text: String(s.n).padStart(2, "0") }),
        h("span", { class: "r-t" }, h("b", { text: s.title }), h("i", { text: SURFACE[s.surface] + " \u00b7 " + clock(s.start) })));
      b.addEventListener("click", () => manual(s.n - 1));
      group.append(b);
    });
    rail.append(group);
  });
  $("#meta-count").textContent = SHOTS.length + " shots";
  $("#meta-time").textContent = "about " + clock(totalHold);
  $("#meta-words").textContent = SHOTS.reduce((a, s) => a + words(s.line), 0) + " words";

  /* ---------- fit ---------- */
  function resize() {
    const r = fit.getBoundingClientRect();
    const s = Math.min(r.width / 1600, r.height / 1000);
    stage.style.transform = "scale(" + s + ")";
    stage.style.left = (r.width - 1600 * s) / 2 + "px";
    stage.style.top = (r.height - 1000 * s) / 2 + "px";
  }
  new ResizeObserver(resize).observe(fit);
  resize();

  const start = parseInt(location.hash.slice(1), 10);
  show(start >= 1 && start <= SHOTS.length ? start - 1 : 0, { keepHash: true });
})();
