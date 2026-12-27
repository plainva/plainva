/*
 * Plainva boot guard.
 *
 * WHY THIS FILE EXISTS AT ALL
 * A blank window is the worst failure this app can have: it tells the user
 * nothing and it tells us nothing. It happened twice — v0.3.0 (a module-level
 * read evaluated before its dependency in the production bundle) and issue #46
 * (a regular expression the installed WebKit cannot parse). Both times the
 * window opened, no JavaScript ran, and the screenshot showed white.
 *
 * WHY IT IS NOT A MODULE
 * When the module graph fails to PARSE, nothing inside it runs — including any
 * error handling it carries. apps/mobile/src/main.tsx is the content model for
 * this file, not the technical one: it lives inside a module and would be dead
 * in exactly the case it is meant to report. This file is a classic script,
 * plain ES5, no imports, no dependencies, so that it survives an engine that
 * refuses the bundle.
 *
 * WHY public/ AND NOT AN INLINE <script>
 * The app runs under "default-src 'self'" with no 'unsafe-inline' for scripts
 * (see tauri.conf.json), so an inline script is blocked by the CSP. Files in
 * public/ are copied verbatim by Vite — no bundling, no transpiling, no
 * minification — which is also what keeps the ES5 in here actually ES5.
 *
 * The supported floor is Safari 16.4, which on macOS means the system: an app
 * embeds WKWebView, a system component that moves with OS updates — NOT with
 * Safari.app, which on an unsupported Mac can run years ahead of it. Monterey
 * stops at Safari 15.6.1 however current its Safari is (issue #46 measured
 * exactly that), so the floor is macOS 13.3 — Ventura shipped with 16.1 and
 * only reached 16.4 at 13.3. This probe still measures the engine itself,
 * because no version number can be trusted to describe it. A ratchet
 * (src/floorConsistency.test.ts) keeps the numbers in build.target,
 * minimumSystemVersion and the docs from drifting apart.
 * See the workspace plan "WebView-Untergrenze".
 */
