import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { createTaskToggle, MarkdownPreview } from "./MarkdownPreview";

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
}));

describe("MarkdownPreview", () => {
  test.each([
    [" ", "x"],
    ["x", " "],
    ["X", " "],
  ])("changes only the selected task marker from %j to %j", (marker, expected) => {
    const content = `> 1. [${marker}] **原文**\r\n>    - [ ] 子项\r\n`;
    const onContentChange = vi.fn();

    createTaskToggle(content, content.indexOf("[") + 1, onContentChange)?.();

    expect(onContentChange).toHaveBeenCalledExactlyOnceWith(
      `> 1. [${expected}] **原文**\r\n>    - [ ] 子项\r\n`,
    );
  });

  test("rejects offsets that do not identify a valid marker", () => {
    const onContentChange = vi.fn();
    expect(createTaskToggle("- [x] Task", 2, onContentChange)).toBeUndefined();
    expect(createTaskToggle("- [?] Task", 3, onContentChange)).toBeUndefined();
    expect(onContentChange).not.toHaveBeenCalled();
  });

  test("keeps task checkboxes disabled in a read-only preview", () => {
    const markup = renderToStaticMarkup(<MarkdownPreview content="- [x] Completed task" />);

    expect(markup.match(/<input[^>]+>/)?.[0]).toContain('disabled=""');
    expect(markup.match(/<input[^>]+>/)?.[0]).toContain('checked=""');
    expect(markup).toContain('aria-label="Completed task"');
  });

  test.each([false, true])(
    "enables Markdown task checkboxes with renderHtml = %s",
    (renderHtml) => {
      const markup = renderToStaticMarkup(
        <MarkdownPreview
          content={"- [ ] Open task\n- [X] Completed task"}
          renderHtml={renderHtml}
          onContentChange={vi.fn()}
        />,
      );

      const [open, completed] = markup.match(/<input[^>]+>/g) ?? [];
      expect(open).toContain('aria-label="Open task"');
      expect(open).not.toContain('checked=""');
      expect(open).not.toContain('disabled=""');
      expect(completed).toContain('checked=""');
      expect(completed).not.toContain('disabled=""');
    },
  );

  test("keeps raw HTML checkboxes disabled with an editable preview", () => {
    const markup = renderToStaticMarkup(
      <MarkdownPreview
        content={'- [ ] Task\n\n<input type="checkbox" data-task-offset="3">'}
        renderHtml
        onContentChange={vi.fn()}
      />,
    );

    const [task, raw] = markup.match(/<input[^>]+>/g) ?? [];
    expect(task).not.toContain('disabled=""');
    expect(raw).toContain('disabled=""');
  });

  test("marks rendered Markdown content as selectable", () => {
    const markup = renderToStaticMarkup(<MarkdownPreview content="# 花笺\n\n正文" />);

    expect(markup).toContain("markdown-selectable");
    expect(markup).toContain("<h1");
    expect(markup).toContain("花笺");
    expect(markup).toContain("正文");
  });

  test("keeps code block controls outside the horizontally scrollable pre", () => {
    const markup = renderToStaticMarkup(
      <MarkdownPreview content={"```text\nvery long code line\n```"} />,
    );

    const preOpenIndex = markup.indexOf("<pre");
    const preCloseIndex = markup.indexOf("</pre>");
    const buttonIndex = markup.indexOf("<button");

    expect(markup).toContain("markdown-code-block");
    expect(markup).toContain("markdown-code-scroll");
    expect(preCloseIndex).toBeGreaterThan(-1);
    expect(buttonIndex < preOpenIndex || buttonIndex > preCloseIndex).toBe(true);
  });

  test("recognizes Mermaid fences as diagrams instead of ordinary code blocks", () => {
    const markup = renderToStaticMarkup(
      <MarkdownPreview content={"```mermaid\nflowchart LR\n  A --> B\n```"} />,
    );

    expect(markup).toContain("mermaid-preview-card");
    expect(markup).toContain("正在绘制流程图");
    expect(markup).not.toContain("markdown-code-scroll");
  });

  test("renders tables with the adaptive striped table shell", () => {
    const markup = renderToStaticMarkup(
      <MarkdownPreview
        content={"| 等级 | 说明 |\n| --- | --- |\n| L1 | 短内容 |\n| L2 | 可以自动换行的较长内容 |"}
      />,
    );

    expect(markup).toContain("markdown-table-scroll");
    expect(markup).toContain("markdown-rendered-table");
    expect(markup).toContain("markdown-rendered-table__header");
    expect(markup).toContain("markdown-rendered-table__cell");
  });

  test("keeps every heading level bold", () => {
    const markup = renderToStaticMarkup(
      <MarkdownPreview content={"# 一级\n\n#### 四级\n\n##### 五级\n\n###### 六级"} />,
    );

    expect(markup.match(/font-bold/g)).toHaveLength(4);
    expect(markup).toContain("<h5");
    expect(markup).toContain("<h6");
  });
});

describe("MarkdownPreview inline formatting", () => {
  test.each([false, true])("renders CJK spans and GFM links with renderHtml = %s", (renderHtml) => {
    const content = [
      "从**宽带射频解调底座（`80mparse`）**到**因果跨层异常检测模型（`ble_seq_detect` v5.4）**的全链路",
      "遵循**“单一模型”**原则，达到**99.5%**以上，文*《说明》*字",
      "原方案~~旧版（v1）~~已废弃，标记==重点（必看）==内容",
      "https://example.org/path",
    ].join("\n\n");
    const markup = renderToStaticMarkup(
      <MarkdownPreview content={content} renderHtml={renderHtml} />,
    );
    expect(markup).toContain(
      "从<strong>宽带射频解调底座（<code>80mparse</code>）</strong>到<strong>因果跨层异常检测模型（<code>ble_seq_detect</code> v5.4）</strong>的全链路",
    );
    expect(markup).toContain("遵循<strong>“单一模型”</strong>原则，达到<strong>99.5%</strong>以上");
    expect(markup).toMatch(/文<em[^>]*>《说明》<\/em>字/);
    expect(markup).toContain(
      "原方案<del>旧版（v1）</del>已废弃，标记<mark>重点（必看）</mark>内容",
    );
    expect(markup).toContain('href="https://example.org/path"');
  });

  test("renders definitions, footnotes and ordinary links together", () => {
    const markup = renderToStaticMarkup(
      <MarkdownPreview
        content={"[引用][doc] 和 [原文](/original) [^1]\n\n[doc]: /doc\n\n[^1]: 注释内容"}
      />,
    );
    expect(markup).toContain('href="/doc"');
    expect(markup).toContain('href="/original"');
    expect(markup).toContain("注释内容");
    expect(markup).toContain("data-footnotes");
    expect(markup).toContain('id="user-content-fn-1"');
    expect(markup).toContain('id="user-content-fnref-1"');
  });
});
