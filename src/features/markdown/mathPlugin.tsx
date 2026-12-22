import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { useLexicalEditable } from "@lexical/react/useLexicalEditable";
import {
  $getNodeByKey,
  DecoratorNode,
  SKIP_DOM_SELECTION_TAG,
  type NodeKey,
  type SerializedLexicalNode,
} from "lexical";
import {
  NESTED_EDITOR_UPDATED_COMMAND,
  addExportVisitor$,
  addImportVisitor$,
  addLexicalNode$,
  addMdastExtension$,
  addSyntaxExtension$,
  addToMarkdownExtension$,
  realmPlugin,
  type LexicalExportVisitor,
  type MdastImportVisitor,
} from "@mdxeditor/editor";
import { math } from "micromark-extension-math";
import { mathFromMarkdown, mathToMarkdown, type InlineMath, type Math } from "mdast-util-math";
import type { Paragraph } from "mdast";
import { visit } from "unist-util-visit";
import katex from "katex";
import "katex/dist/katex.min.css";

export function renderMath(latex: string, displayMode: boolean): string {
  return katex.renderToString(latex, { displayMode, throwOnError: false, strict: false });
}

// Micromark treats $$x$$ on one line as inline math. Promote it only when
// it occupies a paragraph by itself, leaving inline runs and table cells alone.
export function editorMathFromMarkdown(): ReturnType<typeof mathFromMarkdown> {
  const extension = mathFromMarkdown();
  const displayParagraphs = new WeakSet<Paragraph>();
  return {
    ...extension,
    enter: {
      ...extension.enter,
      mathText(token) {
        const parent = this.stack[this.stack.length - 1];
        if (parent.type === "paragraph" && this.sliceSerialize(token).startsWith("$$")) {
          displayParagraphs.add(parent);
        }
        extension.enter!.mathText.call(this, token);
      },
    },
    transforms: [
      (tree) => {
        visit(tree, "paragraph", (paragraph, index, parent) => {
          if (!parent || index === undefined || !displayParagraphs.has(paragraph)) return;
          const [formula] = paragraph.children;
          if (paragraph.children.length === 1 && formula.type === "inlineMath") {
            parent.children[index] = {
              type: "math",
              value: formula.value,
              position: paragraph.position,
            };
          }
        });
      },
    ],
  };
}

interface MathNodeViewProps {
  nodeKey: NodeKey;
  latex: string;
  displayMode: boolean;
}

