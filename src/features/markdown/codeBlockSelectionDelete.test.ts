import { $createCodeBlockNode, CodeBlockNode } from "@mdxeditor/editor";
import { createEmptyHistoryState, registerHistory } from "@lexical/history";
import { $createHeadingNode, HeadingNode } from "@lexical/rich-text";
import { $createListItemNode, $createListNode, ListItemNode, ListNode } from "@lexical/list";
import {
  $createNodeSelection,
  $createParagraphNode,
  $createRangeSelection,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $setSelection,
  createEditor,
  HISTORY_PUSH_TAG,
  KEY_BACKSPACE_COMMAND,
  KEY_DELETE_COMMAND,
  UNDO_COMMAND,
} from "lexical";
import { describe, expect, test, vi } from "vitest";
import {
  $deleteCodeBlockSelection,
  $getCodeBlockSelection,
  getDocumentSelectionRange,
  registerCodeBlockSelectionDelete,
} from "./codeBlockSelectionDelete";

function makeEditor() {
  return createEditor({
    nodes: [CodeBlockNode, HeadingNode, ListItemNode, ListNode],
    onError(error) {
      throw error;
    },
  });
}

function pressDelete(
  editor: ReturnType<typeof makeEditor>,
  key: "Backspace" | "Delete",
  isComposing = false,
) {
  const event = {
    target: null,
    isComposing,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  };
  const handled = editor.dispatchCommand(
    key === "Backspace" ? KEY_BACKSPACE_COMMAND : KEY_DELETE_COMMAND,
    event as unknown as KeyboardEvent,
  );
  return { handled, event };
}

function documentText(editor: ReturnType<typeof makeEditor>) {
  return editor.read(() =>
    $getRoot()
      .getChildren()
      .map((node) => (node instanceof CodeBlockNode ? node.getCode() : node.getTextContent())),
  );
}

