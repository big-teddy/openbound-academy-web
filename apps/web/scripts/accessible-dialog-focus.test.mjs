import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("../src/components/ui/use-accessible-dialog.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
} }).outputText;

/** Run the actual hook; native traversal is separately verified in Chrome. */
function dialogHarness({ empty = false, shouldRestoreFocus } = {}) {
  const effects = [], listeners = new Map(), frames = new Map();
  let nextFrame = 0, closed = 0;
  const document = { activeElement: null,
    addEventListener: (name, handler) => listeners.set(name, handler),
    removeEventListener: (name, handler) => { if (listeners.get(name) === handler) listeners.delete(name); },
  };
  class Element {
    constructor(id, order, tabIndex = 0) {
      Object.assign(this, { id, order, tabIndex, children: [], parentElement: null, inert: false, isConnected: true });
      this.attributes = new Map();
    }
    focus() { document.activeElement = this; }
    hasAttribute(name) { return this.attributes.has(name); }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    setAttribute(name, value) { this.attributes.set(name, value); }
    removeAttribute(name) { this.attributes.delete(name); }
    matches(selector) {
      assert.equal(selector, ":disabled");
      return this.hasAttribute("disabled");
    }
    closest(selector) {
      if (selector === "[data-dialog-escape-local]") {
        return this.hasAttribute("data-dialog-escape-local") ? this : this.parentElement?.closest(selector) ?? null;
      }
      assert.equal(selector, "[hidden], [inert], [aria-hidden='true']");
      if (this.inert || this.hasAttribute("hidden") || this.getAttribute("aria-hidden") === "true") return this;
      return this.parentElement?.closest(selector) ?? null;
    }
    getClientRects() { return [{}]; }
    contains(node) { return node === this || this.children.some(child => child.contains(node)); }
    compareDocumentPosition(node) { return node.order < this.order ? 2 : node.order > this.order ? 4 : 0; }
    querySelectorAll() { return this.children; }
  }
  const body = new Element("body", -10); body.style = { overflow: "auto" }; document.body = body;
  const background = new Element("background", -5); background.setAttribute("aria-hidden", "false");
  const opener = new Element("opener", -4); opener.focus();
  const destination = new Element("destination", 10);
  const dialog = new Element("dialog", 0, -1);
  const heading = new Element("heading", 1, -1), first = new Element("close", 2);
  const middle = new Element("sent-heading", 3, -1), last = new Element("terms", 4);
  const trailing = new Element("trailing-heading", 5, -1);
  dialog.children = empty ? [heading] : [heading, first, middle, last, trailing];
  for (const child of dialog.children) child.parentElement = dialog;
  dialog.parentElement = body; body.children = [background, dialog]; background.parentElement = body;
  const output = { exports: {} };
  vm.runInNewContext(compiled, {
    module: output, exports: output.exports, document, HTMLElement: Element,
    Node: { DOCUMENT_POSITION_PRECEDING: 2, DOCUMENT_POSITION_FOLLOWING: 4 },
    window: {
      requestAnimationFrame(callback) { const id = ++nextFrame; frames.set(id, callback); return id; },
      cancelAnimationFrame(id) { frames.delete(id); },
    },
    require(name) {
      assert.equal(name, "react");
      return { useRef: current => ({ current }), useEffect: effect => effects.push(effect) };
    },
  });
  const refs = output.exports.useAccessibleDialog({
    open: true, onClose: () => closed++, initialFocusRef: { current: heading }, shouldRestoreFocus,
  });
  refs.dialogRef.current = dialog;
  const cleanups = effects.map(effect => effect()).filter(Boolean);
  const flushFrames = () => { const queued = [...frames.values()]; frames.clear(); queued.forEach(callback => callback()); };
  flushFrames();
  return {
    dialog, heading, first, middle, last, trailing, background, body, opener, destination,
    active: () => document.activeElement, closed: () => closed,
    key(key, shiftKey = false, extra = {}) {
      const event = { key, shiftKey, prevented: false, stopped: false,
        ...extra,
        preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } };
      listeners.get("keydown")?.(event); return event;
    },
    cleanup(beforeFrame) { cleanups.forEach(cleanup => cleanup()); beforeFrame?.(); flushFrames(); },
    listenerCount: () => listeners.size,
  };
}

