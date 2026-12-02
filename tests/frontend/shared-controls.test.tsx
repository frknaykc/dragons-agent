import { readdirSync, readFileSync } from "node:fs";
import { createRef } from "react";
import ts from "typescript";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Button } from "../../desktop/src/components/ui/button.js";
import { Input } from "../../desktop/src/components/ui/input.js";
import { NativeSelect, NativeSelectOption } from "../../desktop/src/components/ui/native-select.js";
import { Textarea } from "../../desktop/src/components/ui/textarea.js";

afterEach(cleanup);

it("sources interactive controls, form labels, feedback and previews from shared UI in all application documents", () => {
  const raw = new Set(["button", "input", "select", "textarea", "option", "label", "fieldset", "legend",
    "dialog", "details", "summary", "datalist", "table", "pre"]);
  const roles = new Set(["button", "slider", "switch", "separator", "tab", "tablist", "checkbox", "alert", "status"]);
  const violations: string[] = [];
  const files = ["desktop/src", "desktop/surfaces"].flatMap(dir => ts.sys.readDirectory(dir, [".tsx"], ["**/components/ui/**"]));
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
    function inspect(node: ts.Node) {
      let violation: string | undefined;
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName.getText(source);
        if (raw.has(tag)) violation = tag;
        if (/^[a-z]/.test(tag)) {
          for (const attr of node.attributes.properties) {
            if (ts.isJsxAttribute(attr) && attr.name.getText(source) === "role" && attr.initializer
                && ts.isStringLiteral(attr.initializer) && roles.has(attr.initializer.text)) violation = tag + " role=" + attr.initializer.text;
          }
        }
      } else if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const name = node.moduleSpecifier.text;
        if (name === "radix-ui" || name === "cmdk" || name.startsWith("@radix-ui/react-")) violation = name;
      }
      if (violation) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        violations.push(`${file}:${line + 1} uses ${violation}`);
      }
      ts.forEachChild(node, inspect);
    }
    inspect(source);
  }
  expect(violations).toEqual([]);
});

it("keeps fixed font sizes, line heights and tracking in the shared foundation", () => {
  const violations: string[] = [];
  for (const file of readdirSync("desktop/src").filter(name => name.endsWith(".css") && name !== "foundation.css")) {
    const source = readFileSync("desktop/src/" + file, "utf8");
    for (const [index, line] of source.split("\n").entries()) {
      if (/(?:font-size|line-height|letter-spacing)\s*:\s*-?[\d.]+(?:px|rem|em)\b|font\s*:[^;}]*\/[\d.]+px/.test(line)) {
        violations.push(file + ":" + (index + 1));
      }
    }
  }
  expect(violations).toEqual([]);
});

it("preserves form submission, label association and focus through each shared control", () => {
  const field = createRef<HTMLInputElement>(), save = createRef<HTMLButtonElement>();
  const submit = vi.fn();
  render(<form onSubmit={(event) => { event.preventDefault(); submit(new FormData(event.currentTarget)); }}>
    <label>Title<Input ref={field} name="title" defaultValue="Draft" /></label>
    <label>View<NativeSelect name="view" size="sm"><NativeSelectOption value="compact">Compact</NativeSelectOption></NativeSelect></label>
    <label>Note<Textarea name="note" defaultValue="Local" /></label>
    <Button type="button" variant="ghost" size="icon-xs" aria-label="More" />
    <Button ref={save}>Save</Button>
  </form>);
  field.current!.focus();
  expect(document.activeElement).toBe(screen.getByLabelText("Title"));
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  expect(submit).not.toHaveBeenCalled();
  expect(screen.getByLabelText("View").getAttribute("data-size")).toBe("sm");
  save.current!.focus();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Save" }));
  fireEvent.click(save.current!);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(Object.fromEntries(submit.mock.calls[0]![0])).toEqual({ title: "Draft", view: "compact", note: "Local" });
});

it("composes the size and variant onto the Radix slot without creating another focus target", () => {
  const activate = vi.fn();
  render(<Button asChild variant="link" size="sm" onClick={activate}><a href="#settings">Settings</a></Button>);
  const link = screen.getByRole("link", { name: "Settings" });
  expect(link.getAttribute("data-slot")).toBe("button");
  expect(link.getAttribute("data-variant")).toBe("link");
  expect(link.getAttribute("data-size")).toBe("sm");
  expect(screen.queryByRole("button")).toBeNull();
  link.focus();
  fireEvent.click(link);
  expect(document.activeElement).toBe(link);
  expect(activate).toHaveBeenCalledTimes(1);
});
