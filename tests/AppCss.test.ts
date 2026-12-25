import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

describe("app font stacks", () => {
  test("uses HarmonyOS Sans SC as the CJK fallback for monospace UI text", () => {
    const css = readFileSync(new URL("../src/App.css", import.meta.url), "utf8");

    expect(css).toMatch(/--font-mono:[\s\S]*"HarmonyOS Sans SC"[\s\S]*monospace;/);
  });

  test("keeps Mermaid foreignObject sub, sup, and katex wrappers statically positioned for WebKitGTK", () => {
    const css = readFileSync(new URL("../src/App.css", import.meta.url), "utf8");

    expect(css).toMatch(
      /\.mermaid-diagram-canvas foreignObject sub,\s*\.mermaid-diagram-canvas foreignObject sup\s*\{[^}]*position:\s*static\s*!important;/,
    );
    expect(css).toMatch(
      /\.mermaid-diagram-canvas foreignObject \.katex\s*\{[^}]*position:\s*static\s*!important;/,
    );
  });
});