test("Shift+Tab from the login heading before all controls wraps to the last link", () => {
  const h = dialogHarness();
  assert.equal(h.active(), h.heading);
  assert.equal(h.key("Tab", true).prevented, true);
  assert.equal(h.active(), h.last);
});

test("Tab from a programmatic target after all controls wraps to the first control", () => {
  const h = dialogHarness(); h.trailing.focus();
  assert.equal(h.key("Tab").prevented, true);
  assert.equal(h.active(), h.first);
});

test("normal first and last controls retain reverse and forward wrapping", () => {
  const h = dialogHarness(); h.first.focus();
  assert.equal(h.key("Tab", true).prevented, true); assert.equal(h.active(), h.last);
  assert.equal(h.key("Tab").prevented, true); assert.equal(h.active(), h.first);
});

test("a static heading between controls retains native traversal in both directions", () => {
  const h = dialogHarness(); h.middle.focus();
  assert.equal(h.key("Tab", true).prevented, false);
  assert.equal(h.key("Tab").prevented, false);
});

test("inward traversal from static boundary headings stays native", () => {
  const h = dialogHarness();
  assert.equal(h.key("Tab").prevented, false);
  h.trailing.focus(); assert.equal(h.key("Tab", true).prevented, false);
});

test("focus that escaped the dialog is recovered in either direction", () => {
  const h = dialogHarness(); h.opener.focus();
  h.key("Tab"); assert.equal(h.active(), h.first);
  h.opener.focus(); h.key("Tab", true); assert.equal(h.active(), h.last);
});

test("disabled and hidden controls cannot become the dialog wrap target", () => {
  const h = dialogHarness();
  h.first.setAttribute("disabled", "");
  h.last.setAttribute("aria-hidden", "true");
  h.heading.focus();
  assert.equal(h.key("Tab").prevented, true);
  assert.equal(h.active(), h.dialog);
});

test("a dialog with no tabbable control keeps focus on its container", () => {
  const h = dialogHarness({ empty: true });
  assert.equal(h.key("Tab").prevented, true); assert.equal(h.active(), h.dialog);
});

test("Escape closes once; cleanup restores focus, background attributes, and scroll", () => {
  const h = dialogHarness();
  assert.equal(h.background.inert, true); assert.equal(h.body.style.overflow, "hidden");
  const event = h.key("Escape");
  assert.equal(event.prevented, true); assert.equal(event.stopped, true); assert.equal(h.closed(), 1);
  h.cleanup();
  assert.equal(h.active(), h.opener); assert.equal(h.background.inert, false);
  assert.equal(h.background.getAttribute("aria-hidden"), "false");
  assert.equal(h.body.style.overflow, "auto"); assert.equal(h.listenerCount(), 0);
});

test("modal capture leaves Escape to a marked child while still closing on ordinary Escape", () => {
  const h = dialogHarness();
  h.first.setAttribute("data-dialog-escape-local", "");
  const isLocal = h.key("Escape", false, { target: h.first });
  assert.equal(isLocal.prevented, false);
  assert.equal(isLocal.stopped, false);
  assert.equal(h.closed(), 0);
  assert.equal(h.key("Escape", false, { target: h.last }).prevented, true);
  assert.equal(h.closed(), 1);
});

test("Escape leaves IME composition alone before closing and restoring the opener", () => {
  const h = dialogHarness();
  h.last.focus();
  for (const extra of [{ isComposing: true }, { keyCode: 229 }]) {
    const event = h.key("Escape", false, extra);
    assert.equal(event.prevented, false);
    assert.equal(event.stopped, false);
    assert.equal(h.closed(), 0);
    assert.equal(h.active(), h.last);
  }
  assert.equal(h.key("Escape").prevented, true);
  assert.equal(h.closed(), 1);
  h.cleanup();
  assert.equal(h.active(), h.opener);
});

test("navigation cleanup restores the background without stealing destination focus", () => {
  let suppressRestoreFocus = false;
  const h = dialogHarness({ shouldRestoreFocus: () => !suppressRestoreFocus });
  h.last.focus();
  suppressRestoreFocus = true;
  h.cleanup(() => h.destination.focus());
  assert.equal(h.active(), h.destination, "a still-connected opener must not take focus from the destination");
  assert.equal(h.background.inert, false);
  assert.equal(h.background.getAttribute("aria-hidden"), "false");
  assert.equal(h.body.style.overflow, "auto");
  assert.equal(h.listenerCount(), 0);
});
