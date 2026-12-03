import { afterEach, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { act, cleanup, render, screen } from "@testing-library/react";
import { Chat } from "../../desktop/src/Chat.js";
import { customizationDraft, setCustomization } from "../../desktop/src/appearance.js";
import { AppearanceEffects } from "../../desktop/src/AppearanceEffects.js";
import { presentation } from "../../desktop/src/presentation.js";

afterEach(() => { cleanup(); customizationDraft.set(undefined); document.documentElement.style.removeProperty("zoom"); presentation.reset(); });

it("keeps the startup fallback and both hydrated Dragon button pairs readable", () => {
  const root = document.documentElement;
  // Vitest does not bundle Tailwind's @theme into :root. Read the real startup
  // values, then check hydrated tokens through the production appearance effect.
  const base = readFileSync("desktop/src/foundation.css", "utf8");
  const fallback = (token: string) => base.match(new RegExp(`--color-${token}: (#[0-9a-f]{6});`, "i"))![1]!.toLowerCase();
  const css = document.createElement("style");
  css.textContent = readFileSync("desktop/src/appearance.css", "utf8");
  document.head.append(css);
  const luminance = (hex: string) => {
    const [r, g, b] = hex.match(/[\da-f]{2}/gi)!.map((pair) => parseInt(pair, 16) / 255).map((c) => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
    return .2126 * r! + .7152 * g! + .0722 * b!;
  };
  try {
    render(<AppearanceEffects />);
    for (const mode of ["dark", "light"] as const) {
      act(() => setCustomization("mode", mode));
      const style = getComputedStyle(root);
      const ink = style.getPropertyValue("--color-on-signal").trim();
      const fill = style.getPropertyValue("--color-signal").trim();
      for (const token of ["background", "surface", "raised"]) {
        const surface = style.getPropertyValue(`--color-${token}`).trim().toLowerCase();
        expect(surface).toMatch(/^#([0-9a-f]{2})\1\1$/);
        if (mode === "dark") expect(surface).toBe(fallback(token));
      }
      if (mode === "dark") {
        expect(fill.toLowerCase()).toBe(fallback("signal"));
        expect(ink).toBe(fallback("on-signal"));
      }
      const a = luminance(ink), b = luminance(fill);
      expect((Math.max(a, b) + .05) / (Math.min(a, b) + .05)).toBeGreaterThanOrEqual(4.5);
    }
  } finally { css.remove(); }
});
it("isolates automatic message direction from role labels and fenced code", async () => {
  customizationDraft.set({ textDirection: "auto" }); presentation.reset();
  render(<Chat />);
  act(() => { presentation.message("assistant", "مرحبا بالعالم\n```js\nconst hello = 'world';\n```"); });
  const prose = await screen.findByText("مرحبا بالعالم");
  expect(prose.closest(".rich-message-text")?.getAttribute("dir")).toBe("auto");
  expect(prose.closest(".rich-message-text")?.querySelector(".message-role")).toBeNull();
  expect(document.querySelector(".conversation-code")?.getAttribute("dir")).toBe("ltr");
});

it("streaming does not move focus or replace a selection in an earlier message", async () => {
  presentation.attachSession("fixture");
  presentation.message("user", "Selected passage");
  const reply = presentation.message("assistant", "Starting");
  const { container } = render(<Chat />);
  const prose = (await screen.findByText("Selected passage", { selector: ".rich-message-text *" })).firstChild!;
  const message = container.querySelector<HTMLElement>(".chat-message.user")!;
  message.focus();
  const selection = window.getSelection()!;
  const range = document.createRange(); range.selectNodeContents(prose); selection.removeAllRanges(); selection.addRange(range);
  act(() => { reply.textContent += " more text"; });
  await screen.findByText("Starting more text", { selector: ".rich-message-text *" });
  expect(document.activeElement).toBe(message);
  expect(selection.anchorNode).toBe(prose);
  expect(selection.toString()).toBe("Selected passage");
  selection.removeAllRanges();
});
