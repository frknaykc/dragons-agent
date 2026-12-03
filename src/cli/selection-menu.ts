import type { Key } from "node:readline";

export type MenuChoice = { value: string; label: string; pinned?: boolean };
export type MenuPage = { title: string; description: string; choices: readonly MenuChoice[]; initialValue?: string };
export type MenuResult = { action: "select"; value: string } | { action: "back" } | { action: "cancel" };

/** Presentation only. Selecting a row never writes configuration or calls a provider. */
export class SelectionMenu {
  private query = "";
  private selected = 0;
  constructor(readonly page: MenuPage) {
    this.selected = Math.max(0, page.choices.findIndex((choice) => choice.value === page.initialValue));
  }

  private choices(): readonly MenuChoice[] {
    return this.page.choices.filter((choice) => choice.pinned || choice.label.toLowerCase().includes(this.query.toLowerCase()));
  }

  key(text: string | undefined, key: Key): MenuResult | undefined {
    if (key.ctrl && (key.name === "c" || key.name === "d")) return { action: "cancel" };
    if (key.name === "escape" || key.name === "left") return { action: "back" };
    const available = this.choices();
    if (key.name === "return" || key.name === "enter" || key.name === "right") {
      const choice = available[this.selected];
      return choice ? { action: "select", value: choice.value } : undefined;
    }
    if (key.name === "up" || key.name === "down" || key.name === "tab") {
      const delta = key.name === "up" || key.shift ? -1 : 1;
      this.selected = available.length ? (this.selected + delta + available.length) % available.length : 0;
    } else if (key.name === "home") this.selected = 0;
    else if (key.name === "end") this.selected = Math.max(0, available.length - 1);
    else if (key.name === "pageup" || key.name === "pagedown") {
      this.selected = Math.max(0, Math.min(available.length - 1, this.selected + (key.name === "pageup" ? -6 : 6)));
    } else if (key.name === "backspace") {
      this.query = this.query.slice(0, -1); this.selected = 0;
    } else if (key.ctrl && key.name === "u") {
      this.query = ""; this.selected = 0;
    } else if (!key.ctrl && !key.meta && text && /^[\x20-\x7e]+$/.test(text)) {
      this.query = (this.query + text).slice(0, 128); this.selected = 0;
    }
    return undefined;
  }

  rows(columns: number, height: number): string[] {
    // Metadata is untrusted. Printable ASCII gives exact cells; only our borders use Unicode.
    const clean = (text: string): string => text.replace(/[^\x20-\x7e]/g, " ");
    const width = Math.max(1, Math.min(88, Math.floor(columns) - 1));
    const budget = Math.max(1, Math.floor(height) - 2);
    const available = this.choices();
    const selected = available[this.selected];
    const footer = "Up/Down | Enter choose | Esc/Left back | Ctrl+C cancel";
    if (width < 24 || budget < 8) {
      return [selected ? `> ${selected.label}` : "No matches", this.page.title, footer]
        .slice(0, budget).map((row) => clean(row).slice(0, width));
    }
    const inner = width - 4;
    const row = (text: string): string => `│ ${clean(text).slice(0, inner).padEnd(inner)} │`;
    const visible = Math.max(1, Math.min(12, budget - 6));
    const start = Math.floor(this.selected / visible) * visible;
    return [
      `╭${"─".repeat(width - 2)}╮`,
      row(this.page.title),
      row(this.page.description),
      row(`Filter: ${this.query || "(type to filter)"} | ${available.length ? this.selected + 1 : 0}/${available.length}`),
      ...(!available.length ? [row("No matches")] : available.slice(start, start + visible).map((choice, index) => row(`${start + index === this.selected ? ">" : " "} ${choice.label}`))),
      row(footer),
      `╰${"─".repeat(width - 2)}╯`,
    ];
  }
}
