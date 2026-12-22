import { fromMarkdown } from "mdast-util-from-markdown";
import { frontmatterFromMarkdown } from "mdast-util-frontmatter";
import { gfmStrikethroughFromMarkdown } from "mdast-util-gfm-strikethrough";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTaskListItemFromMarkdown } from "mdast-util-gfm-task-list-item";
import { highlightMarkFromMarkdown } from "mdast-util-highlight-mark";
import { mathFromMarkdown } from "mdast-util-math";
import { mdxJsxFromMarkdown } from "mdast-util-mdx-jsx";
import { frontmatter } from "micromark-extension-frontmatter";
import { gfmStrikethrough } from "micromark-extension-gfm-strikethrough";
import { gfmTable } from "micromark-extension-gfm-table";
import { gfmTaskListItem } from "micromark-extension-gfm-task-list-item";
import { highlightMark } from "micromark-extension-highlight-mark";
import { math } from "micromark-extension-math";
import { mdxJsx } from "micromark-extension-mdx-jsx";
import { mdxMd } from "micromark-extension-mdx-md";
import { visit } from "unist-util-visit";
import { describe, expect, test } from "vitest";
import {
  formatContentEditorErrorDetail,
  prepareMarkdownForContentEditor,
  restoreMarkdownFromContentEditor,
} from "./contentEditorMarkdown";

describe("content editor Markdown compatibility", () => {
  test("protects a LaTeX subscript from MDX tag parsing and restores it on save", () => {
    const source = String.raw`S=\beta[-\log P(O_t\mid O_{<t})]`;
    const prepared = prepareMarkdownForContentEditor(source);

    expect(prepared).toBe(String.raw`S=\beta[-\log P(O_t\mid O\_{\<t})]`);
    expect(restoreMarkdownFromContentEditor(prepared)).toBe(source);
  });

  test("does not rewrite examples inside fenced code blocks", () => {
    const source = ["```text", "O_{<t}", "```", "outside O_{<t}"].join("\n");
    const prepared = prepareMarkdownForContentEditor(source);

    expect(prepared).toBe(["```text", "O_{<t}", "```", String.raw`outside O\_{\<t}`].join("\n"));
    expect(restoreMarkdownFromContentEditor(prepared)).toBe(source);
  });

  test("leaves intentional escaped comparison characters unchanged", () => {
    const source = String.raw`literal \<tag and x < y`;
    expect(restoreMarkdownFromContentEditor(prepareMarkdownForContentEditor(source))).toBe(source);
  });

  test.each([
    "$S=\\beta[-\\log P(O_t\\mid O_{<t})]$",
    "$a < b <br> O\\_{\\<t}$",
    "$a\\$ <img src=x> O_{<t}$",
    "$a\nO_{<t}<br>$",
    "$$O_{<t} <hr>$$",
    "$$\r\nO_{<t}\r\n\r\n<br> O\\_{\\<t}\r\n$$",
  ])("leaves math untouched in both directions (%s)", (formula) => {
    const source = formula + " <br> O_{<t}";
    const prepared = prepareMarkdownForContentEditor(source);
    expect(prepared).toBe(formula + " <br /> O\\_{\\<t}");
    expect(restoreMarkdownFromContentEditor(prepared)).toBe(formula + " <br /> O_{<t}");
  });

  test.each(["\\$x <br> \\$y", "$x\n \n<br>$", "$x <br>", "$$x <br>"])(
    "does not protect unmatched or escaped delimiters (%s)",
    (source) => {
      expect(prepareMarkdownForContentEditor(source)).toBe(source.replace("<br>", "<br />"));
    },
  );
});

