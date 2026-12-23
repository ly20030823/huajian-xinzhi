import {
  addMdastExtension$,
  addToMarkdownExtension$,
  syntaxExtensions$,
  type MdastExtensions,
} from "@mdxeditor/editor";
import { Realm } from "@mdxeditor/gurx";
import { fromMarkdown } from "mdast-util-from-markdown";
import {
  gfmStrikethroughFromMarkdown,
  gfmStrikethroughToMarkdown,
} from "mdast-util-gfm-strikethrough";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { highlightMarkFromMarkdown, highlightMarkToMarkdown } from "mdast-util-highlight-mark";
import { mdxJsxFromMarkdown, mdxJsxToMarkdown } from "mdast-util-mdx-jsx";
import { toMarkdown, type Options } from "mdast-util-to-markdown";
import { toString } from "mdast-util-to-string";
import { gfmStrikethrough } from "micromark-extension-gfm-strikethrough";
import { gfmTable } from "micromark-extension-gfm-table";
import { highlightMark } from "micromark-extension-highlight-mark";
import { mdxJsx } from "micromark-extension-mdx-jsx";
import { mdxMd } from "micromark-extension-mdx-md";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkStringify from "remark-stringify";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import { describe, expect, test } from "vitest";
import {
  cjkFriendlyMarkdownPlugin,
  cjkFriendlySyntax,
  remarkCjkFriendly,
} from "./cjkFriendlyMarkdown";

// Register the actual realm plugin after MDXEditor's built-in extensions.
function editorPipeline() {
  const realm = new Realm();
  const mdastExtensions: MdastExtensions = [
    gfmStrikethroughFromMarkdown(),
    highlightMarkFromMarkdown,
    mdxJsxFromMarkdown(),
    gfmTableFromMarkdown(),
  ];
  const writers: Options[] = [
    mdxJsxToMarkdown(),
    gfmStrikethroughToMarkdown(),
    highlightMarkToMarkdown,
  ];
  realm.sub(addMdastExtension$, (extension) => mdastExtensions.push(...[extension].flat()));
  realm.sub(addToMarkdownExtension$, (extension) => writers.push(...[extension].flat()));
  cjkFriendlyMarkdownPlugin().init!(realm);
  const extensions = [
    gfmStrikethrough(),
    highlightMark(),
    mdxJsx(),
    mdxMd(),
    gfmTable(),
    ...realm.getValue(syntaxExtensions$),
  ];
  return {
    parse: (source: string) => fromMarkdown(source, { extensions, mdastExtensions }),
    stringify: (tree: ReturnType<typeof fromMarkdown>) => toMarkdown(tree, { extensions: writers }),
  };
}

const editor = editorPipeline();
const preview = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkCjkFriendly)
  .use(remarkStringify);

for (const [name, pipeline] of [
  ["editor", editor],
  ["preview", preview],
] as const) {
  describe(name, () => {
    test("separates adjoining CJK bold phrases without moving source offsets", () => {
      const source =
        "从**宽带射频解调底座（`80mparse`）**到**因果跨层异常检测模型（`ble_seq_detect` v5.4）**的全链路";
      const tree = pipeline.parse(source);
      const paragraph = tree.children[0];
      if (paragraph.type !== "paragraph") throw new Error("Expected paragraph");
      expect(paragraph.children.map((node) => [node.type, toString(node)])).toEqual([
        ["text", "从"],
        ["strong", "宽带射频解调底座（80mparse）"],
        ["text", "到"],
        ["strong", "因果跨层异常检测模型（ble_seq_detect v5.4）"],
        ["text", "的全链路"],
      ]);
      expect(paragraph.children[2].position?.start.offset).toBe(source.indexOf("到"));
      expect(pipeline.stringify(tree)).toBe(source + "\n");
    });

    test.each([
      ["（说明）**重点**", "strong", "重点"],
      [
        "在**协议相对节拍条件时间头（`protocol_relative`）**中",
        "strong",
        "协议相对节拍条件时间头（protocol_relative）",
      ],
      ["遵循**“单一模型”**原则", "strong", "“单一模型”"],
      ["准确率达到**99.5%**以上", "strong", "99.5%"],
      ["至 `V5.3` 的 **0.78%（连接 0/10）**与 `V5.4`", "strong", "0.78%（连接 0/10）"],
      ["原方案~~旧版（v1）~~已废弃", "delete", "旧版（v1）"],
      ["标记==重点（必看）==内容", "highlight", "重点（必看）"],
      ["文*《说明》*字", "emphasis", "《说明》"],
      ["a**「語」**b", "strong", "「語」"],
      ["あ**(かな)**カ", "strong", "(かな)"],
      ["ᄀ**(한글)**한", "strong", "(한글)"],
      ["ㄅ**(注音)**ㄆ", "strong", "(注音)"],
      ["𠀀**(扩展)**𠀁", "strong", "(扩展)"],
    ])("parses and writes %s exactly", (source, kind, contents) => {
      const tree = pipeline.parse(source);
      const matches: string[] = [];
      visit(tree, (node) => {
        if (node.type === kind) matches.push(toString(node));
      });
      expect(matches).toEqual([contents]);
      expect(pipeline.stringify(tree)).toBe(source + "\n");
    });

    test("keeps nested formatting inside links and table markers inside their cells", () => {
      const tree = pipeline.parse(
        [
          "[在**模型（==重点（新）==）**中](https://example.org)",
          "",
          "| A | B |",
          "| - | - |",
          "| InjectaBLE `trial1`* | *含前置明文混杂；剥离背景后 **`same_event_ack`** |",
        ].join("\n"),
      );
      const formats: string[] = [];
      visit(tree, ["strong", "highlight", "emphasis"], (node) => {
        formats.push(node.type + ":" + toString(node));
      });
      expect(formats).toEqual([
        "strong:模型（重点（新））",
        "highlight:重点（新）",
        "strong:same_event_ack",
      ]);
      expect(toString(tree)).toContain("trial1**含前置明文混杂");
    });

    test("recognizes GFM literals without nesting links or touching code", () => {
      const tree = pipeline.parse(
        "https://example.org/a, www.example.com user@example.com [site](https://example.net) `https://code.test`",
      );
      const urls: string[] = [];
      visit(tree, "link", (node) => {
        urls.push(node.url);
      });
      expect(urls).toEqual([
        "https://example.org/a",
        "http://www.example.com",
        "mailto:user@example.com",
        "https://example.net",
      ]);
    });
  });
}

test.each([
  "foo*bar*baz",
  "a * b * c",
  "2*3*4",
  "a**b**c",
  "a**(b)**c",
  "***nested***",
  "ble_seq_detect same_event_ack v5_4_final 中_文_字 _italic_",
  "字** foo**字 字**foo **字 **　全角空格**",
  "a~~(b)~~c ~one~ ~~~no~~~",
  "a==!b!==c ===no===",
  "文\\*\\*文字（例）\\*\\*后 `文**(例)**后`",
])("preserves existing delimiter behavior for %s", (source) => {
  const extensions = [gfmStrikethrough(), highlightMark()];
  const mdastExtensions = [gfmStrikethroughFromMarkdown(), highlightMarkFromMarkdown];
  expect(
    fromMarkdown(source, { extensions: [...extensions, cjkFriendlySyntax()], mdastExtensions }),
  ).toEqual(fromMarkdown(source, { extensions, mdastExtensions }));
});
