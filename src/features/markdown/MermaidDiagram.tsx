import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import type { MermaidConfig } from "mermaid";
import { findVerticalScrollContainer } from "./scrollWithinContainer";

type RenderState =
  | { status: "loading" }
  | { status: "ready"; svg: string; diagramType: string }
  | { status: "error"; error: string };

const mermaidPalettes = {
  white: {
    primaryColor: "#f6f8fa",
    primaryBorderColor: "#d0d7de",
    primaryTextColor: "#1f2937",
    secondaryColor: "#f8fafc",
    secondaryBorderColor: "#cbd5e1",
    tertiaryColor: "#ffffff",
    tertiaryBorderColor: "#e2e8f0",
    lineColor: "#64748b",
    textColor: "#1f2937",
    clusterBkg: "#f8fafc",
    clusterBorder: "#d0d7de",
    edgeLabelBackground: "#ffffff",
  },
  light: {
    primaryColor: "#f6f3ec",
    primaryBorderColor: "#d4cbbd",
    primaryTextColor: "#2b2824",
    secondaryColor: "#faf8f4",
    secondaryBorderColor: "#dcd5c8",
    tertiaryColor: "#fcfaf5",
    tertiaryBorderColor: "#e2dcd2",
    lineColor: "#78716c",
    textColor: "#2b2824",
    clusterBkg: "#faf8f4",
    clusterBorder: "#dcd5c8",
    edgeLabelBackground: "#fcfaf5",
  },
  dark: {
    primaryColor: "#1e2430",
    primaryBorderColor: "#364152",
    primaryTextColor: "#e2e8f0",
    secondaryColor: "#242b38",
    secondaryBorderColor: "#475569",
    tertiaryColor: "#161b24",
    tertiaryBorderColor: "#334155",
    lineColor: "#94a3b8",
    textColor: "#e2e8f0",
    clusterBkg: "#161b24",
    clusterBorder: "#334155",
    edgeLabelBackground: "#161b24",
  },
};

type MermaidTheme = keyof typeof mermaidPalettes;

export function resolveMermaidTheme(theme: string | null, forPdf = false): MermaidTheme {
  if (forPdf || theme === "white") return "white";
  return theme === "dark" ? "dark" : "light";
}

export function createMermaidConfig(theme: MermaidTheme): MermaidConfig {
  return {
    startOnLoad: false,
    securityLevel: "strict",
    suppressErrorRendering: true,
    theme: "base",
    htmlLabels: true,
    themeVariables: {
      ...mermaidPalettes[theme],
      darkMode: theme === "dark",
      background: mermaidPalettes[theme].edgeLabelBackground,
      strokeWidth: 1.3,
      fontSize: "14px",
      fontFamily: '"Inter", "HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif',
    },
    flowchart: {
      htmlLabels: true,
      useMaxWidth: false,
      wrappingWidth: 680,
      padding: 14,
      nodeSpacing: 36,
      rankSpacing: 46,
      curve: "rounded",
    },
  };
}

let configuredTheme: MermaidTheme | undefined;
let renderQueue: Promise<unknown> = Promise.resolve();

function renderThemedMermaid(
  id: string,
  source: string,
  theme: MermaidTheme,
  cancelled: () => boolean,
) {
  // Mermaid reads a global configuration throughout each asynchronous render.
  const render = renderQueue.then(async () => {
    if (cancelled()) return;
    const { default: mermaid } = await import("mermaid");
    if (cancelled()) return;
    if (theme !== configuredTheme) {
      mermaid.initialize(createMermaidConfig(theme));
      configuredTheme = theme;
    }
    return mermaid.render(id, source);
  });
  renderQueue = render.catch(() => undefined);
  return render;
}

function conciseMermaidError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message
      .replace(/^Error:\s*/i, "")
      .split("\n")[0]
      ?.trim() || "Unknown error"
  );
}

interface MermaidDiagramProps {
  code: string;
  actions?: ReactNode;
  actionsVisible?: boolean;
  children?: ReactNode;
}