describe("code-block selection deletion", () => {
  test("rejects missing, collapsed, and out-of-root DOM selections", () => {
    const root = { contains: vi.fn(() => false) } as unknown as HTMLElement;
    const selection = { rangeCount: 1, isCollapsed: true, getRangeAt: vi.fn(() => ({})) };
    expect(getDocumentSelectionRange(root, null)).toBeNull();
    expect(getDocumentSelectionRange(root, selection as unknown as Selection)).toBeNull();
    expect(selection.getRangeAt).not.toHaveBeenCalled();
    selection.isCollapsed = false;
    expect(getDocumentSelectionRange(root, selection as unknown as Selection)).toBeNull();
  });

  test("leaves a selection inside one code editor alone and accepts a mixed range", () => {
    const decorator = {};
    const codeContent = { closest: (): object | null => decorator };
    const bodyContent = { closest: () => null };
    const startContainer = { parentElement: codeContent };
    const endContainer = { parentElement: codeContent };
    const range = { startContainer, endContainer };
    const selection = { rangeCount: 1, isCollapsed: false, getRangeAt: () => range };
    const root = { contains: () => true } as unknown as HTMLElement;
    vi.stubGlobal("Element", class {});
    try {
      expect(getDocumentSelectionRange(root, selection as unknown as Selection)).toBeNull();
      endContainer.parentElement = bodyContent;
      expect(getDocumentSelectionRange(root, selection as unknown as Selection)).toBe(range);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("ignores collapsed selections and text ranges without code blocks", () => {
    const editor = makeEditor();
    editor.update(
      () => {
        const text = $createTextNode("editable");
        $getRoot().append(
          $createParagraphNode().append(text),
          $createCodeBlockNode({ code: "keep" }),
        );
        expect($getCodeBlockSelection(text.select(2, 2))).toBeNull();
        expect($getCodeBlockSelection(text.select(0, 8))).toBeNull();
      },
      { discrete: true },
    );
  });

  test("ignores deletion during composition and in a read-only editor", () => {
    const editor = makeEditor();
    registerCodeBlockSelectionDelete(editor);
    editor.update(
      () => {
        $getRoot().append($createCodeBlockNode({ code: "keep" }));
        $getRoot().select(0, 1);
      },
      { discrete: true },
    );
    expect(pressDelete(editor, "Backspace", true).handled).toBe(false);
    editor.setEditable(false);
    expect(pressDelete(editor, "Delete").handled).toBe(false);
    expect(documentText(editor)).toEqual(["keep"]);
  });

  test("trims both text boundaries of a backwards range and restores both code blocks in one undo", () => {
    const editor = makeEditor();
    registerHistory(editor, createEmptyHistoryState(), 1000);
    registerCodeBlockSelectionDelete(editor);
    editor.update(
      () => {
        const start = $createTextNode("keep remove");
        const end = $createTextNode("remove keep");
        $getRoot().append(
          $createHeadingNode("h2").append(start),
          $createCodeBlockNode({ code: "const value = 1" }),
          $createParagraphNode().append($createTextNode("remove this paragraph")),
          $createCodeBlockNode({ code: "flowchart TD\nA --> B", language: "mermaid" }),
          $createParagraphNode().append(end),
        );
        const range = $createRangeSelection();
        range.anchor.set(end.getKey(), 7, "text");
        range.focus.set(start.getKey(), 5, "text");
        $setSelection(range);
      },
      { discrete: true, tag: HISTORY_PUSH_TAG },
    );

    const { handled, event } = pressDelete(editor, "Backspace");
    expect(handled).toBe(true);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(event.stopPropagation).toHaveBeenCalledOnce();
    expect(documentText(editor)).toEqual(["keep keep"]);
    editor.read(() => {
      expect($getRoot().getFirstChild()?.getType()).toBe("heading");
      const selection = $getSelection();
      expect($isRangeSelection(selection) && selection.isCollapsed()).toBe(true);
      expect($isRangeSelection(selection) && selection.anchor.offset).toBe(5);
    });

    expect(editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
    expect(documentText(editor)).toEqual([
      "keep remove",
      "const value = 1",
      "remove this paragraph",
      "flowchart TD\nA --> B",
      "remove keep",
    ]);
  });

  test("trims a list item when the selection ends at a block boundary", () => {
    const editor = makeEditor();
    editor.update(
      () => {
        const item = $createTextNode("keep remove");
        const block = $createCodeBlockNode({ code: "delete me" });
        $getRoot().append(
          $createListNode("bullet").append($createListItemNode().append(item)),
          block,
          $createParagraphNode().append($createTextNode("keep after")),
        );
        const range = $createRangeSelection();
        range.anchor.set(item.getKey(), 4, "text");
        range.focus.set("root", 2, "element");
        const selected = $getCodeBlockSelection(range);
        expect(selected?.codeBlocks).toEqual([block]);
        if (selected) $deleteCodeBlockSelection(selected);
      },
      { discrete: true },
    );
    expect(documentText(editor)).toEqual(["keep", "keep after"]);
  });

  test("preserves text on both sides when a range starts before a code block", () => {
    const editor = makeEditor();
    editor.update(
      () => {
        const end = $createTextNode("remove keep after");
        $getRoot().append(
          $createParagraphNode().append($createTextNode("keep before")),
          $createCodeBlockNode({ code: "delete me" }),
          $createHeadingNode("h2").append(end),
        );
        const range = $createRangeSelection();
        range.anchor.set("root", 1, "element");
        range.focus.set(end.getKey(), 7, "text");
        const selection = $getCodeBlockSelection(range);
        expect(selection?.codeBlocks).toHaveLength(1);
        if (selection) $deleteCodeBlockSelection(selection);
      },
      { discrete: true },
    );
    expect(documentText(editor)).toEqual(["keep before", "keep after"]);
  });

  test("deletes only the selected nodes and leaves a caret at the first removed block", () => {
    const editor = makeEditor();
    registerCodeBlockSelectionDelete(editor);
    editor.update(
      () => {
        const first = $createCodeBlockNode({ code: "remove first" });
        const last = $createCodeBlockNode({ code: "remove last" });
        $getRoot().append(first, $createParagraphNode().append($createTextNode("keep")), last);
        const selection = $createNodeSelection();
        selection.add(last.getKey());
        selection.add(first.getKey());
        $setSelection(selection);
      },
      { discrete: true },
    );

    expect(pressDelete(editor, "Delete").handled).toBe(true);
    expect(documentText(editor)).toEqual(["keep"]);
    editor.read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection) && selection.isCollapsed()).toBe(true);
      expect($isRangeSelection(selection) && selection.anchor.offset).toBe(0);
    });
  });

  test.each(["node", "all"])("keeps an editable paragraph after deleting %s selection", (kind) => {
    const editor = makeEditor();
    registerCodeBlockSelectionDelete(editor);
    editor.update(
      () => {
        const block = $createCodeBlockNode({ code: "remove me" });
        $getRoot().append(block);
        if (kind === "node") {
          const selection = $createNodeSelection();
          selection.add(block.getKey());
          $setSelection(selection);
        } else {
          $getRoot().append($createParagraphNode().append($createTextNode("and me")));
          $getRoot().select(0, 2);
        }
      },
      { discrete: true },
    );

    expect(pressDelete(editor, "Delete").handled).toBe(true);
    expect(documentText(editor)).toEqual([""]);
    editor.read(() => {
      const paragraph = $getRoot().getFirstChild();
      const selection = $getSelection();
      expect(paragraph?.getType()).toBe("paragraph");
      expect($isRangeSelection(selection) && selection.anchor.key).toBe(paragraph?.getKey());
    });
  });
});
