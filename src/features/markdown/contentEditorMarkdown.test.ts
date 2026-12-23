import { isMdastHTMLNode } from "@mdxeditor/editor";
import { fromMarkdown } from "mdast-util-from-markdown";
import { frontmatterFromMarkdown } from "mdast-util-frontmatter";
import { gfmAutolinkLiteralFromMarkdown } from "mdast-util-gfm-autolink-literal";
import { gfmStrikethroughFromMarkdown } from "mdast-util-gfm-strikethrough";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTaskListItemFromMarkdown } from "mdast-util-gfm-task-list-item";
import { highlightMarkFromMarkdown } from "mdast-util-highlight-mark";
import { mathFromMarkdown } from "mdast-util-math";
import { mdxJsxFromMarkdown, mdxJsxToMarkdown } from "mdast-util-mdx-jsx";
import { toMarkdown } from "mdast-util-to-markdown";
import { toString } from "mdast-util-to-string";
import { frontmatter } from "micromark-extension-frontmatter";
import { gfmAutolinkLiteral } from "micromark-extension-gfm-autolink-literal";
import { gfmStrikethrough } from "micromark-extension-gfm-strikethrough";
import { gfmTable } from "micromark-extension-gfm-table";
import { gfmTaskListItem } from "micromark-extension-gfm-task-list-item";
import { highlightMark } from "micromark-extension-highlight-mark";
import { math } from "micromark-extension-math";
import { mdxJsx } from "micromark-extension-mdx-jsx";
import { mdxMd } from "micromark-extension-mdx-md";
import { visit } from "unist-util-visit";
import { describe, expect, test } from "vitest";
import { cjkFriendlySyntax } from "./cjkFriendlyMarkdown";
import {
  formatContentEditorErrorDetail,
  hasMarkdownDefinitions,
  prepareMarkdownForContentEditor,
  restoreMarkdownFromContentEditor,
} from "./contentEditorMarkdown";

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
      cjkFriendlySyntax(),
      gfmAutolinkLiteral(),
    ],
    mdastExtensions: [
      gfmStrikethroughFromMarkdown(),
      highlightMarkFromMarkdown,
      frontmatterFromMarkdown("yaml"),
      gfmTableFromMarkdown(),
      mathFromMarkdown(),
      gfmTaskListItemFromMarkdown(),
      mdxJsxFromMarkdown(),
      gfmAutolinkLiteralFromMarkdown(),
    ],
  });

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

