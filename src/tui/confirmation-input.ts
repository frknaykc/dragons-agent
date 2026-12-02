import type { InputAction } from "./input.js";

/** Local management consent, separate from secrets and runtime tool approval. */
export class ConfirmationInput {
  #value = "";
  #finish?: (confirmed: boolean) => void;
  get active(): boolean { return this.#finish !== undefined; }
  get prompt(): string { return `Type yes then Enter; Esc cancels: ${this.#value}`; }
  request(signal: AbortSignal, changed: () => void): Promise<boolean> {
    if (this.active || signal.aborted) return Promise.resolve(false);
    return new Promise((resolve) => {
      const abort = (): void => this.cancel();
      this.#finish = (confirmed) => {
        this.#value = "";
        this.#finish = undefined;
        signal.removeEventListener("abort", abort);
        resolve(confirmed);
        changed();
      };
      signal.addEventListener("abort", abort, { once: true });
      changed();
    });
  }
  cancel(): void { this.#finish?.(false); }
  handle(action: InputAction): void {
    if (!this.active) return;
    if (["cancel", "interrupt", "quit"].includes(action.type)) this.cancel();
    else if (action.type === "enter") this.#finish?.(this.#value === "yes");
    else if (action.type === "backspace") this.#value = this.#value.slice(0, -1);
    else if (action.type === "insert") this.#value = (this.#value + action.text).slice(0, 64);
  }
}
