import type { DesktopCustomization } from "../../src/desktop-appearance.js";
import { dragonField } from "./dragon-flight.js";

type Point = { x: number; y: number };
type Ripple = Point & { born: number };
const FRAME_INTERVAL = 1000 / 30;
const MAX_POINTS = 12_000;
const MAX_BITMAP_PIXELS = 2_000_000;
const RIPPLE_LIFETIME = 1800;
const INERT_TARGETS = "button, a, input, textarea, select, summary, [role='button'], [role='slider'], [role='separator'], [role='dialog'], [role='menu'], [contenteditable], .chat-message, .conversation-tool, .settings-sidebar, .workspace-sidebar, .library-sidebar, .layout-terminal, .status-bar, .inspector:not(.workspace-page-content)";
const DITHER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** Decorative renderer only: no IPC, external assets, content inspection or event cancellation. */
export function startPixelBackground(canvas: HTMLCanvasElement, mode: DesktopCustomization["pixelMotion"]): () => void {
  const host = canvas.parentElement;
  if (!host) return () => {};
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const motionAllowed = () => mode !== "static" && (mode !== "system" || !reduced?.matches);
  const interactive = () => motionAllowed() && mode !== "reduced";
  const frameInterval = mode === "reduced" ? FRAME_INTERVAL * 2 : FRAME_INTERVAL;
  let context: CanvasRenderingContext2D | null = null;
  let width = 0; let height = 0; let ratio = 1;
  let frame: number | undefined; let lastStamp: number | undefined; let elapsed = 0;
  let disposed = false;
  let pointer: Point | null = null; let follower: Point | null = null;
  let ripples: Ripple[] = [];
  let neutral = ""; let accent = ""; let dragonInk = "";
  let cells = new Uint8Array(0);

  const readPalette = () => {
    const style = getComputedStyle(document.documentElement);
    neutral = style.getPropertyValue("--color-muted-foreground").trim() || style.color;
    accent = style.getPropertyValue("--color-signal").trim() || style.color;
    dragonInk = `color-mix(in srgb, ${accent} 76%, ${neutral})`;
  };
  const draw = () => {
    if (disposed || !context || width <= 0 || height <= 0 || document.hidden) return;
    context.clearRect(0, 0, width, height);
    const spacing = Math.max(8, Math.sqrt(width * height / MAX_POINTS));
    const size = Math.max(2, spacing * 0.34);
    const time = elapsed / 1000 * (mode === "reduced" ? 0.2 : 1);
    const columns = Math.ceil(width / spacing), rows = Math.ceil(height / spacing);
    if (cells.length !== columns * rows) cells = new Uint8Array(columns * rows);
    dragonField(columns, rows, width, time, cells);
    ripples = ripples.filter((ripple) => elapsed - ripple.born < RIPPLE_LIFETIME);
    for (let row = 0, y = spacing / 2; y < height; row++, y += spacing) {
      for (let column = 0, x = spacing / 2; x < width; column++, x += spacing) {
        // Slow domain-warped waves and ordered dithering form islands, not random flicker.
        const warp = Math.sin(y * 0.009 + time * 0.13) * 1.7;
        const field = (Math.sin(x * 0.011 + warp + time * 0.16)
          + Math.cos(y * 0.012 - x * 0.003 - time * 0.11)
          + Math.sin((x + y) * 0.006 + time * 0.09)) / 6 + 0.5;
        const threshold = (DITHER[(row % 4) * 4 + column % 4]! + 0.5) / 16;
        const density = Math.max(0, Math.min(1, (field - 0.28) * 1.5));
        let highlight = 0;
        if (follower && interactive()) {
          const distance = Math.hypot(x - follower.x, y - follower.y);
          highlight = Math.max(0, 1 - distance / 140) ** 2 * 0.8;
        }
        for (const ripple of ripples) {
          const age = elapsed - ripple.born;
          const distance = Math.hypot(x - ripple.x, y - ripple.y);
          const ring = Math.max(0, 1 - Math.abs(distance - age * 0.2) / 38);
          highlight = Math.max(highlight, ring * ring * (1 - age / RIPPLE_LIFETIME));
        }
        const ink = cells[row * columns + column]! / 16;
        const silhouette = ink >= threshold;
        if (!silhouette && density + highlight * 0.45 < threshold) continue;
        // Keep the central reading area quieter without blanking the whole pattern.
        const center = 0.55 + 0.45 * Math.min(1, Math.abs(x / width - 0.5) * 2);
        context.fillStyle = highlight > 0.04 ? accent : silhouette ? dragonInk : neutral;
        context.globalAlpha = silhouette ? (.48 + .42 * ink) * center
          : Math.min(0.7, (0.10 + density * 0.32 + highlight * 0.48) * center);
        context.fillRect(Math.round(x * ratio) / ratio, Math.round(y * ratio) / ratio, size, size);
      }
    }
    context.globalAlpha = 1;
  };
  const canAnimate = () => !disposed && !document.hidden && motionAllowed() && width > 0 && height > 0 && !!context;
  const tick = (stamp: number) => {
    frame = undefined;
    if (!canAnimate()) return;
    if (lastStamp === undefined || stamp - lastStamp >= frameInterval) {
      elapsed += lastStamp === undefined ? 0 : Math.min(100, stamp - lastStamp);
      lastStamp = stamp;
      follower = pointer ? {
        x: (follower?.x ?? pointer.x) + (pointer.x - (follower?.x ?? pointer.x)) * 0.2,
        y: (follower?.y ?? pointer.y) + (pointer.y - (follower?.y ?? pointer.y)) * 0.2,
      } : null;
      draw();
    }
    frame = requestAnimationFrame(tick);
  };
  const stop = () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined; lastStamp = undefined;
  };
  const start = () => { if (frame === undefined && canAnimate()) frame = requestAnimationFrame(tick); };
  const resize = () => {
    if (disposed) return;
    width = host.clientWidth; height = host.clientHeight;
    if (!width || !height) { stop(); return; }
    // CSS zoom affects client coordinates, while clientWidth remains in logical pixels.
    const zoom = host.getBoundingClientRect().width / width || 1;
    ratio = Math.min(2, (window.devicePixelRatio || 1) * zoom, Math.sqrt(MAX_BITMAP_PIXELS / (width * height)));
    canvas.width = Math.max(1, Math.floor(width * ratio));
    canvas.height = Math.max(1, Math.floor(height * ratio));
    context = canvas.getContext("2d");
    context?.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw(); start();
  };
  const point = (event: PointerEvent): Point | null => {
    if (!interactive() || document.hidden || !(event.target instanceof Element)
      || event.target.closest(INERT_TARGETS)) return null;
    const rect = host.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const x = (event.clientX - rect.left) * width / rect.width;
    const y = (event.clientY - rect.top) * height / rect.height;
    return x >= 0 && y >= 0 && x <= width && y <= height ? { x, y } : null;
  };
  const move = (event: PointerEvent) => { pointer = event.pointerType === "touch" ? null : point(event); };
  const leave = () => { pointer = null; };
  const press = (event: PointerEvent) => {
    if (event.button !== 0 || event.isPrimary === false) return;
    const origin = point(event);
    if (origin) ripples = [...ripples.slice(-5), { ...origin, born: elapsed }];
  };
  const visibility = () => {
    stop(); pointer = null; follower = null; ripples = [];
    if (!document.hidden) { resize(); draw(); start(); }
  };
  const motion = () => {
    if (mode !== "system") return;
    stop(); pointer = null; follower = null; ripples = [];
    draw(); start();
  };
  const paletteObserver = new MutationObserver(() => { if (!disposed) { readPalette(); draw(); } });
  paletteObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "data-appearance-mode", "data-appearance-theme"] });
  const resizeObserver = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(resize);
  resizeObserver?.observe(host);
  host.addEventListener("pointermove", move, { passive: true });
  host.addEventListener("pointerleave", leave, { passive: true });
  host.addEventListener("pointerdown", press, { passive: true });
  document.addEventListener("visibilitychange", visibility);
  reduced?.addEventListener("change", motion);
  window.addEventListener("resize", resize);
  readPalette(); resize();
  return () => {
    disposed = true; stop(); resizeObserver?.disconnect(); paletteObserver.disconnect();
    host.removeEventListener("pointermove", move); host.removeEventListener("pointerleave", leave); host.removeEventListener("pointerdown", press);
    document.removeEventListener("visibilitychange", visibility);
    reduced?.removeEventListener("change", motion); window.removeEventListener("resize", resize);
    pointer = null; follower = null; ripples = [];
  };
}