describe("prose and links in the MDX parser", () => {
  test.each([
    ["<https://example.com/path>", "https://example.com/path", "https://example.com/path"],
    ["<http://example.org>", "http://example.org", "http://example.org"],
    ["<mailto:user@example.org>", "user@example.org", "mailto:user@example.org"],
    ["<user+tag@example.org>", "user+tag@example.org", "mailto:user+tag@example.org"],
    ["[label](https://example.org)", "label", "https://example.org"],
    ["[label](<https://example.org>)", "label", "https://example.org"],
  ])("imports %s as a single link", (source, label, url) => {
    const prepared = prepareMarkdownForContentEditor(source);
    expect(prepared).toBe(source.startsWith("<") ? `[${label}](${url})` : source);
    const tree = parse(prepared);
    expect(tree.children).toMatchObject([
      {
        type: "paragraph",
        children: [{ type: "link", url, children: [{ type: "text", value: label }] }],
      },
    ]);
  });

  test("protects Markdown delimiters inside angle links", () => {
    const url = "https://example.org/a_(b)?q=[1]&v=2";
    const tree = parse(prepareMarkdownForContentEditor(`<${url}>`));
    expect(tree.children).toMatchObject([{ children: [{ type: "link", url }] }]);
    expect(toString(tree)).toBe(url);
  });

  test.each([
    "<10ms",
    "<0.05",
    "p<0.05",
    "<5%",
    "x<y",
    "a<b",
    "x<y and z>0",
    "x<y<z",
    "O_{<t} and p<0.05",
  ])("escapes and restores %s through the editor writer", (source) => {
    const prepared = prepareMarkdownForContentEditor(source);
    expect(prepared).toContain("\\<");
    expect(restoreMarkdownFromContentEditor(prepared)).toBe(source);
    const tree = parse(prepared);
    expect(toString(tree)).toBe(source);
    const saved = toMarkdown(tree, { extensions: [mdxJsxToMarkdown()] });
    expect(restoreMarkdownFromContentEditor(saved)).toBe(source + "\n");
  });

  test("keeps paired backslashes and deliberately escaped markup", () => {
    const source = String.raw`\\<10 and literal \<tag and x < y and \<U>`;
    expect(restoreMarkdownFromContentEditor(source)).toBe(source);
    expect(restoreMarkdownFromContentEditor(prepareMarkdownForContentEditor(source))).toBe(source);
  });

  test("protects links, comparisons, tags and literal escapes in code, comments and math", () => {
    const example = String.raw`<U>p<0.05</U> x<y <user@example.org> <https://example.org> \<10`;
    const source = [
      "`" + example + "`",
      "<!-- " + example + " -->",
      "$" + example + "$",
      "$$\n" + example + "\n$$",
      "~~~\n" + example + "\n~~~",
      "```md\n" + example + "\n```",
    ].join("\n\n");
    expect(prepareMarkdownForContentEditor(source)).toBe(source);
    expect(restoreMarkdownFromContentEditor(source)).toBe(source);
  });
});

describe("paired HTML and reference definitions", () => {
  test.each(
    "u sub sup mark kbd small ins del span div abbr cite q s b i em strong details summary".split(
      " ",
    ),
  )("normalizes both ends of %s for MDXEditor", (tag) => {
    const upper = tag.toUpperCase();
    const source = `文<${upper} title='a > b' lang=en>text</${upper}>字`;
    const prepared = prepareMarkdownForContentEditor(source);
    expect(prepared).toBe(`文<${tag} title='a > b' lang="en">text</${tag}>字`);
    const names: string[] = [];
    visit(parse(prepared), "mdxJsxTextElement", (node) => {
      if (isMdastHTMLNode(node)) names.push(node.name);
    });
    expect(names).toEqual([tag]);
  });

  test("separates block details from the summary, leaving inline pairs intact", () => {
    const source = "<DETAILS open><SUMMARY>Read</SUMMARY>\r\n\r\n**Body**\r\n\r\n</DETAILS>";
    const prepared = prepareMarkdownForContentEditor(source);
    expect(prepared).toBe(
      "<details open>\r\n<summary>Read</summary>\r\n\r\n**Body**\r\n\r\n</details>",
    );
    expect(parse(prepared).children).toMatchObject([
      { type: "mdxJsxFlowElement", name: "details" },
    ]);
    const inline = "<details><summary>Read</summary>Body</details>";
    expect(prepareMarkdownForContentEditor(inline)).toBe(inline);
  });

  test.each([
    "[label][id]\n\n[id]: https://example.com",
    "![image][id]\n\n[id]: image.png",
    "[^1]\n\n[^1]: note",
    "[^long]\n\n[^long]: a longer note",
    "> [ref]: https://example.org",
  ])("uses a lossless preview fallback for %s", (source) => {
    expect(hasMarkdownDefinitions(source)).toBe(true);
  });

  test.each([
    "[label](https://example.org)",
    "[^1] with no definition",
    "`[x]: /url`",
    "```md\n[id]: /url\n```",
    "<!--\n[id]: /url\n-->",
    "$$\n[id]: /url\n$$",
    "---\n[id]: /url\n---\n\nDocument",
  ])("keeps ordinary Markdown editable for %s", (source) => {
    expect(hasMarkdownDefinitions(source)).toBe(false);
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
