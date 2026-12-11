/* js/equip-timeline.js
   Animation for the "Company Milestones" timeline (partials/equip-timeline.html).
   Loaded by about.html AFTER the partial has been inserted into #timeline-slot.
   All IDs/classes are namespaced "eqt-" to match the partial. */
(() => {
  function eqtInit(root) {
    /* ==========================================================
       CONFIG — timings in ms
       ========================================================== */
    const TOTAL_DURATION  = 30000;
    const LINE_DRAW_START = 1800;
    const LINE_DRAW_END   = 26500;
    const NODE_R          = 71;

    /* Ribbon centre-line in the 1920 x 1080 design space; passes through every node centre */
    const RIBBON_D =
      "M -30 1004 C 60 985 120 935 163 877 " +      // 2015
      "C 260 865 360 840 467 813 " +                // 2019
      "C 560 785 650 760 731 737 " +                // 2020
      "C 820 715 900 700 986 680 " +                // 2021
      "C 975 560 1020 490 1144 485 " +              // 2022
      "C 1270 470 1340 540 1377 635 " +             // 2024
      "C 1430 610 1490 560 1555 509 " +             // 2025
      "C 1620 530 1690 600 1759 662 " +             // 2026
      "C 1820 650 1880 625 1990 585";               // exit

    /* dir  : 'up' = text above the stem dot, 'down' = text below
       dotY : y of the small stem dot
       yearX/yearY : year label position;  textX/textY : x and first-line baseline
       '' in lines = a blank spacer line (paragraph break) */
    const milestones = [
      { year:"2015", icon:"i-train",  cx:163,  cy:877, dir:"up",   dotY:763, yearX:84,   yearY:668, textX:83,   textY:703,
        lines:["First client","trained in STATA."] },
      { year:"2019", icon:"i-rocket", cx:467,  cy:813, dir:"down", dotY:916, yearX:411,  yearY:968, textX:406,  textY:998,
        lines:["Official launch of","Equip with 1 staff","and 5 projects."] },
      { year:"2020", icon:"i-team",   cx:731,  cy:737, dir:"up",   dotY:635, yearX:664,  yearY:526, textX:617,  textY:557,
        lines:["Staff grew to 3, set up 4","departments (RPM,","DSS, WTS and BDS)."] },
      { year:"2021", icon:"i-audit",  cx:986,  cy:680, dir:"down", dotY:781, yearX:929,  yearY:838, textX:930,  textY:873,
        lines:["Launched auditing","of accounts."] },
      { year:"2022", icon:"i-deal",   cx:1144, cy:485, dir:"up",   dotY:366, yearX:1076, yearY:252, textX:1029, textY:284,
        lines:["We helped SMEs to","get over two Billion","Kwacha investment."] },
      { year:"2024", icon:"i-globe",  cx:1377, cy:635, dir:"down", dotY:742, yearX:1322, yearY:802, textX:1268, textY:835,
        lines:["Staff grew to 10, we","now have worked on","over 70 projects in","Malawi and other","countries."] },
      { year:"2025", icon:"i-org",    cx:1555, cy:509, dir:"up",   dotY:400, yearX:1481, yearY:198, textX:1401, textY:230,
        lines:["We rebranded and moved","to our new office.","","We introduced the Data","Division and the Marketing","department"] },
      { year:"2026", icon:"i-growth", cx:1759, cy:662, dir:"down", dotY:771, yearX:1696, yearY:822, textX:1630, textY:860,
        lines:["Our staff has grown by","80%.","","We have implemented","close to 20 projects,","including development","of national strategies"] }
    ];
    const LINE_H = 28.8;

    /* ==========================================================
       HELPERS
       ========================================================== */
    const $ = id => document.getElementById(id);
    const NS = "http://www.w3.org/2000/svg";
    const svgEl = (tag, attrs = {}, parent) => {
      const el = document.createElementNS(NS, tag);
      for (const k in attrs) el.setAttribute(k, attrs[k]);
      if (parent) parent.appendChild(el);
      return el;
    };
    const clamp = (v, a = 0, b = 1) => Math.min(Math.max(v, a), b);
    const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
    const easeOutBack = t => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
    const seg = (ms, start, dur) => clamp((ms - start) / dur);

    const mq = window.matchMedia("(max-width: 900px), (max-aspect-ratio: 1/1)");
    const isMobile = () => mq.matches;

    /* ==========================================================
       DESKTOP SCENE SETUP
       ========================================================== */
    const ribbon = $("eqt-ribbon"), track = $("eqt-ribbon-track"), comet = $("eqt-comet"), layer = $("eqt-milestones-layer");
    ribbon.setAttribute("d", RIBBON_D);
    track.setAttribute("d", RIBBON_D);
    ribbon.style.strokeDasharray = 1000;
    ribbon.style.strokeDashoffset = 1000;
    const totalLen = ribbon.getTotalLength();

    /* How far along the ribbon each node sits -> nodes pop exactly as the line arrives */
    function lengthAtPoint(x, y) {
      let best = 0, bestD = Infinity;
      for (let i = 0; i <= 2000; i++) {
        const p = ribbon.getPointAtLength((i / 2000) * totalLen);
        const d = (p.x - x) ** 2 + (p.y - y) ** 2;
        if (d < bestD) { bestD = d; best = i / 2000; }
      }
      return best;
    }

    const items = milestones.map(m => {
      const up = m.dir === "up";
      const sign = up ? -1 : 1;
      const frac = lengthAtPoint(m.cx, m.cy);
      const lead = (NODE_R + 24) / totalLen;
      const trigger = LINE_DRAW_START + clamp(frac - lead) * (LINE_DRAW_END - LINE_DRAW_START);

      const g = svgEl("g", { class: "eqt-node" }, layer);

      // stem + end dot
      const stemFromY = m.cy + sign * NODE_R;
      const stemLen = Math.abs(m.dotY - stemFromY);
      const stem = svgEl("line", { x1: m.cx, y1: stemFromY, x2: m.cx, y2: m.dotY,
        stroke: "#a8935a", "stroke-width": 3, "stroke-linecap": "round" }, g);
      stem.style.strokeDasharray = stemLen;
      stem.style.strokeDashoffset = stemLen;
      const endDot = svgEl("g", { transform: `translate(${m.cx} ${m.dotY}) scale(0)` }, g);
      svgEl("circle", { r: 7.5, fill: "#a8935a" }, endDot);

      // node: pulse + ring + icon
      const nodeG = svgEl("g", { transform: `translate(${m.cx} ${m.cy})` }, g);
      const hover = svgEl("g", { class: "eqt-node-hover" }, nodeG);
      const pulse = svgEl("circle", { r: NODE_R, fill: "none", stroke: "#c2ad78", "stroke-width": 2.5, opacity: 0 }, nodeG);
      const pop = svgEl("g", { transform: "scale(0)" }, hover);
      const ring = svgEl("circle", { class: "eqt-node-ring", r: NODE_R - 2, fill: "#f3efe8", "fill-opacity": 0,
        stroke: "#a8935a", "stroke-width": 4, pathLength: 100, transform: "rotate(-90)" }, pop);
      ring.style.strokeDasharray = 100;
      ring.style.strokeDashoffset = 100;
      const iconWrap = svgEl("g", { opacity: 0 }, pop);
      const iconInner = svgEl("g", { transform: "scale(0.7)" }, iconWrap);
      const use = svgEl("use", { x: -48, y: -48, width: 96, height: 96, class: "eqt-icon" }, iconInner);
      use.setAttribute("href", "#eqt-" + m.icon);

      // year + description (each line animates separately; '' = blank spacer)
      const yearG = svgEl("g", { opacity: 0 }, g);
      const yearT = svgEl("text", { class: "eqt-year", x: m.yearX, y: m.yearY, "font-size": 44 }, yearG);
      yearT.textContent = m.year;

      const lineGs = [];
      m.lines.forEach((str, i) => {
        if (!str) return;
        const lg = svgEl("g", { opacity: 0 }, g);
        const t = svgEl("text", { class: "eqt-desc", x: m.textX, y: m.textY + i * LINE_H, "font-size": 25 }, lg);
        t.textContent = str;
        lineGs.push({ g: lg, i });
      });

      return { m, up, trigger, stem, stemLen, endDot, pop, ring, iconWrap, iconInner, pulse, yearG, lineGs };
    });

    const T = { t1: $("eqt-t1g"), t2: $("eqt-t2g"), rule: $("eqt-t-rule"), t3: $("eqt-t3g"), t4: $("eqt-t4g") };
    const ruleLen = 732;
    T.rule.style.strokeDasharray = ruleLen;
    T.rule.style.strokeDashoffset = ruleLen;

    /* ==========================================================
       MOBILE SETUP
       ========================================================== */
    const mList = $("eqt-m-list"), mFill = $("eqt-m-fill");
    const mobileItems = items.map(it => {
      // blank lines split the text into paragraphs
      const paras = []; let cur = [];
      it.m.lines.forEach(l => { if (l === "") { if (cur.length) paras.push(cur.join(" ")); cur = []; } else cur.push(l); });
      if (cur.length) paras.push(cur.join(" "));
      const li = document.createElement("li");
      li.className = "eqt-m-item";
      li.innerHTML =
        `<span class="eqt-m-node"><svg viewBox="0 0 64 64" aria-hidden="true"><use href="#eqt-${it.m.icon}"/></svg></span>` +
        `<div class="eqt-m-card"><span class="eqt-m-year">${it.m.year}</span>` +
        paras.map(p => `<p class="eqt-m-desc">${p}</p>`).join("") + `</div>`;
      mList.appendChild(li);
      return { el: li, trigger: it.trigger };
    });

    /* ==========================================================
       RENDER
       ========================================================== */
    let elapsed = 0, lastTs = null, isPlaying = false, hasTriggered = false;
    let targetScrollY = window.pageYOffset, isUserScrolling = false;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    addEventListener("touchstart", () => { isUserScrolling = true; }, { passive: true });
    addEventListener("wheel",      () => { isUserScrolling = true; }, { passive: true });

    function fadeSlide(g, p, dx, dy) {
      g.setAttribute("opacity", p);
      g.setAttribute("transform", `translate(${(1 - p) * dx} ${(1 - p) * dy})`);
    }

    function renderFrame(ms) {
      // title
      fadeSlide(T.t1, easeOutCubic(seg(ms, 150, 900)), 0, 34);
      fadeSlide(T.t2, easeOutCubic(seg(ms, 380, 900)), 0, 34);
      T.rule.style.strokeDashoffset = ruleLen * (1 - easeOutCubic(seg(ms, 800, 900)));
      fadeSlide(T.t3, easeOutCubic(seg(ms, 1000, 800)), 0, 18);
      fadeSlide(T.t4, easeOutCubic(seg(ms, 1200, 800)), 0, 18);

      // ribbon + comet
      const progress = seg(ms, LINE_DRAW_START, LINE_DRAW_END - LINE_DRAW_START);
      ribbon.style.strokeDashoffset = 1000 * (1 - progress);
      const head = ribbon.getPointAtLength(progress * totalLen);
      comet.setAttribute("cx", head.x);
      comet.setAttribute("cy", head.y);
      comet.setAttribute("opacity", progress <= 0 ? 0 : seg(ms, LINE_DRAW_START, 400) * (1 - seg(ms, LINE_DRAW_END, 700)));

      // nodes
      items.forEach(it => {
        const lt = ms - it.trigger;
        if (lt <= 0) {
          it.pop.setAttribute("transform", "scale(0)");
          it.ring.style.strokeDashoffset = 100;
          it.ring.setAttribute("fill-opacity", 0);
          it.iconWrap.setAttribute("opacity", 0);
          it.pulse.setAttribute("opacity", 0);
          it.stem.style.strokeDashoffset = it.stemLen;
          it.endDot.setAttribute("transform", `translate(${it.m.cx} ${it.m.dotY}) scale(0)`);
          it.yearG.setAttribute("opacity", 0);
          it.lineGs.forEach(l => l.g.setAttribute("opacity", 0));
          return;
        }
        it.pop.setAttribute("transform", `scale(${0.35 + 0.65 * easeOutBack(seg(lt, 0, 600))})`);
        it.ring.style.strokeDashoffset = 100 * (1 - easeOutCubic(seg(lt, 0, 800)));
        it.ring.setAttribute("fill-opacity", easeOutCubic(seg(lt, 150, 500)));

        const iconP = seg(lt, 300, 600);
        it.iconWrap.setAttribute("opacity", easeOutCubic(iconP));
        it.iconInner.setAttribute("transform", `scale(${0.7 + 0.3 * easeOutBack(iconP)})`);

        const pulseP = seg(lt, 100, 1000);
        it.pulse.setAttribute("transform", `scale(${1 + pulseP * 0.55})`);
        it.pulse.setAttribute("opacity", (1 - pulseP) * 0.7);

        it.stem.style.strokeDashoffset = it.stemLen * (1 - easeOutCubic(seg(lt, 450, 550)));
        it.endDot.setAttribute("transform", `translate(${it.m.cx} ${it.m.dotY}) scale(${easeOutBack(seg(lt, 900, 450))})`);

        fadeSlide(it.yearG, easeOutCubic(seg(lt, 1000, 700)), 0, it.up ? 20 : -20);
        it.lineGs.forEach((l, k) => fadeSlide(l.g, easeOutCubic(seg(lt, 1300 + k * 140, 650)), 18, 0));
      });

      // mobile
      mFill.style.height = `${progress * 100}%`;
      let active = null;
      mobileItems.forEach(mi => {
        if (ms >= mi.trigger) { mi.el.classList.add("eqt-revealed"); active = mi.el; }
        else mi.el.classList.remove("eqt-revealed");
      });
      if (isMobile() && isPlaying && active && !isUserScrolling) {
        const r = active.getBoundingClientRect();
        targetScrollY = r.top + pageYOffset - innerHeight / 2 + r.height / 2;
      }
    }

    function tick(ts) {
      if (!lastTs) lastTs = ts;
      const delta = ts - lastTs;
      lastTs = ts;
      if (isPlaying) {
        elapsed = Math.min(elapsed + delta, TOTAL_DURATION);
        renderFrame(elapsed);
        if (elapsed >= TOTAL_DURATION) isPlaying = false;
      }
      if (isMobile() && isPlaying && !isUserScrolling) {
        const cur = pageYOffset, diff = targetScrollY - cur;
        if (Math.abs(diff) > 0.5) scrollTo(0, cur + diff * 0.08);
      }
      requestAnimationFrame(tick);
    }

    function startOrReplay() {
      isUserScrolling = false;
      lastTs = null;
      if (reduceMotion) { elapsed = TOTAL_DURATION; isPlaying = false; renderFrame(TOTAL_DURATION); return; }
      elapsed = 0;
      isPlaying = true;
      renderFrame(0);
    }

    new IntersectionObserver(entries => {
      entries.forEach(e => { if (e.isIntersecting && !hasTriggered) { hasTriggered = true; startOrReplay(); } });
    }, { threshold: 0.4 }).observe($("equip-evolution"));

    $("eqt-btn-replay-desktop").addEventListener("click", startOrReplay);
    $("eqt-btn-replay-mobile").addEventListener("click", startOrReplay);

    renderFrame(0);
    requestAnimationFrame(tick);
  }

  /* Boot: wait until the partial's markup is in the page, then start. */
  let started = false;
  function tryStart() {
    if (started) return true;
    const root = document.getElementById("equip-evolution");
    if (!root || !document.getElementById("eqt-ribbon")) return false;
    started = true;
    eqtInit(root);
    return true;
  }
  if (tryStart()) return;
  const mo = new MutationObserver(() => { if (tryStart()) mo.disconnect(); });
  mo.observe(document.documentElement, { childList: true, subtree: true });
  setTimeout(() => {
    mo.disconnect();
    if (!tryStart()) console.error("[equip-timeline] #equip-evolution / #eqt-ribbon not found. Check that partials/equip-timeline.html loaded (Network tab).");
  }, 8000);
})();