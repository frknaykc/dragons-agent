import { cleanup, render, screen, within } from "@testing-library/react";
import { Folder } from "lucide-react";
import { afterEach, expect, it } from "vitest";
import { FeedbackMessage } from "../../desktop/src/components/ui/alert.js";
import { Button } from "../../desktop/src/components/ui/button.js";
import { EmptyState } from "../../desktop/src/components/ui/empty.js";
import { Progress } from "../../desktop/src/components/ui/progress.js";
import { LoadingStatus, Spinner } from "../../desktop/src/components/ui/spinner.js";

afterEach(cleanup);

it("announces loading once and preserves a standalone spinner's accessible name", () => {
  const view = render(<Spinner aria-label="Reading a snapshot" />);
  expect(screen.getByRole("status", { name: "Reading a snapshot" })).toBeTruthy();
  for (const skeleton of [false, true]) {
    view.rerender(<LoadingStatus skeleton={skeleton}>Reading a snapshot</LoadingStatus>);
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("Reading a snapshot");
    expect(status.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
    expect(within(status).queryByRole("status")).toBeNull();
  }
});

it("keeps empty-state recovery controls out of the announcement", () => {
  render(<EmptyState icon={Folder} title="No matching files" description="Try another search." announce>
    <Button>Clear filters</Button>
  </EmptyState>);
  const status = screen.getByRole("status");
  expect(within(status).getByRole("heading", { name: "No matching files" })).toBeTruthy();
  expect(status.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  expect(within(status).queryByRole("button")).toBeNull();
  expect(screen.getByRole("button", { name: "Clear filters" })).toBeTruthy();
});

it.each([["default", "status"], ["success", "status"], ["warning", "status"], ["destructive", "alert"]] as const)(
  "uses %s feedback with the %s announcement role", (variant, role) => {
    render(<FeedbackMessage variant={variant}>File operation</FeedbackMessage>);
    const message = screen.getByRole(role);
    expect(message.textContent).toBe("File operation");
    expect(message.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  }
);

it("keeps measured progress and the accessible range synchronized for custom totals", () => {
  const view = render(<Progress aria-label="Upload" max={8} value={2} />);
  const bar = screen.getByRole("progressbar", { name: "Upload" });
  const indicator = bar.querySelector<HTMLElement>('[data-slot="progress-indicator"]')!;
  expect(bar.getAttribute("aria-valuenow")).toBe("2");
  expect(bar.getAttribute("aria-valuemax")).toBe("8");
  expect(indicator.style.transform).toBe("translateX(-75%)");
  for (const value of [undefined, null, -1, 9, Infinity, NaN]) {
    view.rerender(<Progress aria-label="Upload" max={8} value={value} />);
    expect(bar.getAttribute("data-state")).toBe("indeterminate");
    expect(bar.hasAttribute("aria-valuenow")).toBe(false);
    expect(indicator.style.transform).toBe("");
  }
  view.rerender(<Progress aria-label="Upload" max={0} value={100} />);
  expect(bar.getAttribute("aria-valuemax")).toBe("100");
  expect(bar.getAttribute("data-state")).toBe("complete");
});
