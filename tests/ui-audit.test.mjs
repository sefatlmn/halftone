import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import test from "node:test";
import { chromium } from "playwright";

const ROOT = resolve(new URL("..", import.meta.url).pathname);
const MIME_TYPES = {
  ".css": "text/css",
  ".gif": "image/gif",
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

function startStaticServer() {
  const server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url, "http://127.0.0.1").pathname);
      const relative = pathname === "/" ? "index.html" : pathname.slice(1);
      const file = resolve(ROOT, relative);
      if (file !== ROOT && !file.startsWith(`${ROOT}${sep}`)) {
        response.writeHead(403).end("Forbidden");
        return;
      }
      const body = await readFile(file);
      response.writeHead(200, {
        "Cache-Control": "no-store",
        "Content-Type": MIME_TYPES[extname(file).toLowerCase()] || "application/octet-stream",
      });
      response.end(body);
    } catch (error) {
      response.writeHead(error.code === "ENOENT" ? 404 : 500).end(error.code === "ENOENT" ? "Not found" : "Server error");
    }
  });
  return new Promise((resolveServer, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolveServer(server));
  });
}

test("UI audit: landmarks, editors, live theme tokens, focus preservation, folds, seek scrub, and touch layout", async () => {
  const server = await startStaticServer();
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/index.html`;
  const browser = await chromium.launch({ headless: true });

  try {
    // 1. Desktop light -> dark live checks
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: "light" });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.stack || String(err)));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    await page.goto(baseUrl, { waitUntil: "load", timeout: 30_000 });
    await page.waitForFunction(() => Boolean(window.__hp?.p), null, { timeout: 15_000 });

    // Single <main>, single <h1>, and non-skipping heading outline
    const landmarks = await page.evaluate(() => {
      const levels = [...document.querySelectorAll("h1, h2, h3, h4, h5, h6")].map((el) =>
        Number(el.tagName.slice(1)),
      );
      const skips = [];
      for (let i = 1; i < levels.length; i++) {
        if (levels[i] - levels[i - 1] > 1) skips.push(`${levels[i - 1]}->${levels[i]}`);
      }
      return {
        mains: document.querySelectorAll("main").length,
        mainClass: document.querySelector("main")?.className,
        h1s: document.querySelectorAll("h1").length,
        h1Text: document.querySelector("h1")?.textContent?.trim(),
        skips,
      };
    });
    assert.equal(landmarks.mains, 1);
    assert.equal(landmarks.mainClass, "workarea");
    assert.equal(landmarks.h1s, 1);
    assert.ok(landmarks.h1Text.includes("Halftone"));
    assert.deepEqual(landmarks.skips, [], `Heading outline must not skip levels: ${landmarks.skips.join(", ")}`);

    await page.click("#btn-demo");
    await page.waitForFunction(() => Boolean(window.__hp?.srcImage), null, { timeout: 15_000 });

    // Gradient editor: swatch syncs handle & preset/swatches have aria-label
    await page.selectOption("#prestage-select select", "gradient-map");
    const gradCheck = await page.evaluate(() => {
      const preset = document.querySelector(".grad-preset");
      const swatches = [...document.querySelectorAll(".grad-swatches input[type='color']")];
      const handles = [...document.querySelectorAll(".grad-stop")];
      swatches[0].value = "#00ff00";
      swatches[0].dispatchEvent(new Event("input", { bubbles: true }));
      return {
        presetLabel: preset?.getAttribute("aria-label"),
        swatchLabels: swatches.map((s) => s.getAttribute("aria-label")),
        handleBg: handles[0]?.style.background,
      };
    });
    assert.ok(gradCheck.presetLabel, "Gradient preset select must have aria-label");
    assert.ok(gradCheck.swatchLabels.every(Boolean), "Gradient color swatches must have aria-label");
    assert.equal(gradCheck.handleBg, "rgb(0, 255, 0)", "Swatch input must sync handle background");

    // Curve editor: uses --paper-2 in light mode (#ddd8ca -> 221,216,202) and dark mode (#100d0a -> 16,13,10)
    await page.selectOption("#prestage-select select", "tone");
    const lightCurve = await page.evaluate(() => {
      const cv = document.querySelector(".curve-pad");
      const px = [...cv.getContext("2d").getImageData(10, 10, 1, 1).data];
      const seg = document.querySelector(".seg--curve");
      const btns = [...seg.querySelectorAll("button")];
      return {
        px,
        role: seg.getAttribute("role"),
        label: seg.getAttribute("aria-label"),
        pressed: btns.map((b) => b.getAttribute("aria-pressed")),
      };
    });
    assert.deepEqual(lightCurve.px, [221, 216, 202, 255], "Curve pad background should match light --paper-2");
    assert.equal(lightCurve.role, "group");
    assert.ok(lightCurve.label);
    assert.deepEqual(lightCurve.pressed, ["true", "false", "false", "false"]);

    // Filmstrip SVG motifs use var(--...) and update computed color on live theme switch
    const lightMotifFill = await page.evaluate(() => {
      const g = document.querySelector("#films .film:nth-child(2) svg g");
      return {
        rawFill: g?.getAttribute("fill"),
        computedFill: getComputedStyle(g).fill,
      };
    });
    assert.equal(lightMotifFill.rawFill, "var(--accent)");
    assert.equal(lightMotifFill.computedFill, "rgb(245, 65, 41)");

    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForTimeout(50);

    const darkTokens = await page.evaluate(() => {
      const cv = document.querySelector(".curve-pad");
      const px = [...cv.getContext("2d").getImageData(10, 10, 1, 1).data];
      const g = document.querySelector("#films .film:nth-child(2) svg g");
      return {
        curvePx: px,
        motifComputedFill: getComputedStyle(g).fill,
      };
    });
    assert.deepEqual(darkTokens.curvePx, [16, 13, 10, 255], "Curve pad must redraw with dark --paper-2 on live theme change");
    assert.equal(darkTokens.motifComputedFill, "rgb(251, 92, 71)", "Filmstrip SVG motif must update fill on live theme change");

    // Slot B checked toggle knob uses --on-accent-2 (rgb(21, 18, 13))
    await page.click('.abtog__btn[data-slot="B"]');
    await page.click("#films .film:nth-child(2)"); // Halftone (CMYK split toggle is checked)
    const slotBKnob = await page.evaluate(() => {
      const track = document.querySelector("#param2-controls .toggle input:checked + .toggle__track");
      return getComputedStyle(track, "::after").backgroundColor;
    });
    assert.equal(slotBKnob, "rgb(21, 18, 13)", "Slot B checked toggle knob must use --on-accent-2");

    // rebuildOnChange preserves focus on Halftone toggle & Pixel Sort select
    await page.click('.abtog__btn[data-slot="A"]');
    await page.click("#films .film:nth-child(2)"); // Halftone
    const toggleFocusPreserved = await page.evaluate(() => {
      const input = document.querySelector('#param-controls input[aria-label="CMYK split"]');
      input.focus();
      input.click();
      return document.activeElement?.getAttribute("aria-label");
    });
    assert.equal(toggleFocusPreserved, "CMYK split", "CMYK split toggle must keep focus after rebuild");

    await page.click("#films .film:nth-child(10)"); // Pixel Sort
    const selectFocusPreserved = await page.evaluate(() => {
      const sel = document.querySelector('#param-controls select[aria-label="Intervals"]');
      sel.focus();
      sel.value = "edge";
      sel.dispatchEvent(new Event("change", { bubbles: true }));
      return document.activeElement?.getAttribute("aria-label");
    });
    assert.equal(selectFocusPreserved, "Intervals", "Intervals select must keep focus after rebuild");

    // Collapsing a rail section sets .block-fold.inert === true and updates aria-label
    const foldResult = await page.evaluate(() => {
      const btn = document.querySelector(".block:first-child .fold");
      const fold = document.getElementById("fold-source");
      btn.click();
      const collapsed = {
        expanded: btn.getAttribute("aria-expanded"),
        label: btn.getAttribute("aria-label"),
        inert: fold.inert,
      };
      btn.click();
      const restored = {
        expanded: btn.getAttribute("aria-expanded"),
        label: btn.getAttribute("aria-label"),
        inert: fold.inert,
      };
      return { collapsed, restored };
    });
    assert.deepEqual(foldResult.collapsed, { expanded: "false", label: "Expand Source", inert: true });
    assert.deepEqual(foldResult.restored, { expanded: "true", label: "Collapse Source", inert: false });

    // Scrubbing #media-seek during animated GIF playback is not overwritten while dragging
    const scrubResult = await page.evaluate(async () => {
      const { makeDisposal2Gif } = await import("./tests/gif-fixtures.js");
      const blob = makeDisposal2Gif();
      const file = new File([blob], "scrub.gif", { type: "image/gif" });
      const dt = new DataTransfer();
      dt.items.add(file);
      const input = document.querySelector("#file-input");
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      const t0 = performance.now();
      while (window.__hp.mediaKind !== "gif" && performance.now() - t0 < 10000) {
        await new Promise((r) => setTimeout(r, 25));
      }
      const seek = document.querySelector("#media-seek");
      seek.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      seek.value = "0.25";
      seek.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 130));
      const valWhileHeld = seek.value;
      seek.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      seek.dispatchEvent(new Event("change", { bubbles: true }));
      return { valWhileHeld };
    });
    assert.equal(scrubResult.valWhileHeld, "0.25", "Seek slider must not be overwritten by playback pump while held");

    assert.deepEqual(errors, [], `Unexpected desktop console/page errors: ${errors.join("\n")}`);
    await ctx.close();

    // 2. Touch & responsive layout checks on phone (390x844) and short landscape (812x375)
    for (const vp of [
      { name: "phone", width: 390, height: 844 },
      { name: "short-landscape", width: 812, height: 375 },
    ]) {
      const tCtx = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        hasTouch: true,
      });
      const tPage = await tCtx.newPage();
      const tErrors = [];
      tPage.on("pageerror", (err) => tErrors.push(err.stack || String(err)));
      tPage.on("console", (msg) => {
        if (msg.type() === "error") tErrors.push(msg.text());
      });

      await tPage.goto(baseUrl, { waitUntil: "load", timeout: 30_000 });
      await tPage.waitForFunction(() => Boolean(window.__hp?.p), null, { timeout: 15_000 });

      const emptyCheck = await tPage.evaluate(() => {
        const frame = document.querySelector(".stage-frame").getBoundingClientRect();
        const inner = document.querySelector(".empty-inner").getBoundingClientRect();
        return {
          overflowX: document.documentElement.scrollWidth > window.innerWidth,
          overflowY: document.documentElement.scrollHeight > window.innerHeight,
          emptyFitsFrame:
            inner.top >= frame.top - 1 &&
            inner.bottom <= frame.bottom + 1 &&
            inner.left >= frame.left - 1 &&
            inner.right <= frame.right + 1,
        };
      });
      assert.equal(emptyCheck.overflowX, false, `${vp.name}: horizontal overflow`);
      assert.equal(emptyCheck.overflowY, false, `${vp.name}: vertical overflow`);
      assert.equal(emptyCheck.emptyFitsFrame, true, `${vp.name}: .empty-inner clipped inside .stage-frame`);

      // Load GIF so #media-controls and #btn-export/#xpanel-close are visible and testable
      await tPage.evaluate(async () => {
        const { makeDisposal2Gif } = await import("./tests/gif-fixtures.js");
        const blob = makeDisposal2Gif();
        const file = new File([blob], "touch.gif", { type: "image/gif" });
        const dt = new DataTransfer();
        dt.items.add(file);
        const input = document.querySelector("#file-input");
        input.files = dt.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
        const t0 = performance.now();
        while (window.__hp.mediaKind !== "gif" && performance.now() - t0 < 10000) {
          await new Promise((r) => setTimeout(r, 25));
        }
      });
      await tPage.click("#films .film:nth-child(2)"); // Halftone (shows Rnd / Reset tools)
      await tPage.waitForTimeout(80);

      const layoutCheck = await tPage.evaluate(() => {
        const frame = document.querySelector(".stage-frame").getBoundingClientRect();
        const proof = document.querySelector(".proof").getBoundingClientRect();
        const minDims = (sel) => {
          const el = document.querySelector(sel);
          const r = el.getBoundingClientRect();
          return { w: r.width, h: r.height };
        };
        return {
          proofFitsFrame:
            proof.top >= frame.top - 1 &&
            proof.bottom <= frame.bottom + 1 &&
            proof.left >= frame.left - 1 &&
            proof.right <= frame.right + 1,
          targets: {
            uploadBtn: minDims("#btn-upload-2"),
            demoBtn: minDims("#btn-demo-2"),
            abToggle: minDims(".abtog__btn"),
            swapBtn: minDims("#btn-swap"),
            foldBtn: minDims(".fold"),
            rndTool: minDims("#btn-randomize"),
            resetTool: minDims("#btn-reset"),
            mediaPlay: minDims("#media-play"),
          },
        };
      });
      assert.equal(layoutCheck.proofFitsFrame, true, `${vp.name}: proof clipped inside .stage-frame`);
      for (const name of ["foldBtn", "rndTool", "resetTool", "mediaPlay"]) {
        const dims = layoutCheck.targets[name];
        assert.ok(dims.h >= 43.5, `${vp.name}: ${name} height ${dims.h} < 44px`);
      }
      for (const name of ["uploadBtn", "demoBtn", "abToggle", "swapBtn"]) {
        const dims = layoutCheck.targets[name];
        assert.ok(dims.h < 44, `${vp.name}: ${name} height ${dims.h} should stay compact (< 44px)`);
      }

      await tPage.click("#btn-export");
      const closeBox = await tPage.evaluate(() => {
        const r = document.querySelector("#xpanel-close").getBoundingClientRect();
        return { w: r.width, h: r.height };
      });
      assert.ok(closeBox.h < 44, `${vp.name}: #xpanel-close should stay compact (< 44px)`);
      await tPage.keyboard.press("Escape");

      assert.deepEqual(tErrors, [], `Unexpected ${vp.name} console/page errors: ${tErrors.join("\n")}`);
      await tCtx.close();
    }
  } finally {
    await browser.close();
    await new Promise((r) => server.close(r));
  }
});