describe("HTML void elements", () => {
  test.each(["<br>", "<BR>", "<br >", "<br/>", "<br />"])(
    "normalizes %s in tables and paragraphs",
    (tag) => {
      const document = (br: string) => `| Cell |\n| --- |\n| one${br}two |\n\nthree${br}four`;
      const prepared = prepareMarkdownForContentEditor(document(tag));
      expect(prepared).toBe(document("<br />"));
      expect(restoreMarkdownFromContentEditor(prepared)).toBe(prepared);
    },
  );

  test("normalizes only exact void names", () => {
    const names = "area base br col embed hr img input link meta param source track wbr".split(" ");
    const others = "<colgroup> <image> <bravo> <input-group> <br:custom>";
    const source = names.map((name) => `<${name.toUpperCase()}>`).join("") + others;
    expect(prepareMarkdownForContentEditor(source)).toBe(
      names.map((name) => `<${name} />`).join("") + others,
    );
  });

  test("quotes bare values without changing quoted attributes", () => {
    const source = `<IMG src="a/b.png" alt="x > y" width=120> <img src=a/b.png title='a=/ >' height=50 />`;
    const expected = `<img src="a/b.png" alt="x > y" width="120" /> <img src="a/b.png" title='a=/ >' height="50" />`;
    expect(prepareMarkdownForContentEditor(source)).toBe(expected);
    expect(prepareMarkdownForContentEditor(expected)).toBe(expected);
  });

  const literal = String.raw`<br> O_{<t} O\_{\<t}`;
  test.each([
    "`" + literal + "`",
    "`` ` " + literal + " ``",
    "text ```a\n" + literal + "```",
    "<!--\n" + literal + "\n-->",
    "````md\n```\n" + literal + "\n````",
    "~~~html\r\n~~~more\r\n" + literal + "\r\n~~~~",
  ])("protects code and comments in both directions (%s)", (example) => {
    const source = example + "\n<br> O_{<t}";
    const prepared = prepareMarkdownForContentEditor(source);
    expect(prepared).toBe(example + "\n<br /> O\\_{\\<t}");
    expect(restoreMarkdownFromContentEditor(prepared)).toBe(example + "\n<br /> O_{<t}");
  });

  test("unmatched delimiters and escaped tags remain literal", () => {
    expect(prepareMarkdownForContentEditor("`a <br> ``b \\<BR>")).toBe("`a <br /> ``b \\<BR>");
  });

  test("opens a GFM document with the editor's MDX syntax and lowercase JSX names", () => {
    const parse = (markdown: string) =>
      fromMarkdown(markdown, {
        extensions: [
          gfmStrikethrough(),
          highlightMark(),
          frontmatter(),
          gfmTable(),
          math(),
          gfmTaskListItem(),
          mdxJsx(),
          mdxMd(),
        ],
        mdastExtensions: [
          gfmStrikethroughFromMarkdown(),
          highlightMarkFromMarkdown,
          frontmatterFromMarkdown("yaml"),
          gfmTableFromMarkdown(),
          mathFromMarkdown(),
          gfmTaskListItemFromMarkdown(),
          mdxJsxFromMarkdown(),
        ],
      });
    const source = String.raw`---
title: Observations
---

| Step | Output |
| --- | --- |
| 1 | first<br>second |

Prediction<BR> $S=\beta[-\log P(O_t\mid O_{<t})]$

<hr>

<img src="a/b.png" alt="x > y" width=120>`;
    expect(() => parse("| Cell |\n| --- |\n| one<br>two |")).toThrow(/closing tag.*br/i);
    const tree = parse(prepareMarkdownForContentEditor(source));
    expect(tree.children.some((node) => node.type === "table")).toBe(true);
    const names: string[] = [];
    visit(tree, (node) => {
      if (node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement") {
        if (node.name) names.push(node.name);
      }
    });
    expect(names).toEqual(["br", "br", "hr", "img"]);
  });
});

describe("formatContentEditorErrorDetail", () => {
  test("removes the editor prefix and collapses whitespace", () => {
    expect(
      formatContentEditorErrorDetail(" Error parsing markdown:  Expected\n a closing\t tag  "),
    ).toBe("Expected a closing tag");
    expect(formatContentEditorErrorDetail("Error parsing markdown:  ")).toBe("");
    expect(formatContentEditorErrorDetail("  Unknown error ")).toBe("Unknown error");
  });

  test("limits toast length without splitting Unicode characters", () => {
    const detail = "a".repeat(138) + "🍀!";
    expect(formatContentEditorErrorDetail(detail)).toBe(detail);
    expect(formatContentEditorErrorDetail(detail + "more")).toBe(detail.slice(0, -1) + "…");
  });
});
