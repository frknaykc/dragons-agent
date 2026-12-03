import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { PixelBackground } from "../../desktop/src/PixelBackground.js";
import { customizationDraft, setCustomization } from "../../desktop/src/appearance.js";

type Pixel = { x: number; y: number; color: string; alpha: number };
const idlePalette = ["#999999", "color-mix(in srgb, #00aa55 76%, #999999)"];
let pixels: Pixel[];
let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;
let clock: number;
let width: number;
let height: number;
let hidden: boolean;
let reduced: MediaQueryList;
let resize: () => void;
let disconnect: ReturnType<typeof vi.fn>;
const context = {
  fillStyle: "", globalAlpha: 1,
  clearRect: vi.fn(() => { pixels = []; }), setTransform: vi.fn(),
  fillRect: vi.fn((x: number, y: number) => { pixels.push({ x, y, color: context.fillStyle, alpha: context.globalAlpha }); }),
};
function step(count = 1) {
  for (let index = 0; index < count; index++) {
    clock += 40; const pending = [...frames.values()]; frames.clear();
    act(() => { for (const callback of pending) callback(clock); });
  }
}
function motion(matches: boolean) {
  Object.defineProperty(reduced, "matches", { configurable: true, value: matches });
  act(() => reduced.dispatchEvent(new Event("change")));
}
function pointer(target: Element, type = "pointerdown", clientX = 340, clientY = 260) {
  const event = new MouseEvent(type, { bubbles: true, clientX, clientY, button: 0, cancelable: true });
  target.dispatchEvent(event); return event;
}
function mount(active = true) {
  return render(<div className="pixel-surface"><PixelBackground active={active} /><button>Action</button><textarea aria-label="Draft" /><div role="dialog">Dialog</div><aside className="workspace-sidebar">Sessions</aside><section className="layout-terminal">Output</section></div>);
}
beforeEach(() => {
  customizationDraft.set(undefined);
  pixels = []; frames = new Map(); nextFrame = 0; clock = 0; width = 320; height = 240; hidden = false;
  context.clearRect.mockClear(); context.fillRect.mockClear(); context.setTransform.mockClear();
  reduced = Object.assign(new EventTarget(), { matches: false }) as unknown as MediaQueryList;
  vi.stubGlobal("matchMedia", () => reduced);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { const id = ++nextFrame; frames.set(id, callback); return id; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  disconnect = vi.fn();
  vi.stubGlobal("ResizeObserver", class { constructor(callback: () => void) { resize = callback; } observe() {} disconnect = disconnect; });
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => height);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ x: 20, y: 20, left: 20, top: 20, right: 20 + width * 2, bottom: 20 + height * 2, width: width * 2, height: height * 2, toJSON() {} }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as CanvasRenderingContext2D);
  document.documentElement.style.setProperty("--color-muted-foreground", "#999999");
  document.documentElement.style.setProperty("--color-signal", "#00aa55");
});
afterEach(() => { cleanup(); customizationDraft.set(undefined); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.documentElement.removeAttribute("style"); });

it("draws bounded neutral squares and a themed silhouette, animates without React updates, and exposes no focus target", () => {
  const { container } = mount();
  const canvas = container.querySelector("canvas")!;
  expect(canvas.getAttribute("aria-hidden")).toBe("true"); expect(canvas.hasAttribute("tabindex")).toBe(false);
  expect(pixels.length).toBeGreaterThan(50); expect(new Set(pixels.map((p) => p.color))).toEqual(new Set(idlePalette));
  const initial = JSON.stringify(pixels); step(20); expect(JSON.stringify(pixels)).not.toBe(initial);
  expect(frames.size).toBe(1);
  width = 8000; height = 4000; act(resize);
  expect(canvas.width * canvas.height).toBeLessThanOrEqual(2_000_000);
  expect(pixels.length).toBeLessThanOrEqual(12_000);
});

it("uses theme accent for hover and click waves, maps scaled coordinates, then expires the wave", () => {
  const { container } = mount(); const host = container.firstElementChild!;
  pointer(host, "pointermove"); step(2);
  const highlights = pixels.filter((p) => p.color === "#00aa55");
  expect(highlights.length).toBeGreaterThan(0);
  // Client (340,260), offset (20,20), zoom 2 => logical (160,120).
  expect(highlights.every((p) => Math.hypot(p.x - 160, p.y - 120) < 140)).toBe(true);
  host.dispatchEvent(new Event("pointerleave")); step();
  expect(pixels.some((p) => p.color === "#00aa55")).toBe(false);
  const press = pointer(host); expect(press.defaultPrevented).toBe(false);
  step(4); expect(pixels.some((p) => p.color === "#00aa55")).toBe(true);
  step(50); expect(pixels.some((p) => p.color === "#00aa55")).toBe(false);
});

it("does not react to controls, text or dialogs and never cancels their gestures", () => {
  const { container } = mount();
  for (const target of container.querySelectorAll("button, textarea, [role='dialog'], .workspace-sidebar, .layout-terminal")) {
    expect(pointer(target).defaultPrevented).toBe(false); pointer(target, "pointermove"); step(3);
    expect(pixels.some((p) => p.color === "#00aa55")).toBe(false);
  }
});

