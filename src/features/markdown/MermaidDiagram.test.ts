import { afterEach, describe, expect, test, vi } from "vitest";
import {
  createMermaidConfig,
  fitMermaidDiagram,
  handleMermaidWheel,
  resolveMermaidTheme,
  stepMermaidScale,
} from "./MermaidDiagram";

describe("Mermaid render configuration", () => {
  test("uses wide HTML labels and rounded paths at natural diagram size", () => {
    expect(createMermaidConfig("white")).toMatchObject({
      securityLevel: "strict",
      htmlLabels: true,
      flowchart: {
        htmlLabels: true,
        useMaxWidth: false,
        wrappingWidth: 680,
        padding: 14,
        nodeSpacing: 36,
        rankSpacing: 46,
        curve: "rounded",
      },
      themeVariables: { fontSize: "14px", strokeWidth: 1.3 },
    });
  });

  test.each([
    ["white", "#f6f8fa", "#1f2937", "#ffffff"],
    ["light", "#f6f3ec", "#2b2824", "#fcfaf5"],
    ["dark", "#1e2430", "#e2e8f0", "#161b24"],
  ] as const)(
    "uses the %s palette",
    (theme, primaryColor, primaryTextColor, edgeLabelBackground) => {
      expect(resolveMermaidTheme(theme)).toBe(theme);
      expect(createMermaidConfig(theme).themeVariables).toMatchObject({
        primaryColor,
        primaryTextColor,
        edgeLabelBackground,
        darkMode: theme === "dark",
      });
    },
  );

  test("defaults to warm paper and uses the white theme for PDF export", () => {
    expect(resolveMermaidTheme(null)).toBe("light");
    expect(resolveMermaidTheme("dark", true)).toBe("white");
  });

  test("forwards a vertical wheel gesture to the document when no ancestor can scroll", () => {
    const scrollingElement = { scrollTop: 100 };
    const element = {
      parentElement: null,
      ownerDocument: { scrollingElement },
    } as unknown as HTMLElement;
    const event = wheel({ deltaY: 45 });
    handleMermaidWheel(event, element, true, vi.fn());
    expect(scrollingElement.scrollTop).toBe(145);
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });

  test("keeps the natural size when it fits and preserves aspect ratio when shrinking", () => {
    expect(fitMermaidDiagram(640, 160, 800)).toEqual({
      width: 640,
      height: 160,
      viewportWidth: 800,
    });
    expect(fitMermaidDiagram(640, 160, 200)).toEqual({
      width: 200,
      height: 50,
      viewportWidth: 200,
    });
  });
});

function wheel(overrides: Partial<WheelEvent> = {}) {
  return {
    deltaMode: 0,
    deltaX: 0,
    deltaY: 40,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...overrides,
  } as WheelEvent;
}

describe("Mermaid wheel handling", () => {
  afterEach(() => vi.unstubAllGlobals());

  function viewport() {
    const scroller = { scrollTop: 100, scrollHeight: 1000, clientHeight: 200 };
    const parent = { scrollHeight: 100, clientHeight: 100, parentElement: scroller };
    vi.stubGlobal("window", {
      getComputedStyle: (element: unknown) => ({
        overflowY: element === scroller ? "auto" : "visible",
        lineHeight: "20px",
      }),
    });
    return { element: { parentElement: parent } as unknown as HTMLElement, scroller };
  }

  test.each([
    [false, {}],
    [true, { deltaX: 60 }],
    [true, { shiftKey: true }],
    [true, { ctrlKey: true, deltaY: 0 }],
  ] as const)(
    "preserves native scrolling where appropriate (horizontal overflow: %s, %j)",
    (overflow, overrides) => {
      const event = wheel(overrides);
      const { element, scroller } = viewport();
      const zoom = vi.fn();
      handleMermaidWheel(event, element, overflow, zoom);
      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(scroller.scrollTop).toBe(100);
      expect(zoom).not.toHaveBeenCalled();
    },
  );

  test.each([
    [0, 40, 140],
    [1, -2, 60],
    [2, 1, 300],
  ])("forwards deltaMode %s to the nearest vertical scroller", (deltaMode, deltaY, scrollTop) => {
    const event = wheel({ deltaMode, deltaY });
    const { element, scroller } = viewport();
    const zoom = vi.fn();
    handleMermaidWheel(event, element, true, zoom);
    expect(scroller.scrollTop).toBe(scrollTop);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(event.stopPropagation).not.toHaveBeenCalled();
    expect(zoom).not.toHaveBeenCalled();
  });

  test.each([
    [{ ctrlKey: true, deltaY: -40 }, 1],
    [{ metaKey: true, deltaY: 40 }, -1],
  ] as const)("zooms with Ctrl or Command (%j)", (overrides, direction) => {
    const event = wheel(overrides);
    const { element, scroller } = viewport();
    const zoom = vi.fn();
    handleMermaidWheel(event, element, false, zoom);
    expect(scroller.scrollTop).toBe(100);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(event.stopPropagation).toHaveBeenCalledOnce();
    expect(zoom).toHaveBeenCalledExactlyOnceWith(direction);
  });

  test("keeps zoom within bounds and returns to 100% exactly", () => {
    expect(stepMermaidScale(0.5, -1)).toBe(0.5);
    expect(stepMermaidScale(2.5, 1)).toBe(2.5);
    expect(stepMermaidScale(stepMermaidScale(1, 1), -1)).toBe(1);
  });
});