function MathNodeView({ nodeKey, latex, displayMode }: MathNodeViewProps) {
  const [editor] = useLexicalComposerContext();
  const editable = useLexicalEditable();
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  const preview = displayMode ? (draft ?? latex) : latex;
  const html = useMemo(() => renderMath(preview, displayMode), [preview, displayMode]);
  const label = t(displayMode ? "main.editor.editBlockMath" : "main.editor.editInlineMath");

  function commit(value: string) {
    setDraft(null);
    if (!editor.isEditable() || value === latex) return;
    editor.update(
      () => {
        const node = $getNodeByKey(nodeKey);
        if (!(node instanceof MathNode)) return;
        if (value.trim()) node.setLatex(value);
        else node.remove();
      },
      { discrete: true, tag: SKIP_DOM_SELECTION_TAG },
    );
    // Table cells export their committed editor state to the parent on this command.
    editor.dispatchCommand(NESTED_EDITOR_UPDATED_COMMAND, undefined);
  }

  if (draft !== null && editable) {
    const inputProps = {
      autoFocus: true,
      spellCheck: false,
      "aria-label": label,
      "data-editor-dialog": true,
      className: "mdx-math-input",
      value: draft,
      onClick: (event: React.MouseEvent) => event.stopPropagation(),
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        setDraft(event.currentTarget.value),
      onBlur: (event: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        commit(event.currentTarget.value),
      onKeyDown: (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          setDraft(null);
        } else if (event.key === "Enter" && (!displayMode || event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          commit(event.currentTarget.value);
        }
      },
    };
    if (!displayMode) return <input {...inputProps} size={Math.max(8, draft.length + 2)} />;
    return (
      <div className="mdx-math-edit">
        <textarea {...inputProps} rows={Math.min(10, Math.max(3, draft.split("\n").length))} />
        <div dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    );
  }

  if (!editable) return <span dangerouslySetInnerHTML={{ __html: html }} />;
  return (
    <button
      type="button"
      className="mdx-math-render"
      title={label}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.stopPropagation();
        setDraft(latex);
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

type SerializedMathNode = SerializedLexicalNode & { latex: string };

abstract class MathNode extends DecoratorNode<React.JSX.Element> {
  __latex: string;

  constructor(latex = "", key?: NodeKey) {
    super(key);
    this.__latex = latex;
  }

  exportJSON(): SerializedMathNode {
    return { ...super.exportJSON(), latex: this.getLatex() };
  }

  createDOM() {
    const element = document.createElement(this.isInline() ? "span" : "div");
    element.className = this.isInline() ? "mdx-math-inline" : "mdx-math-block";
    return element;
  }

  updateDOM() {
    return false;
  }

  isKeyboardSelectable() {
    return true;
  }

  getTextContent() {
    return this.getLatex();
  }

  getLatex() {
    return this.getLatest().__latex;
  }

  setLatex(latex: string) {
    this.getWritable().__latex = latex;
  }

  decorate() {
    return (
      <MathNodeView
        nodeKey={this.getKey()}
        latex={this.getLatex()}
        displayMode={!this.isInline()}
      />
    );
  }
}

export class InlineMathNode extends MathNode {
  static getType() {
    return "inlineMath";
  }

  static clone(node: InlineMathNode) {
    return new InlineMathNode(node.__latex, node.__key);
  }

  static importJSON(node: SerializedMathNode) {
    return new InlineMathNode(node.latex);
  }

  isInline() {
    return true;
  }
}

export class BlockMathNode extends MathNode {
  static getType() {
    return "math";
  }

  static clone(node: BlockMathNode) {
    return new BlockMathNode(node.__latex, node.__key);
  }

  static importJSON(node: SerializedMathNode) {
    return new BlockMathNode(node.latex);
  }

  isInline() {
    return false;
  }
}

const MdastInlineMathVisitor: MdastImportVisitor<InlineMath> = {
  testNode: "inlineMath",
  visitNode({ mdastNode, actions }) {
    actions.addAndStepInto(new InlineMathNode(mdastNode.value));
  },
};

const MdastBlockMathVisitor: MdastImportVisitor<Math> = {
  testNode: "math",
  visitNode({ mdastNode, actions }) {
    actions.addAndStepInto(new BlockMathNode(mdastNode.value));
  },
};

const LexicalInlineMathVisitor: LexicalExportVisitor<InlineMathNode, InlineMath> = {
  testLexicalNode: (node) => node instanceof InlineMathNode,
  visitLexicalNode({ lexicalNode, actions }) {
    actions.addAndStepInto("inlineMath", { value: lexicalNode.getLatex() }, false);
  },
};

const LexicalBlockMathVisitor: LexicalExportVisitor<BlockMathNode, Math> = {
  testLexicalNode: (node) => node instanceof BlockMathNode,
  visitLexicalNode({ lexicalNode, actions }) {
    actions.addAndStepInto("math", { value: lexicalNode.getLatex() }, false);
  },
};

export const mathPlugin = realmPlugin({
  init(realm) {
    realm.pubIn({
      [addSyntaxExtension$]: math(),
      [addMdastExtension$]: editorMathFromMarkdown(),
      [addToMarkdownExtension$]: mathToMarkdown(),
      [addLexicalNode$]: [InlineMathNode, BlockMathNode],
      [addImportVisitor$]: [MdastInlineMathVisitor, MdastBlockMathVisitor],
      [addExportVisitor$]: [LexicalInlineMathVisitor, LexicalBlockMathVisitor],
    });
  },
});
