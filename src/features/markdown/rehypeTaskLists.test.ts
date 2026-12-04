import type { Element } from "hast";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import { describe, expect, test } from "vitest";
import rehypeTaskLists from "./rehypeTaskLists";

function getCheckboxes(source: string, renderHtml: boolean): Element[] {
  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkRehype, { allowDangerousHtml: renderHtml });
  if (renderHtml) processor.use(rehypeRaw).use(rehypeSanitize);
  processor.use(rehypeTaskLists);
  const checkboxes: Element[] = [];
  visit(processor.runSync(processor.parse(source), source), "element", (node) => {
    if (node.tagName === "input" && node.properties.type === "checkbox") checkboxes.push(node);
  });
  return checkboxes;
}

describe("rehypeTaskLists", () => {
  test.each([false, true])("finds exact source offsets with renderHtml = %s", (renderHtml) => {
    const source = [
      "\uFEFF😀 preceding text and a literal [x]",
      "",
      "> 1. [X] Parent *task*",
      ">    - [ ] Nested task",
      "",
      "- [x] Loose task",
      "",
      "  A second paragraph",
      "",
      "-",
      "  [ ] Task on the next line",
    ].join("\r\n");

    expect(getCheckboxes(source, renderHtml).map((checkbox) => checkbox.properties)).toEqual([
      expect.objectContaining({
        dataTaskOffset: source.indexOf("[X] Parent") + 1,
        dataTaskLabel: "Parent task",
      }),
      expect.objectContaining({
        dataTaskOffset: source.indexOf("[ ] Nested") + 1,
        dataTaskLabel: "Nested task",
      }),
      expect.objectContaining({
        dataTaskOffset: source.indexOf("[x] Loose") + 1,
        dataTaskLabel: "Loose task",
      }),
      expect.objectContaining({
        dataTaskOffset: source.indexOf("[ ] Task") + 1,
        dataTaskLabel: "Task on the next line",
      }),
    ]);
  });

  test("does not annotate a raw HTML checkbox", () => {
    const source = '- <input type="checkbox" data-task-offset="3"> [ ] Literal task';
    const [checkbox] = getCheckboxes(source, true);

    expect(checkbox.properties).not.toHaveProperty("dataTaskOffset");
    expect(checkbox.properties).not.toHaveProperty("dataTaskLabel");
  });
});
