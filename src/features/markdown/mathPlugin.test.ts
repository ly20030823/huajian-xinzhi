import { describe, expect, test } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { fromMarkdown } from "mdast-util-from-markdown";
import { toMarkdown } from "mdast-util-to-markdown";
import { gfmTableFromMarkdown, gfmTableToMarkdown } from "mdast-util-gfm-table";
import { mdxJsxFromMarkdown, mdxJsxToMarkdown } from "mdast-util-mdx-jsx";
import { mathToMarkdown } from "mdast-util-math";
import { gfmTable } from "micromark-extension-gfm-table";
import { mdxJsx } from "micromark-extension-mdx-jsx";
import { math } from "micromark-extension-math";
import { visit } from "unist-util-visit";
import { Realm } from "@mdxeditor/gurx";
import {
  exportLexicalTreeToMdast,
  exportVisitors$,
  importMdastTreeToLexical,
  importVisitors$,
  usedLexicalNodes$,
} from "@mdxeditor/editor";
import {
  $createParagraphNode,
  $getRoot,
  $isParagraphNode,
  $isRootNode,
  $nodesOfType,
  createEditor,
} from "lexical";
import { prepareMarkdownForContentEditor } from "./contentEditorMarkdown";
import {
  BlockMathNode,
  InlineMathNode,
  editorMathFromMarkdown,
  mathPlugin,
  renderMath,
} from "./mathPlugin";

const formulas = [
  String.raw`C_t \in \{0, 1\}`,
  String.raw`\mathbb{I}[\text{NESN}_t \neq \text{SN}_{t-1}]`,
  String.raw`S=\beta[-\log P(O_t\mid O_{<t})]`,
  String.raw`\int_0^1 f(x)\,dx`,
];

function parse(source: string) {
  return fromMarkdown(prepareMarkdownForContentEditor(source), {
    extensions: [mdxJsx(), gfmTable(), math()],
    mdastExtensions: [mdxJsxFromMarkdown(), gfmTableFromMarkdown(), editorMathFromMarkdown()],
  });
}

function serialize(tree: ReturnType<typeof parse>) {
  return toMarkdown(tree, {
    extensions: [mdxJsxToMarkdown(), gfmTableToMarkdown(), mathToMarkdown()],
  }).trimEnd();
}