interface DiagramSize {
  width: number;
  height: number;
  viewportWidth: number;
}

const MIN_DIAGRAM_SCALE = 0.5;
const MAX_DIAGRAM_SCALE = 2.5;
const DIAGRAM_SCALE_STEP = 0.1;

export function fitMermaidDiagram(
  width: number,
  height: number,
  viewportWidth: number,
): DiagramSize {
  const fittedWidth = Math.min(width, viewportWidth);
  return { width: fittedWidth, height: (fittedWidth * height) / width, viewportWidth };
}

export function stepMermaidScale(scale: number, direction: number) {
  const next = Math.round((scale + direction * DIAGRAM_SCALE_STEP) * 10) / 10;
  return Math.min(MAX_DIAGRAM_SCALE, Math.max(MIN_DIAGRAM_SCALE, next));
}

export function handleMermaidWheel(
  event: WheelEvent,
  viewport: HTMLElement,
  isHorizontallyOverflowing: boolean,
  zoom: (direction: number) => void,
) {
  const deltaMode = event.deltaMode;
  const { deltaX, deltaY } = event;
  if (event.ctrlKey || event.metaKey) {
    if (deltaY === 0) return;
    event.preventDefault();
    event.stopPropagation();
    zoom(-Math.sign(deltaY));
    return;
  }
  if (!isHorizontallyOverflowing || event.shiftKey || Math.abs(deltaY) <= Math.abs(deltaX)) return;

  const scroller = findVerticalScrollContainer(viewport) ?? viewport.ownerDocument.scrollingElement;
  if (!scroller) return;
  const unit =
    deltaMode === 1
      ? parseFloat(window.getComputedStyle(scroller).lineHeight) || 16
      : deltaMode === 2
        ? scroller.clientHeight
        : 1;
  scroller.scrollTop += deltaY * unit;
  event.preventDefault();
}

