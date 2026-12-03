import { expect, type ElectronApplication, type Locator, type Page, type TestInfo } from "@playwright/test";
import { writeFile } from "node:fs/promises";

// Only the five isolated, credential-free fixtures opt in. Never capture the desktop,
// process environment, real profiles or arbitrary application console output.
export async function sidebarMetrics(element: Locator) {
  return element.evaluate(node => {
    const el = node as HTMLElement;
    const css = getComputedStyle(el);
    const borderLeft = parseFloat(css.borderLeftWidth), borderRight = parseFloat(css.borderRightWidth);
    return { outerWidth: el.getBoundingClientRect().width, clientWidth: el.clientWidth, offsetWidth: el.offsetWidth,
      borderLeft, borderRight, scrollbarWidth: el.offsetWidth - el.clientWidth - borderLeft - borderRight,
      clientHeight: el.clientHeight, scrollHeight: el.scrollHeight, scrollWidth: el.scrollWidth };
  });
}

export class ElectronEnvironment {
  private requested: { kind: "outer" | "content"; width: number; height: number } | null = null;
  private records: unknown[] = [];
  private tracing = false;
  private launch = 0;

  constructor(private app: ElectronApplication, private page: Page, private info: TestInfo) {}

  async start() {
    this.launch++;
    await this.page.context().tracing.start({ screenshots: true, snapshots: true, sources: false });
    this.tracing = true;
    const area = await this.app.evaluate(({ screen }) => screen.getPrimaryDisplay().workAreaSize);
    this.requested = { kind: "outer", width: Math.min(1680, area.width), height: Math.min(1000, area.height) };
    await this.record("startup");
  }

  async restart(app: ElectronApplication, page: Page) {
    this.app = app;
    this.page = page;
    await this.start();
  }

  async record(phase: string, measurements?: unknown) {
    const native = await this.app.evaluate(({ BrowserWindow, screen }) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      const display = screen.getDisplayMatching(win.getBounds());
      return { display: { bounds: display.bounds, workArea: display.workArea, scaleFactor: display.scaleFactor },
        window: { bounds: win.getBounds(), contentBounds: win.getContentBounds(), minimumSize: win.getMinimumSize(),
          maximumSize: win.getMaximumSize(), zoomFactor: win.webContents.getZoomFactor() } };
    });
    const renderer = await this.page.evaluate(() => ({ innerWidth, innerHeight, devicePixelRatio,
      inspectorActive: document.querySelector('[data-split="inspector"]')?.getAttribute("data-active") ?? null }));
    const entry = { phase, launch: this.launch, requested: this.requested, ...native, renderer, ...(measurements === undefined ? {} : { measurements }) };
    this.records.push(entry);
    console.log(`ELECTRON_ENVIRONMENT ${JSON.stringify(entry)}`);
    await writeFile(this.info.outputPath("electron-environment.json"), JSON.stringify(this.records, null, 2));
    return entry;
  }

  async resize(kind: "outer" | "content", width: number, height: number) {
    this.requested = { kind, width, height };
    const win = await this.app.browserWindow(this.page);
    await this.record("before-resize");
    await win.evaluate((window, size) => {
      if (size.kind === "content") window.setContentSize(size.width, size.height);
      else window.setSize(size.width, size.height);
    }, this.requested);
    try {
      await expect.poll(async () => kind === "content"
        ? this.page.evaluate(() => [innerWidth, innerHeight])
        : win.evaluate(window => window.getSize()),
      `ELECTRON_ENVIRONMENT_PRECONDITION: requested ${kind} ${width}×${height}`).toEqual([width, height]);
    } finally {
      await this.record("after-resize");
    }
  }

  async requireWideInspector() {
    await expect.poll(() => this.page.evaluate(() => innerWidth),
      "ELECTRON_ENVIRONMENT_PRECONDITION: wide inspector requires viewport >=1280px").toBeGreaterThanOrEqual(1280);
    await expect(this.page.locator('[data-split="inspector"]'),
      "Wide inspector scenario requires the active panel layout").toHaveAttribute("data-active", "true");
    await this.record("wide-inspector");
  }

  async failure(error: unknown) {
    // Best-effort independent captures must not replace the original test failure.
    const failures: string[] = [];
    const attempt = async (label: string, action: () => Promise<unknown>) => {
      try { await action(); } catch { failures.push(`${label}: unavailable`); }
    };
    await attempt("geometry", () => this.record("failure"));
    await attempt("screenshot", () => this.page.screenshot({ path: this.info.outputPath("failure.png"), timeout: 5000 }));
    await attempt("error-context", async () => {
      const snapshot = await this.page.locator("body").ariaSnapshot({ timeout: 5000 });
      await writeFile(this.info.outputPath("error-context.md"), `# Isolated Electron fixture at failure\n\n\`\`\`yaml\n${snapshot}\n\`\`\`\n`);
    });
    await attempt("trace", () => this.stop(true));
    await writeFile(this.info.outputPath("failure.log"), `${String(error)}\n${failures.join("\n")}\n`);
  }

  async stop(failed = false) {
    if (!this.tracing) return;
    this.tracing = false;
    await this.page.context().tracing.stop(failed ? { path: this.info.outputPath(`trace-${this.launch}.zip`) } : {});
  }
}