it("recolors existing pixels on live theme changes without creating another animation loop", async () => {
  const { container } = mount(); pointer(container.firstElementChild!, "pointermove"); step(2);
  await act(async () => {
    document.documentElement.style.setProperty("--color-muted-foreground", "#445566");
    document.documentElement.style.setProperty("--color-signal", "#cc5500");
    await Promise.resolve();
  });
  expect(pixels.some((p) => p.color === "#cc5500")).toBe(true);
  expect(pixels.some((p) => p.color === "#445566")).toBe(true);
  expect(new Set(pixels.map((p) => p.color))).toEqual(new Set(["#cc5500", "#445566", "color-mix(in srgb, #cc5500 76%, #445566)"]));
  expect(frames.size).toBe(1);
});

it("uses a static reduced-motion texture by default, ignores gestures, and resumes only when allowed", () => {
  motion(true); const { container } = mount();
  expect(pixels.length).toBeGreaterThan(0); expect(frames.size).toBe(0);
  const staticPixels = JSON.stringify(pixels);
  pointer(container.firstElementChild!); pointer(container.firstElementChild!, "pointermove"); step(5);
  expect(JSON.stringify(pixels)).toBe(staticPixels);
  motion(false); expect(frames.size).toBe(1); step(10);
  expect(JSON.stringify(pixels)).not.toBe(staticPixels);
  motion(true); expect(frames.size).toBe(0);
});

it("suspends for hidden documents and inactive routes and disconnects all work on unmount", () => {
  const view = mount(); step();
  hidden = true; document.dispatchEvent(new Event("visibilitychange"));
  expect(frames.size).toBe(0); const count = context.clearRect.mock.calls.length; step(5);
  expect(context.clearRect.mock.calls.length).toBe(count);
  hidden = false; document.dispatchEvent(new Event("visibilitychange")); expect(frames.size).toBe(1);
  view.rerender(<div className="pixel-surface"><PixelBackground active={false} /></div>);
  expect(frames.size).toBe(0); expect(disconnect).toHaveBeenCalledOnce();
  view.rerender(<div className="pixel-surface"><PixelBackground active /></div>); expect(frames.size).toBe(1);
  view.unmount(); expect(frames.size).toBe(0); expect(disconnect).toHaveBeenCalledTimes(2);
  const stopped = context.clearRect.mock.calls.length;
  document.dispatchEvent(new Event("visibilitychange")); window.dispatchEvent(new Event("resize")); motion(false); act(resize);
  expect(context.clearRect.mock.calls.length).toBe(stopped); expect(frames.size).toBe(0);
});

it("honors an explicit animated preference and applies saved modes without remounting inputs", () => {
  customizationDraft.set({ pixelMotion: "animated" });
  motion(true); const view = mount(); const host = view.container.firstElementChild!;
  const input = view.container.querySelector("textarea")!; input.value = "Unsent draft";
  expect(frames.size).toBe(1);
  const initial = JSON.stringify(pixels); step(20);
  expect(JSON.stringify(pixels)).not.toBe(initial);
  pointer(host, "pointermove"); step(2); expect(pixels.some((p) => p.color === "#00aa55")).toBe(true);
  host.dispatchEvent(new Event("pointerleave")); step();
  pointer(host); step(4); expect(pixels.some((p) => p.color === "#00aa55")).toBe(true);
  motion(false); motion(true); expect(frames.size).toBe(1);
  act(() => setCustomization("pixelMotion", "static"));
  expect(frames.size).toBe(0);
  const still = JSON.stringify(pixels); pointer(host); pointer(host, "pointermove"); step(20);
  expect(JSON.stringify(pixels)).toBe(still);
  motion(false); expect(frames.size).toBe(0);
  act(() => setCustomization("pixelMotion", "system")); expect(frames.size).toBe(1);
  motion(true); expect(frames.size).toBe(0);
  expect(view.container.querySelector("textarea")).toBe(input); expect(input.value).toBe("Unsent draft");
  view.unmount(); expect(frames.size).toBe(0);
});

it("reduces idle speed and frame rate without pointer effects and still suspends when hidden", () => {
  motion(true); customizationDraft.set({ pixelMotion: "reduced" });
  const { container } = mount(); const initial = JSON.stringify(pixels);
  expect(frames.size).toBe(1);
  pointer(container.firstElementChild!); pointer(container.firstElementChild!, "pointermove");
  const draws = context.clearRect.mock.calls.length; step(50);
  expect(context.clearRect.mock.calls.length - draws).toBe(25);
  expect(JSON.stringify(pixels)).not.toBe(initial);
  expect(new Set(pixels.map((p) => p.color))).toEqual(new Set(idlePalette));
  hidden = true; document.dispatchEvent(new Event("visibilitychange")); expect(frames.size).toBe(0);
  hidden = false; document.dispatchEvent(new Event("visibilitychange")); expect(frames.size).toBe(1);
});

it("recovers from zero size without scheduling invisible animation and tolerates unavailable canvas", () => {
  width = 0; height = 0; const view = mount(); expect(frames.size).toBe(0);
  width = 320; height = 240; act(resize); expect(frames.size).toBe(1);
  width = 0; act(resize); expect(frames.size).toBe(0); view.unmount();
  width = 320; vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
  mount(); expect(frames.size).toBe(0);
});