export function MermaidDiagram({ code, actions, actionsVisible, children }: MermaidDiagramProps) {
  const { t } = useTranslation();
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const renderNonce = useRef(0);
  const diagramRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [theme, setTheme] = useState(() =>
    resolveMermaidTheme(
      typeof document === "undefined" ? null : document.documentElement.getAttribute("data-theme"),
    ),
  );
  const [scale, setScale] = useState(1);
  const [baseSize, setBaseSize] = useState<DiagramSize | null>(null);
  const [renderState, setRenderState] = useState<RenderState>({ status: "loading" });
  const isHorizontallyOverflowing = Boolean(
    baseSize && baseSize.width * scale > baseSize.viewportWidth,
  );

  useLayoutEffect(() => {
    const html = document.documentElement;
    const forPdf = Boolean(diagramRef.current?.closest("[data-pdf-export-surface]"));
    const updateTheme = () =>
      setTheme(resolveMermaidTheme(html.getAttribute("data-theme"), forPdf));
    updateTheme();
    if (forPdf) return;
    const observer = new MutationObserver(updateTheme);
    observer.observe(html, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const source = code.trim();
    let cancelled = false;
    const nonce = ++renderNonce.current;

    if (!source) {
      setRenderState({ status: "error", error: "empty" });
      return;
    }

    // Keep the current diagram in place while a source or theme edit renders.
    setRenderState((current) => (current.status === "ready" ? current : { status: "loading" }));
    const timer = window.setTimeout(() => {
      void renderThemedMermaid(`floral-mermaid-${reactId}-${nonce}`, source, theme, () => cancelled)
        .then((result) => {
          if (!cancelled && result) {
            setRenderState({ status: "ready", svg: result.svg, diagramType: result.diagramType });
          }
        })
        .catch((error: unknown) => {
          if (!cancelled) setRenderState({ status: "error", error: conciseMermaidError(error) });
        });
    }, 160);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [code, reactId, theme]);

  const measureDiagram = useCallback(() => {
    const viewport = viewportRef.current;
    const svg = stageRef.current?.querySelector<SVGSVGElement>("svg");
    if (!viewport?.clientWidth || !svg) return;

    const viewBox = svg.viewBox.baseVal;
    if (!viewBox.width || !viewBox.height) return;
    const next = fitMermaidDiagram(viewBox.width, viewBox.height, viewport.clientWidth);
    setBaseSize((current) =>
      current?.width === next.width &&
      current.height === next.height &&
      current.viewportWidth === next.viewportWidth
        ? current
        : next,
    );
  }, []);

  useLayoutEffect(() => {
    if (renderState.status !== "ready") return;
    measureDiagram();
    const viewport = viewportRef.current;
    if (!viewport || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measureDiagram);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [measureDiagram, renderState]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const handleWheel = (event: WheelEvent) =>
      handleMermaidWheel(event, viewport, isHorizontallyOverflowing, (direction) =>
        setScale((current) => stepMermaidScale(current, direction)),
      );
    viewport.addEventListener("wheel", handleWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", handleWheel);
  }, [isHorizontallyOverflowing, renderState.status]);

  const resetLabel = t("common.reset", { defaultValue: "恢复默认" });
  return (
    <div ref={diagramRef} className="mermaid-diagram" data-render-status={renderState.status}>
      {(renderState.status === "ready" || actions) && (
        <div
          className="mermaid-diagram-toolbar"
          data-visible={actionsVisible || scale !== 1}
          contentEditable={false}
          role="group"
          aria-label={t("markdown.mermaid.diagram", { defaultValue: "Mermaid 流程图" })}
        >
          {renderState.status === "ready" && (
            <>
              <button
                type="button"
                aria-label={t("markdown.mermaid.zoomOut", { defaultValue: "缩小流程图" })}
                disabled={scale <= MIN_DIAGRAM_SCALE}
                onClick={() => setScale((current) => stepMermaidScale(current, -1))}
              >
                −
              </button>
              <button
                type="button"
                title={resetLabel}
                aria-label={`${Math.round(scale * 100)}% · ${resetLabel}`}
                onClick={() => setScale(1)}
              >
                {Math.round(scale * 100)}%
              </button>
              <button
                type="button"
                aria-label={t("markdown.mermaid.zoomIn", { defaultValue: "放大流程图" })}
                disabled={scale >= MAX_DIAGRAM_SCALE}
                onClick={() => setScale((current) => stepMermaidScale(current, 1))}
              >
                +
              </button>
            </>
          )}
          {actions}
        </div>
      )}
      {children}
      {renderState.status === "loading" && (
        <div className="mermaid-diagram-state" role="status">
          {t("markdown.mermaid.rendering", { defaultValue: "正在绘制流程图…" })}
        </div>
      )}
      {renderState.status === "error" && (
        <div className="mermaid-diagram-error" role="alert">
          <span>{t("markdown.mermaid.invalid", { defaultValue: "流程图语法暂时无法渲染" })}</span>
          {renderState.error !== "empty" && <small>{renderState.error}</small>}
        </div>
      )}
      {renderState.status === "ready" && (
        <div
          ref={viewportRef}
          className="mermaid-diagram-viewport"
          data-horizontal-overflow={isHorizontallyOverflowing}
          title={t("markdown.mermaid.zoomHint", {
            defaultValue: "按住 Ctrl 或 Command 并滚动滚轮可缩放流程图",
          })}
        >
          <div
            ref={stageRef}
            className="mermaid-diagram-canvas"
            data-diagram-type={renderState.diagramType}
            role="img"
            aria-label={t("markdown.mermaid.diagram", { defaultValue: "Mermaid 流程图" })}
            style={
              baseSize
                ? { width: baseSize.width * scale, height: baseSize.height * scale }
                : undefined
            }
            dangerouslySetInnerHTML={{ __html: renderState.svg }}
          />
        </div>
      )}
    </div>
  );
}
