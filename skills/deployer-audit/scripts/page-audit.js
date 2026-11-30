// page-audit.js — self-contained in-page UI audit probe.
// Usage: run this whole file as JavaScript in the page, with whatever mechanism your
// browser tool provides for page-JS execution. It needs no framework, no build step
// and no network access; drop it in as-is.
// One run = one page, one viewport, one theme. Run it after the page settles and
// again after every state change. Returns JSON with counts, findings, the capture
// timestamp (for log correlation) and any internal probe errors.
// Findings are heuristics: confirm each one visually before reporting it as fact.
(() => {
  const MAX_PER_TYPE = 4;
  const MAX_TOTAL = 120;
  const findings = [];
  const counts = { critical: 0, major: 0, minor: 0 };
  const seen = new Set();
  const probeErrors = [];

  const path = (el) => {
    if (!el || el.nodeType !== 1) return "";
    try {
      if (el.id && document.querySelectorAll("#" + CSS.escape(el.id)).length === 1) return "#" + CSS.escape(el.id);
    } catch (_) {}
    const parts = [];
    let n = el;
    for (let i = 0; i < 5 && n && n.nodeType === 1 && n !== document.documentElement; i++) {
      let s = n.tagName.toLowerCase();
      const cls = [...(n.classList || [])].filter((c) => /^[A-Za-z][\w-]*$/.test(c)).slice(0, 2);
      if (cls.length) s += "." + cls.join(".");
      const p = n.parentElement;
      if (p) {
        const sibs = [...p.children].filter((x) => x.tagName === n.tagName);
        if (sibs.length > 1) s += ":nth-of-type(" + (sibs.indexOf(n) + 1) + ")";
      }
      parts.unshift(s);
      n = n.parentElement;
    }
    return parts.join(" > ");
  };

  const vis = (el) => {
    if (!el || el.nodeType !== 1 || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const cs = getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden" && cs.visibility !== "collapse" && !(parseFloat(cs.opacity) <= 0.01);
  };

  // shown is like vis but does not require a non-zero box, so invisible controls
  // (empty buttons, zero-size links) still get audited. getClientRects is empty for
  // anything inside a display:none subtree, which is what we want to skip.
  const shown = (el) => {
    if (!el || el.nodeType !== 1 || !el.isConnected || el.getClientRects().length === 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.visibility !== "collapse" && !(parseFloat(cs.opacity) <= 0.01);
  };

  const accName = (el) => {
    if (!el || el.nodeType !== 1) return "";
    const aria = (el.getAttribute("aria-label") || "").trim();
    if (aria) return aria;
    const lb = el.getAttribute("aria-labelledby");
    if (lb) {
      const t = lb.split(/\s+/).map((id) => (document.getElementById(id) || {}).textContent || "").join(" ").trim();
      if (t) return t;
    }
    if (el.labels && el.labels.length) {
      const t = [...el.labels].map((l) => l.textContent || "").join(" ").trim();
      if (t) return t;
    }
    if (el.tagName === "IMG") return (el.getAttribute("alt") || "").trim();
    if (el.tagName === "INPUT" && /^(submit|button|reset)$/i.test(el.type)) return (el.value || "").trim();
    const txt = (el.innerText || "").replace(/\s+/g, " ").trim();
    if (txt) return txt;
    return (el.getAttribute("title") || "").trim();
  };

  const push = (type, severity, el, detail) => {
    if (findings.length >= MAX_TOTAL) return;
    if (findings.filter((f) => f.type === type).length >= MAX_PER_TYPE) return;
    const sel = path(el);
    const key = type + "|" + sel + "|" + detail;
    if (seen.has(key)) return;
    seen.add(key);
    let rect = null;
    if (el && el.getBoundingClientRect) {
      const r = el.getBoundingClientRect();
      rect = [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
    }
    findings.push({
      type,
      severity,
      selector: sel,
      text: accName(el).slice(0, 90),
      detail: String(detail).slice(0, 300),
      rect,
    });
    counts[severity] = (counts[severity] || 0) + 1;
  };

  const run = (fn) => {
    try {
      fn();
    } catch (e) {
      probeErrors.push((e && e.message) || String(e));
    }
  };

  const body = document.body;
  const main = document.querySelector("main,[role=main]") || body;
  const bodyText = body ? (body.innerText || "").slice(0, 30000) : "";
  const de = document.documentElement;

  // 1. Pages that are visibly an error/crash surface.
  run(() => {
    const devOverlay = document.querySelector(
      "#webpack-dev-server-client-overlay,vite-error-overlay,.nextjs-container-errors,#__next-build-watcher,[data-nextjs-toast]"
    );
    if (devOverlay) return push("error-overlay", "critical", devOverlay, "Framework error overlay is showing");
    const rx = /(something went wrong|unhandled (?:error|exception)|application error|internal server error|failed to fetch|network ?error|chunkloaderror|loading chunk .* failed|hydration failed|this page could not be found|page not found|error boundary)/i;
    const m = bodyText.match(rx);
    if (m) push("error-surface", "critical", main, 'Page shows error text: "' + m[0] + '"');
  });

  // 2. Blank / unrendered page (route that never painted, or a shell with no data).
  run(() => {
    const txt = (main.innerText || "").replace(/\s+/g, " ").trim();
    const media = main.querySelectorAll("img,svg,canvas,video,picture").length;
    const dialog = document.querySelector("dialog[open],[role=dialog]");
    if (txt.length < 15 && media === 0 && !dialog) {
      push("blank-page", "critical", main, "Main content is empty (" + txt.length + " chars, no media, no dialog)");
    }
  });

  // 3. Leaked template / JS values in visible copy.
  run(() => {
    const m = bodyText.match(/\b(undefined|NaN|\[object Object\])\b/);
    if (m) push("undefined-text", "major", main, 'Literal "' + m[0] + '" rendered in the page');
    const t = bodyText.match(/\{\{[^}]{1,40}\}\}|<%[-=]?|\$\{[^}]{1,40}\}/);
    if (t) push("template-leak", "major", main, 'Unrendered template token: "' + t[0] + '"');
  });

  // 4. Raw i18n keys instead of translated copy (leaf nodes with dotted keys).
  run(() => {
    const sel = "button,a,h1,h2,h3,h4,label,span,td,th,li,p,option";
    let n = 0;
    for (const el of document.querySelectorAll(sel)) {
      if (n >= 1200) break;
      n++;
      if (!vis(el) || el.childElementCount > 0) continue;
      const t = (el.innerText || "").trim();
      if (t.length < 3 || t.length > 60) continue;
      if (/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+){2,}$/.test(t)) push("raw-i18n-key", "major", el, 'Unresolved key: "' + t + '"');
    }
  });

  // 5. Images that failed to load.
  run(() => {
    for (const img of document.images) {
      if (!vis(img)) continue;
      if (!img.getAttribute("src") && !img.currentSrc) {
        push("broken-image", "major", img, "<img> has no src");
      } else if (img.complete && img.naturalWidth === 0) {
        push("broken-image", "major", img, "Image failed to load: " + (img.currentSrc || img.src).slice(0, 150));
      }
    }
    let alt = 0;
    for (const img of document.images) {
      if (alt >= 3) break;
      if (vis(img) && !img.hasAttribute("alt")) {
        alt++;
        push("missing-alt", "minor", img, "Image has no alt attribute");
      }
    }
  });

  // 6. Horizontal overflow (mobile breakage).
  run(() => {
    const over = de.scrollWidth - de.clientWidth;
    if (over <= 2) return;
    const culprits = [];
    for (const el of document.body.querySelectorAll("*")) {
      if (culprits.length >= 3) break;
      if (!vis(el)) continue;
      if (getComputedStyle(el).position === "fixed") continue;
      if (el.getBoundingClientRect().right > de.clientWidth + 2) culprits.push(el);
    }
    push("horizontal-overflow", "major", culprits[0] || de, "Page scrolls horizontally by " + over + "px; widest: " + (culprits.map(path).join(" | ") || "unknown"));
  });

  // 7. Text clipped without an ellipsis (truncated labels, cut rows).
  run(() => {
    let n = 0;
    for (const el of document.querySelectorAll("h1,h2,h3,p,span,td,li,button,a,label")) {
      if (n >= 1200) break;
      n++;
      if (!vis(el)) continue;
      const cs = getComputedStyle(el);
      const hidden = cs.overflow === "hidden" || cs.overflowY === "hidden";
      const cut = el.scrollHeight - el.clientHeight;
      if (hidden && cut > 6 && el.clientHeight > 0 && cs.textOverflow !== "ellipsis") {
        push("clipped-content", "minor", el, "Content clipped by " + cut + "px with no ellipsis");
      }
    }
  });

  // 8. Loaders / skeletons still on screen after settle (stuck loading state).
  run(() => {
    const sel = '[class*="skeleton" i],[class*="shimmer" i],[class*="spinner" i],[class*="loading" i],[role="progressbar"],[aria-busy="true"]';
    for (const el of document.querySelectorAll(sel)) {
      if (vis(el)) push("stuck-loading", "major", el, "Loading indicator still visible after the page settled");
    }
  });

  // 9. Controls with no accessible name, controls that render at 0x0, tiny tap targets.
  run(() => {
    const mobile = innerWidth <= 480;
    for (const el of document.querySelectorAll("input,select,textarea,button,a[href],summary,[role=button]")) {
      if (!shown(el)) continue;
      if (el.tagName === "INPUT" && el.type === "hidden") continue;
      const name = accName(el);
      const formControl = el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA";
      if (!name) push("unlabeled-control", formControl ? "major" : "minor", el, "<" + el.tagName.toLowerCase() + "> has no accessible name");
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) push("zero-size-control", "minor", el, "Control renders at " + Math.round(r.width) + "x" + Math.round(r.height) + "px (invisible or empty)");
      if (mobile && (r.width < 24 || r.height < 24)) {
        push("tiny-tap-target", "minor", el, "Tap target " + Math.round(r.width) + "x" + Math.round(r.height) + "px (<24px)");
      }
    }
  });

  // 10. Dead links.
  run(() => {
    for (const a of document.querySelectorAll("a[href]")) {
      const h = a.getAttribute("href");
      if (h === "#" || h === "" || /^javascript:(void|;)/i.test(h)) {
        if (vis(a)) push("dead-link", "minor", a, 'href="' + h + '"');
      }
    }
  });

  // 11. Full-viewport fixed element that may block clicks (leftover backdrop / banner).
  run(() => {
    let n = 0;
    for (const el of document.body.querySelectorAll("*")) {
      if (n >= 4000) break;
      n++;
      const cs = getComputedStyle(el);
      if (cs.position !== "fixed" || !vis(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < innerWidth * 0.9 || r.height < innerHeight * 0.9) continue;
      if (cs.pointerEvents === "none") continue;
      if (el.tagName === "DIALOG" || el.getAttribute("role") === "dialog") continue;
      if (el.querySelector('dialog,[role="dialog"]')) continue;
      push("fullscreen-overlay", "minor", el, "Fixed element covers " + Math.round(r.width) + "x" + Math.round(r.height) + "px with pointer events on (verify it is intended and dismissible)");
    }
  });

  // 12. Duplicate ids break labels / aria references.
  run(() => {
    const ids = {};
    let n = 0;
    for (const el of document.querySelectorAll("[id]")) {
      if (n >= 3000) break;
      n++;
      ids[el.id] = (ids[el.id] || 0) + 1;
    }
    for (const [id, c] of Object.entries(ids)) {
      if (c > 1) push("duplicate-id", "minor", document.getElementById(id), 'id="' + id + '" appears ' + c + " times");
    }
  });

  // 13. Text contrast below WCAG AA (solid backgrounds only; verify before reporting).
  run(() => {
    const parse = (s) => {
      const m = s && s.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\/\s]+([\d.]+))?\s*\)/);
      return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] } : null;
    };
    const lum = (c) => {
      const f = (v) => {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    };
    const bgOf = (el) => {
      let n = el;
      for (let i = 0; i < 8 && n; i++) {
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c && c.a >= 0.95) return { c, hasImage: getComputedStyle(n).backgroundImage !== "none" };
        n = n.parentElement;
      }
      return null;
    };
    let sampled = 0;
    for (const el of document.querySelectorAll("p,span,a,button,label,li,td,h1,h2,h3,h4")) {
      if (sampled >= 300) break;
      if (!vis(el) || el.childElementCount > 0) continue;
      const t = (el.innerText || "").trim();
      if (t.length < 2) continue;
      sampled++;
      const cs = getComputedStyle(el);
      const fg = parse(cs.color);
      const bg = bgOf(el);
      if (!fg || fg.a < 0.95 || !bg || bg.hasImage) continue;
      const L1 = lum(fg);
      const L2 = lum(bg.c);
      const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
      const size = parseFloat(cs.fontSize);
      const large = size >= 24 || (size >= 18.66 && +cs.fontWeight >= 700);
      const min = large ? 3 : 4.5;
      if (ratio < min) push("low-contrast", "minor", el, "contrast " + ratio.toFixed(2) + ":1 (needs " + min + ":1)");
    }
  });

  // 14. Document title usable for tabs / history / a11y.
  run(() => {
    const t = (document.title || "").trim();
    if (!t || /^(undefined|null|untitled|vite \+ react|react app|webpack app|document)$/i.test(t)) {
      push("page-title", "minor", document.head, 'Document title is "' + t + '"');
    }
  });

  // 15. API calls that failed or dragged (Resource Timing; responseStatus needs Chrome 109+).
  // Duplicates the network capture by design: the findings are already triaged.
  run(() => {
    const seenUrl = new Set();
    for (const e of performance.getEntriesByType("resource")) {
      if (!/fetch|xmlhttprequest/i.test(e.initiatorType) && !/[\/]api[\/]/.test(e.name)) continue;
      if (seenUrl.has(e.name)) continue;
      const status = e.responseStatus || 0;
      if (status >= 500) {
        seenUrl.add(e.name);
        push("api-5xx", "major", null, status + " " + e.name);
      } else if (e.duration > 2500) {
        seenUrl.add(e.name);
        push("slow-api", "minor", null, Math.round(e.duration) + "ms " + e.name);
      }
    }
  });

  const order = { critical: 0, major: 1, minor: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity]);

  return {
    url: location.href,
    title: document.title,
    capturedAt: new Date().toISOString(),
    viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio, scheme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light" },
    counts,
    total: findings.length,
    findings,
    probeErrors,
  };
})();
