import assert from "node:assert/strict";
import test from "node:test";
import { performPageOperation } from "../../desktop/personal-browser/page-operations.mjs";

const ORIGIN = "https://site.example.org";
function pageFixture() {
  const window = { location: { origin: ORIGIN, href: `${ORIGIN}/search` }, getComputedStyle: () => ({ display: "block", visibility: "visible" }) };
  window.top = window;
  let matches = [];
  let nodes = [];
  const document = {
    visibilityState: "visible",
    body: {},
    querySelectorAll() { return matches; },
    createRange() { let selected; return { selectNodeContents(node) { selected = node; },
      getBoundingClientRect() { return selected.rect ?? { width: 40, height: 16 }; } }; },
    createTreeWalker() { let i = 0; return { nextNode() { return nodes[i++] ?? null; } }; },
  };
  class HTMLInputElement {
    set value(next) { this.stored = next; }
    get value() { return this.stored; }
  }
  class HTMLTextAreaElement extends HTMLInputElement {}
  const element = (tagName, attrs = {}, fields = []) => ({
    tagName: tagName.toUpperCase(), attrs, ownerDocument: document, isConnected: true,
    hidden: false, isContentEditable: false, parentElement: null, innerText: "Go", labels: [],
    getAttribute(name) { return Object.hasOwn(this.attrs, name) ? this.attrs[name] : null; },
    hasAttribute(name) { return Object.hasOwn(this.attrs, name); },
    querySelectorAll() { return fields; },
    closest() { return null; },
    click() { this.clicks = (this.clicks ?? 0) + 1; },
    dispatchEvent() { this.events = (this.events ?? 0) + 1; },
  });
  return { window, document, HTMLInputElement, HTMLTextAreaElement, element, set matches(next) { matches = next; }, set nodes(next) { nodes = next; } };
}
function withPage(f, action) {
  const keys = ["window", "document", "NodeFilter", "HTMLInputElement", "HTMLTextAreaElement", "Event"];
  const prior = keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  Object.assign(globalThis, { window: f.window, document: f.document, NodeFilter: { SHOW_TEXT: 4 },
    HTMLInputElement: f.HTMLInputElement, HTMLTextAreaElement: f.HTMLTextAreaElement, Event: class { constructor(type) { this.type = type; } } });
  try { return action(); }
  finally { for (const [key, descriptor] of prior) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } }
}

test("page operation refuses background, wrong origin and frame before touching DOM", () => {
  const f = pageFixture();
  withPage(f, () => {
    assert.equal(performPageOperation({ operation: "read" }, "https://other.example.org").ok, false);
    f.document.visibilityState = "hidden";
    assert.equal(performPageOperation({ operation: "read" }, ORIGIN).ok, false);
    f.document.visibilityState = "visible";
    f.window.top = {};
    assert.equal(performPageOperation({ operation: "read" }, ORIGIN).ok, false);
  });
});

test("read excludes form input contents and caps returned visible text", () => {
  const f = pageFixture();
  const paragraph = f.element("p");
  const input = f.element("input", { name: "message" });
  input.closest = () => input;
  f.nodes = [{ parentElement: input, textContent: "private field" }, { parentElement: paragraph, textContent: "Hello world" }];
  withPage(f, () => {
    const result = performPageOperation({ operation: "read" }, ORIGIN);
    assert.deepEqual(result, { ok: true, url: ORIGIN, text: "Hello world" });
    assert.equal(performPageOperation({ operation: "read", selector: "*" }, ORIGIN).ok, false);
  });
});

test("read filters non-rendered, transparent and collapsed text before accessing its content", () => {
  const f = pageFixture();
  const details = f.element("details"), summary = f.element("summary"), paragraph = f.element("p");
  summary.parentElement = paragraph.parentElement = details;
  details.querySelector = () => summary;
  const clear = f.element("div"), child = f.element("span"); child.parentElement = clear;
  f.window.getComputedStyle = node => ({ display: "block", visibility: "visible", opacity: node === clear ? "0" : "1" });
  const secret = (parentElement, rect) => ({ parentElement, rect, get textContent() { assert.fail("inspected hidden text"); } });
  f.nodes = [secret(child), secret(paragraph), secret(details), secret(f.element("span"), { width: 0, height: 1 }),
    { parentElement: summary, textContent: "Show more" }];
  withPage(f, () => assert.deepEqual(performPageOperation({ operation: "read" }, ORIGIN), { ok: true, url: ORIGIN, text: "Show more" }));
});

test("click rejects ambiguous, hidden, sensitive and cross-origin links", () => {
  const f = pageFixture();
  const link = f.element("a", { href: `${ORIGIN}/next` });
  f.matches = [link];
  withPage(f, () => {
    assert.equal(performPageOperation({ operation: "click", selector: "a" }, ORIGIN).ok, true);
    assert.equal(link.clicks, 1);
    link.attrs.href = "https://outside.example.org/";
    assert.equal(performPageOperation({ operation: "click", selector: "a" }, ORIGIN).ok, false);
    link.attrs.href = "javascript:alert(1)";
    assert.equal(performPageOperation({ operation: "click", selector: "a" }, ORIGIN).ok, false);
    link.attrs.href = `${ORIGIN}/next`;
    link.attrs.name = "password-reset";
    assert.equal(performPageOperation({ operation: "click", selector: "a" }, ORIGIN).ok, false);
    delete link.attrs.name;
    link.hidden = true;
    assert.equal(performPageOperation({ operation: "click", selector: "a" }, ORIGIN).ok, false);
    link.hidden = false;
    f.matches = [link, link];
    assert.equal(performPageOperation({ operation: "click", selector: "a" }, ORIGIN).ok, false);
    assert.equal(link.clicks, 1);
  });
});

test("fill uses native setter only for unprotected text fields and refuses sensitive form", () => {
  const f = pageFixture();
  const field = Object.assign(new f.HTMLInputElement(), f.element("input", { type: "search", name: "query" }));
  f.matches = [field];
  withPage(f, () => {
    assert.equal(performPageOperation({ operation: "fill", selector: "input.query", value: "dragons" }, ORIGIN).ok, true);
    assert.equal(field.value, "dragons");
    assert.equal(field.events, 2);
    field.attrs.autocomplete = "one-time-code";
    assert.equal(performPageOperation({ operation: "fill", selector: "input.query", value: "123" }, ORIGIN).ok, false);
    delete field.attrs.autocomplete;
    const password = f.element("input", { type: "password" });
    field.form = f.element("form", {}, [field, password]);
    assert.equal(performPageOperation({ operation: "fill", selector: "input.query", value: "dragons" }, ORIGIN).ok, false);
    assert.equal(field.value, "dragons");
  });
});
