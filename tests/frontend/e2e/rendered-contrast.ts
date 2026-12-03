import type { Page } from "@playwright/test";

export async function contrast(page: Page, selector: string, borders?: string) {
  return page.locator(selector).evaluate((root, borders) => {
    type RGBA = [number, number, number, number];
    const canvas = document.createElement("canvas"); canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const color = (css: string): RGBA => {
      ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1);
      const p = ctx.getImageData(0, 0, 1, 1).data; return [p[0]!, p[1]!, p[2]!, p[3]! / 255];
    };
    const over = (a: RGBA, b: RGBA): RGBA => {
      const alpha = a[3] + b[3] * (1 - a[3]);
      return alpha ? [0, 1, 2].map((i) => (a[i]! * a[3] + b[i]! * b[3] * (1 - a[3])) / alpha).concat(alpha) as RGBA : [0, 0, 0, 0];
    };
    const effective = (node: Element | null, initial: RGBA): RGBA => {
      let result = initial;
      for (let current = node; current; current = current.parentElement) {
        const style = getComputedStyle(current);
        if (style.backgroundImage !== "none") throw Error("Contrast sample has an unmodelled background image");
        result = over(result, color(style.backgroundColor)); result[3] *= Number(style.opacity);
      }
      return over(result, [255, 255, 255, 1]);
    };
    const luminance = (rgb: RGBA) => {
      const c = rgb.slice(0, 3).map((v) => v / 255).map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
      return c[0]! * .2126 + c[1]! * .7152 + c[2]! * .0722;
    };
    const ratio = (a: RGBA, b: RGBA) => (Math.max(luminance(a), luminance(b)) + .05) / (Math.min(luminance(a), luminance(b)) + .05);
    const samples = [...root.querySelectorAll("*")].filter((node) => node.getClientRects().length && getComputedStyle(node).visibility === "visible"
      && !node.closest(":disabled") && [...node.childNodes].some((child) => child.nodeType === Node.TEXT_NODE && child.textContent?.trim()))
      .map((node) => {
        const style = getComputedStyle(node); const fg = effective(node, color(style.color)); const bg = effective(node, [0, 0, 0, 0]);
        return { kind: "text", element: node.tagName, className: node.className, text: node.textContent!.slice(0, 80), fg, bg, ratio: ratio(fg, bg), minimum: 4.5 };
      });
    const focused = document.activeElement;
    if (focused && root.contains(focused)) {
      const style = getComputedStyle(focused);
      if (!focused.matches(":focus-visible") || style.outlineStyle === "none" || parseFloat(style.outlineWidth) < 2) throw Error("Missing keyboard focus outline");
      const fg = effective(focused.parentElement, color(style.outlineColor)); const bg = effective(focused.parentElement, [0, 0, 0, 0]);
      samples.push({ kind: "focus", element: focused.tagName, className: focused.className, text: focused.textContent!.slice(0, 80), fg, bg, ratio: ratio(fg, bg), minimum: 3 });
    } else throw Error("Focus sample missing from region");
    for (const node of borders ? root.querySelectorAll(borders) : []) {
      const style = getComputedStyle(node);
      if (style.borderTopStyle === "none" || parseFloat(style.borderTopWidth) < 1) throw Error("Missing control boundary");
      const fg = effective(node, color(style.borderTopColor)); const bg = effective(node.parentElement, [0, 0, 0, 0]);
      samples.push({ kind: "border", element: node.tagName, className: node.className, text: node.textContent!.slice(0, 80), fg, bg, ratio: ratio(fg, bg), minimum: 3 });
    }
    return samples;
  }, borders);
}