describe("Markdown math", () => {
  test.each(formulas)("round-trips inline LaTeX without escaping %s", (formula) => {
    const markdown = "$" + formula + "$";
    const tree = parse(markdown);
    expect(tree.children).toMatchObject([
      { type: "paragraph", children: [{ type: "inlineMath", value: formula }] },
    ]);
    expect(serialize(tree)).toBe(markdown);
    const html = renderMath(formula, false);
    expect(html).toContain('class="katex"');
    expect(html).not.toMatch(/katex-error|katex-display|#cc0000/);
  });

  test("preserves multiline display math and surrounding paragraphs", () => {
    const value = formulas.slice(0, 2).join("\n");
    const source = "before\n\n$$\n" + value + "\n$$\n\nafter";
    const tree = parse(source);
    expect(tree.children[1]).toMatchObject({ type: "math", value });
    expect(serialize(tree)).toBe(source);
    expect(renderMath(value, true)).toContain('class="katex-display"');
  });

  test("treats a standalone double-dollar formula as display math", () => {
    const source = "$$" + formulas[2] + "$$";
    expect(serialize(parse(source))).toBe("$$\n" + formulas[2] + "\n$$");
    expect(parse("see " + source).children[0].type).toBe("paragraph");
    expect(parse("$ x $").children[0].type).toBe("paragraph");
    expect(serialize(parse("> $$x$$"))).toBe("> $$\n> x\n> $$");
  });

  test("preserves formulas on both sides of a table cell break", () => {
    const tree = parse("| result |\n| --- |\n| $" + formulas[1] + "$<br>$" + formulas[2] + "$ |");
    for (const document of [tree, parse(serialize(tree))]) {
      const cells: string[] = [];
      visit(document, (node) => {
        if (node.type === "inlineMath") cells.push(node.value);
        if (node.type === "mdxJsxTextElement" && node.name === "br") cells.push("br");
      });
      expect(document.children[0].type).toBe("table");
      expect(cells).toEqual([formulas[1], "br", formulas[2]]);
    }
  });

  test("invalid LaTeX renders an escaped error without throwing", () => {
    const html = renderMath("\\frac{<img>", false);
    expect(html).toContain("katex-error");
    expect(html).not.toContain("<img>");
  });
});

test.each([true, false])(
  "renders the decorator in its editor context (editable=%s)",
  (editable) => {
    const editor = createEditor({ nodes: [InlineMathNode, BlockMathNode], editable });
    editor.update(
      () => {
        $getRoot().append(
          $createParagraphNode().append(new InlineMathNode(formulas[0])),
          new BlockMathNode(formulas[1]),
        );
      },
      { discrete: true },
    );
    editor.getEditorState().read(() => {
      const markup = renderToStaticMarkup(
        createElement(
          LexicalComposerContext.Provider,
          {
            value: [editor, { getTheme: () => null }],
          },
          $nodesOfType(InlineMathNode)[0].decorate(),
          $nodesOfType(BlockMathNode)[0].decorate(),
        ),
      );
      expect(markup.match(/class="katex"/g)).toHaveLength(2);
      expect(markup.match(/class="katex-display"/g)).toHaveLength(1);
      expect(markup.includes("<button")).toBe(editable);
      expect(markup.includes("title=")).toBe(editable);
    });
  },
);

test("registered visitors preserve editable math through Lexical JSON and Markdown", () => {
  const realm = new Realm();
  mathPlugin().init?.(realm);
  const editor = createEditor({
    nodes: realm.getValue(usedLexicalNodes$),
    onError: (error) => {
      throw error;
    },
  });
  const source = "$" + formulas[0] + "$\n\n$$\n" + formulas[1] + "\n$$";
  editor.update(
    () => {
      importMdastTreeToLexical({
        root: $getRoot(),
        mdastRoot: parse(source),
        jsxComponentDescriptors: [],
        directiveDescriptors: [],
        codeBlockEditorDescriptors: [],
        visitors: [
          {
            testNode: "root",
            visitNode({ actions, mdastNode, lexicalParent }) {
              if ("children" in mdastNode) actions.visitChildren(mdastNode, lexicalParent);
            },
          },
          {
            testNode: "paragraph",
            visitNode({ actions }) {
              actions.addAndStepInto($createParagraphNode());
            },
          },
          ...realm.getValue(importVisitors$),
        ],
      });
    },
    { discrete: true },
  );

  const json = editor.getEditorState().toJSON();
  editor.setEditorState(editor.parseEditorState(json));
  editor.getEditorState().read(() => {
    const [inline] = $nodesOfType(InlineMathNode);
    const [block] = $nodesOfType(BlockMathNode);
    expect(inline.isInline()).toBe(true);
    expect(block.isInline()).toBe(false);
    expect(inline.getTextContent()).toBe(formulas[0]);
    expect(block.getLatex()).toBe(formulas[1]);
    const tree = exportLexicalTreeToMdast({
      root: $getRoot(),
      jsxComponentDescriptors: [],
      jsxIsAvailable: false,
      visitors: [
        {
          testLexicalNode: $isRootNode,
          visitLexicalNode: ({ actions }) => actions.addAndStepInto("root"),
        },
        {
          testLexicalNode: $isParagraphNode,
          visitLexicalNode: ({ actions }) => actions.addAndStepInto("paragraph"),
        },
        ...realm.getValue(exportVisitors$),
      ],
    });
    expect(serialize(tree)).toBe(source);
  });
  editor.update(
    () => {
      $nodesOfType(InlineMathNode)[0].setLatex(formulas[2]);
      $nodesOfType(BlockMathNode)[0].remove();
    },
    { discrete: true },
  );
  editor.getEditorState().read(() => {
    expect($nodesOfType(InlineMathNode)[0].getLatex()).toBe(formulas[2]);
    expect($nodesOfType(BlockMathNode)).toHaveLength(0);
  });
});