(function () {
  "use strict";

  var OVERLAY_ID = "plainva-boot-failure";
  /* Long enough that a cold start on a slow disk is not called a failure,
     short enough that nobody sits in front of a white window wondering. */
  var STARTUP_GRACE_MS = 8000;

  /* What is on screen: null, "unsupported" or "startup". */
  var shown = null;
  var errors = [];
  /* How many of those errors arrived while nothing had rendered yet. Only
     such an error is a boot failure, and it is counted when it ARRIVES: by
     the guard's next look the app may have rendered, and the bare number of
     errors cannot tell a boot failure from a failed request of the running
     app (open-items plan 3.91). */
  var bootErrors = 0;

  /* The app is up as soon as React has put anything into #root. That is the
     only mount signal available from outside the module graph — and it must be
     asked at the moment of the error, not cached: an error is only a BOOT
     failure while nothing has rendered. Afterwards a stray rejection (a failed
     sync, a token refresh) belongs in diagnostics, not over the whole app. */
  function appHasMounted() {
    var root = document.getElementById("root");
    return !!(root && root.firstElementChild);
  }

  /* The words a parse failure quotes its input with (V8 and JSC). Kept equal
     to MARKERS in packages/core/src/parseErrorText.ts by a test
     (apps/desktop/src/bootGuard.test.ts): this file cannot import it. A boot
     error that carries one may quote a stored secret's start, and "Copy
     details" puts it where a report to us takes it (follow-up N2b of
     geheimnis-im-parse-fehler). */
  var PARSE_EXCERPT_MARKERS = [
    " is not valid JSON",
    "Unexpected token '",
    " in JSON at position",
    'Unexpected identifier "',
    "Unrecognized token '",
    "Invalid escape character ",
    '" is not a valid unicode escape',
    'Parse error: "\\u',
  ];

  /* The word the core cuts an excerpt to (REDACTED in parseErrorText.ts;
     the same test keeps the two equal). */
  var REDACTED = "[REDACTED]";

  /* Two markers count only in the form a JSON parse failure gives them, as in
     the core: V8's "Unexpected token '" with its one character and excerpt
     ("Unexpected token 'G', \"...\""); alone it is a script's syntax error -
     most often a bundle part that came back as HTML ("Unexpected token '<'")
     - and stays readable: it is the failure this file is for. The old V8's
     " in JSON at position" only after "Unexpected token X". */
  var V8_HEAD = "Unexpected token '";
  var V8_HEAD_FORM = /^(?:[\uD800-\uDBFF][\uDC00-\uDFFF]|[\s\S])(?:$|', (?:\x22|\.\.\.\x22)|',(?: \.{0,3})?$)/;
  var OLD_TAIL = " in JSON at position";
  var OLD_HEAD_FORM = /Unexpected token (?:[\uD800-\uDBFF][\uDC00-\uDFFF]|[\s\S])$/;

  function quotesInput(text) {
    for (var i = 0; i < PARSE_EXCERPT_MARKERS.length; i++) {
      var marker = PARSE_EXCERPT_MARKERS[i];
      var at = text.indexOf(marker);
      while (at !== -1) {
        if (marker === V8_HEAD) {
          if (V8_HEAD_FORM.test(text.slice(at + marker.length, at + marker.length + 9))) return true;
        } else if (marker === OLD_TAIL) {
          if (OLD_HEAD_FORM.test(text.slice(Math.max(0, at - 19), at))) return true;
        } else {
          return true;
        }
        at = text.indexOf(marker, at + 1);
      }
    }
    return false;
  }

  /* Only the frames of a stack: V8's "    at ..." lines, JSC's "fn@url:1:2".
     V8 repeats the message in the stack's first line; that line goes too, and
     so does any line of the message: a raw excerpt may hold a line break and
     a line that looks like a frame (review F-G1). A line longer than any
     frame is no frame either, and is not looked at (F-G4: the old pattern
     backtracked over such a line in quadratic time). */
  var FRAME_MAX = 2000;
  function framesOnly(stack, message) {
    var lines = String(stack).split("\n");
    // The message's lines as keys, so a stack is read in one pass however
    // many lines either has (review N2: a list searched per line was
    // quadratic). The prefix keeps a line like "__proto__" an own key.
    var said = Object.create(null);
    var told = String(message).split("\n");
    for (var j = 0; j < told.length; j++) said["\u0000" + told[j]] = true;
    var kept = [];
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (line.length > FRAME_MAX || said["\u0000" + line] === true) continue;
      if (/^\s+at\s\S/.test(line) || /^[^\s\x22\x27]+:\d+:\d+$/.test(line)) kept.push(line);
    }
    return kept.join("\n");
  }

  function describe(value) {
    if (value && (value.stack || value.message)) {
      var name = String(value.name);
      if (quotesInput(name + "\n" + String(value.message) + "\n" + String(value.stack))) {
        if (quotesInput(name)) name = REDACTED;
        var frames = value.stack ? framesOnly(value.stack, value.message) : "";
        return frames && !quotesInput(frames) ? name + "\n" + frames : name;
      }
    }
    if (value && value.stack) return String(value.name) + ": " + String(value.message) + "\n" + String(value.stack);
    if (value && value.message) return String(value.name) + ": " + String(value.message);
    return quotesInput(String(value)) ? REDACTED : String(value);
  }

  /* One readable surface, independent of React, the theme and the app CSS —
     none of which exist when this runs. Deliberately fixed-position rather
     than rendered into #root: it must stay visible even if the app does mount
     afterwards, so a false negative is loud rather than silent. */
  function mountOverlay() {
    var box = document.createElement("div");
    box.id = OVERLAY_ID;
    box.setAttribute("role", "alert");
    box.setAttribute(
      "style",
      "position:fixed;top:0;right:0;bottom:0;left:0;z-index:99999;" +
        "background:#ffffff;color:#1b2b29;overflow:auto;" +
        "padding:56px 28px 32px;box-sizing:border-box;" +
        "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;" +
        "font-size:14px;line-height:1.55;-webkit-user-select:text;user-select:text;",
    );
    document.body.appendChild(box);
    return box;
  }

  function removeOverlay() {
    var box = document.getElementById(OVERLAY_ID);
    if (box && box.parentNode) box.parentNode.removeChild(box);
    shown = null;
  }

  function block(parent, heading, lines) {
    var h = document.createElement("h1");
    h.setAttribute("style", "margin:0 0 10px;font-size:19px;font-weight:600;line-height:1.3;");
    h.textContent = heading;
    parent.appendChild(h);

    for (var i = 0; i < lines.length; i++) {
      var p = document.createElement("p");
      p.setAttribute("style", "margin:0 0 10px;max-width:62ch;");
      p.textContent = lines[i];
      parent.appendChild(p);
    }
  }

  /* The technical part is what turns "it's broken" into a fixable report, so it
     is on the screen rather than in a console nobody can open in a release
     build — selectable, and copyable where the engine has a clipboard. */
  function detail(parent, text) {
    var pre = document.createElement("pre");
    pre.setAttribute(
      "style",
      "margin:0;padding:12px 14px;max-width:82ch;background:#f2f5f4;" +
        "border:1px solid #d8e0de;border-radius:6px;overflow:auto;" +
        "font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;" +
        "line-height:1.45;white-space:pre-wrap;word-break:break-word;color:#7a1414;",
    );
    pre.textContent = text;
    parent.appendChild(pre);

    if (navigator.clipboard && navigator.clipboard.writeText) {
      var btn = document.createElement("button");
      btn.setAttribute(
        "style",
        "margin:12px 0 0;padding:7px 14px;font:inherit;font-size:13px;cursor:pointer;" +
          "background:#1f6f68;color:#ffffff;border:0;border-radius:6px;",
      );
      btn.textContent = "Copy details";
      btn.addEventListener("click", function () {
        navigator.clipboard.writeText(text).then(
          function () {
            btn.textContent = "Copied";
          },
          function () {
            btn.textContent = "Select the text above";
          },
        );
      });
      parent.appendChild(btn);
    }
  }

  /* English only — deliberately. There is no i18n bundle at this point, guessing
     the language from navigator would be one more thing that can be wrong on the
     screen that exists because something was wrong, and this text is written to
     be pasted into an issue. */
  function showUnsupported(missing) {
    if (shown) return;
    shown = "unsupported";
    var box = mountOverlay();

    block(box, "Plainva can't start on this system", [
      "Plainva needs a newer web engine than this system provides. On macOS that engine is " +
        "part of the system rather than of Safari — installing a newer Safari does not " +
        "change it — so Plainva needs macOS 13.3 (Ventura) or later, which carries " +
        "Safari 16.4 or newer. On Linux it needs WebKitGTK 2.40 or newer, on Windows an " +
        "up-to-date WebView2 runtime.",
      "Your notes are untouched — the app stopped before it opened anything.",
      "If this system LOOKS new enough, the details below are what we need — please copy them " +
        "into a report: github.com/plainva/plainva/issues",
      "System requirements: plainva.com",
    ]);

    /* WHICH probe failed, not just THAT one did. On macOS the engine inside an
       app does not have to match the installed Safari, so "you need Safari 16.4"
       on a machine running 17.6 reads as a false alarm and ends the conversation
       right where it should start (issue #46). The names below plus the user
       agent are the two things that turn the next screenshot into an answer. */
    detail(box, "Missing: " + missing.join(", ") + "\n\nUser agent: " + String(navigator.userAgent));
  }

  /* The net for what the feature probe does not know about — the NEXT baseline
     step, a broken chunk, a plugin that is missing on this platform. */
  function showStartupFailure() {
    /* The engine diagnosis says more than any later error. A startup overlay
       that is already up (the timeout's) is drawn again, so an error arriving
       after it is named instead of "No error was reported". */
    if (shown === "unsupported") return;
    removeOverlay();
    shown = "startup";
    var box = mountOverlay();

    block(box, "Plainva didn't start", [
      "Something went wrong before the app could open. Your notes are untouched.",
      "Please report this with the details below: github.com/plainva/plainva/issues",
    ]);

    detail(
      box,
      (errors.length ? errors.join("\n\n") : "No error was reported — the app simply never rendered.") +
        "\n\nUser agent: " +
        String(navigator.userAgent),
    );
  }

  function record(label, value) {
    errors.push("[" + label + "] " + describe(value));
    /* Only a boot failure takes over the screen. Once the app is up it owns its
       own error handling, and covering it would hide a working program. */
    if (appHasMounted()) return;
    bootErrors++;
    showStartupFailure();
  }

  /* The two features that mark the supported floor, each reported BY NAME.
     Lookbehind is the one that actually bites (Safari 16.4, and it throws at
     PARSE time, so a single literal takes a whole chunk down); structuredClone
     stands in for the 15.4 step below it. Kept deliberately short — a guard that
     tests everything becomes a second place to maintain the floor.

     Returns the list of MISSING features, empty when the engine is fine. */
  function missingEngineFeatures() {
    var missing = [];
    try {
      new RegExp("(?<=a)b");
    } catch (e) {
      missing.push("RegExp lookbehind (Safari 16.4)");
    }
    if (typeof structuredClone !== "function") missing.push("structuredClone (Safari 15.4)");
    return missing;
  }

  window.addEventListener("error", function (e) {
    record("error", e.error || e.message);
  });
  window.addEventListener("unhandledrejection", function (e) {
    record("promise", e.reason);
  });

  /* The quiet failure: no exception, nothing rendered. Without this the screen
     stays white and the guard would have been for nothing. */
  window.setTimeout(function () {
    /* Only retire the timeout's own overlay. A failed engine probe is still
       true when a small part of the app manages to mount afterwards. */
    if (shown || appHasMounted()) return;
    showStartupFailure();

    /* The timeout's claim is "nothing rendered", and a slow boot can disprove
       it a moment later - a loaded machine, a cold disk, six browsers on one
       box. An error BEFORE the first render keeps the screen for good; a
       merely LATE mount does not: the app is demonstrably running, and
       leaving "Plainva didn't start" on top of it hides a working program and
       swallows every click into it. Found by the E2E suite, where 47 tests
       clicked into this overlay over an app that had rendered fine
       (2026-08-24). An error AFTER the first render does not keep it either,
       even when it comes before this interval's next look (3.91). The phone's
       guard carries the same rule; both files are ES5 without imports, so it
       is written twice rather than shared. */
    var watch = window.setInterval(function () {
      if (bootErrors || !appHasMounted()) return;
      window.clearInterval(watch);
      removeOverlay();
    }, 250);
  }, STARTUP_GRACE_MS);

  var missingFeatures = missingEngineFeatures();
  if (missingFeatures.length) showUnsupported(missingFeatures);
})();
