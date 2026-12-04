import { useEffect, type RefObject } from "react";
import { $isCodeBlockNode, addComposerChild$, CodeBlockNode, realmPlugin } from "@mdxeditor/editor";
import {
  $getClipboardDataFromSelection,
  setLexicalClipboardDataTransfer,
} from "@lexical/clipboard";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { mergeRegister } from "@lexical/utils";
import {
  $addUpdateTag,
  $createNodeSelection,
  $createParagraphNode,
  $createPoint,
  $createRangeSelection,
  $getDOMSlot,
  $getNearestNodeFromDOMNode,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isNodeSelection,
  $isRangeSelection,
  $isTextNode,
  $nodesOfType,
  $onUpdate,
  $setSelection,
  COMMAND_PRIORITY_HIGH,
  getNearestEditorFromDOMNode,
  HISTORY_PUSH_TAG,
  KEY_BACKSPACE_COMMAND,
  KEY_DELETE_COMMAND,
  type LexicalEditor,
  type NodeSelection,
  type PointType,
  type RangeSelection,
} from "lexical";

const CODE_BLOCK_SELECTOR = ".smart-code-block, .mermaid-editor-card";

function closestElement(node: Node) {
  return node instanceof Element ? node : node.parentElement;
}

export function getDocumentSelectionRange(root: HTMLElement, selection: Selection | null) {
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;

  const startBlock = closestElement(range.startContainer)?.closest(CODE_BLOCK_SELECTOR);
  const endBlock = closestElement(range.endContainer)?.closest(CODE_BLOCK_SELECTOR);
  // A range inside one decorator belongs to its source editor or rendered diagram.
  if (startBlock && startBlock === endBlock) return null;
  return range;
}

function isLocalInput(target: EventTarget | null, range: Range | null) {
  if (!target || !(target instanceof Element)) return false;
  if (target.closest("input, select")) return true;
  const textarea = target.closest<HTMLTextAreaElement>("textarea");
  return Boolean(
    textarea &&
    (!range ||
      textarea.selectionStart !== textarea.selectionEnd ||
      (textarea.contains(range.startContainer) && textarea.contains(range.endContainer))),
  );
}

function caretFromMouse(document: Document, { clientX, clientY }: MouseEvent) {
  const caret = document.caretPositionFromPoint?.(clientX, clientY);
  if (caret) return { node: caret.offsetNode, offset: caret.offset };
  const range = document.caretRangeFromPoint?.(clientX, clientY);
  return range && { node: range.startContainer, offset: range.startOffset };
}

function trackCodeMirrorDrag(root: HTMLElement, event: MouseEvent) {
  if (
    event.button !== 0 ||
    event.detail > 1 ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey
  )
    return;
  if (!(event.target instanceof Element)) return;
  const content = event.target.closest<HTMLElement>(".smart-code-block .cm-content");
  const block = content?.closest(".smart-code-block");
  const document = root.ownerDocument;
  const view = document.defaultView;
  if (!content || !block || !view) return;

  const origin = caretFromMouse(document, event);
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let wasOutside = false;
  const select = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Node) || !root.contains(target)) return;
    const focus = caretFromMouse(document, event);
    const selection = view.getSelection();
    if (!selection || !focus || !root.contains(focus.node)) return;

    if (block.contains(target) || block.contains(focus.node)) {
      if (wasOutside && origin && content.contains(origin.node) && content.contains(focus.node)) {
        content.focus({ preventScroll: true });
        selection.setBaseAndExtent(origin.node, origin.offset, focus.node, focus.offset);
        wasOutside = false;
      }
      return;
    }

    // CodeMirror's document-level mouse handler keeps its drag range inside the
    // code editor. Once the pointer leaves the block, extend the DOM range instead.
    const boundary = document.createRange();
    boundary.setStart(block, 0);
    boundary.collapse(true);
    const before = boundary.comparePoint(focus.node, focus.offset) < 0;
    selection.setBaseAndExtent(
      block,
      before ? block.childNodes.length : 0,
      focus.node,
      focus.offset,
    );
    wasOutside = true;
  };

  view.addEventListener(
    "mousemove",
    (event) => {
      if (event.buttons & 1) select(event);
      else listeners.abort();
    },
    options,
  );
  view.addEventListener(
    "mouseup",
    (event) => {
      if (wasOutside) select(event);
      listeners.abort();
    },
    options,
  );
  view.addEventListener("dragstart", () => listeners.abort(), { ...options, capture: true });
  view.addEventListener("blur", () => listeners.abort(), options);
  return listeners;
}

function $pointBesideCodeBlock(node: CodeBlockNode, after: boolean) {
  return $createPoint(
    node.getParentOrThrow().getKey(),
    node.getIndexWithinParent() + Number(after),
    "element",
  );
}

function $resolveBoundary(
  editor: LexicalEditor,
  container: Node,
  offset: number,
  blocks: { node: CodeBlockNode; element: HTMLElement }[],
  isEnd: boolean,
): PointType | null {
  const block = blocks.find(({ element }) => element.contains(container));
  if (block) return $pointBesideCodeBlock(block.node, isEnd);
  if (getNearestEditorFromDOMNode(container) !== editor) return null;

  const node = $getNearestNodeFromDOMNode(container);
  const element = node && editor.getElementByKey(node.getKey());
  if (!node || !element) return null;

  if ($isTextNode(node)) {
    // DOM endpoints may sit on nested formatting tags instead of the text itself.
    const prefix = element.ownerDocument.createRange();
    prefix.selectNodeContents(element);
    prefix.setEnd(container, offset);
    return $createPoint(
      node.getKey(),
      Math.min(prefix.toString().length, node.getTextContentSize()),
      "text",
    );
  }
  if ($isElementNode(node)) {
    const [parent, index] = $getDOMSlot(node, element, editor).resolveChildIndex(
      node,
      element,
      container,
      offset,
    );
    return $createPoint(parent.getKey(), index, "element");
  }
  const parent = node.getParent();
  return (
    parent && $createPoint(parent.getKey(), node.getIndexWithinParent() + Number(isEnd), "element")
  );
}

export function $getCodeBlockDOMSelection(editor: LexicalEditor, range: Range) {
  const blocks = $nodesOfType(CodeBlockNode).flatMap((node) => {
    const element = editor.getElementByKey(node.getKey());
    return element && range.intersectsNode(element) ? [{ node, element }] : [];
  });
  if (blocks.length === 0) return null;

  // A DOM Range has ordered endpoints even for a backwards drag.
  const start = $resolveBoundary(editor, range.startContainer, range.startOffset, blocks, false);
  const end = $resolveBoundary(editor, range.endContainer, range.endOffset, blocks, true);
  if (!start || !end) return null;

  const selection = $createRangeSelection();
  selection.anchor.set(start.key, start.offset, start.type);
  selection.focus.set(end.key, end.offset, end.type);
  return { selection, codeBlocks: blocks.map(({ node }) => node) };
}

export function $getCodeBlockSelection(selection = $getSelection()) {
  if (!$isNodeSelection(selection) && (!$isRangeSelection(selection) || selection.isCollapsed())) {
    return null;
  }
  const codeBlocks = selection.getNodes().filter($isCodeBlockNode);
  return codeBlocks.length ? { selection, codeBlocks } : null;
}

export function $deleteCodeBlockSelection({
  selection,
  codeBlocks,
}: {
  selection: RangeSelection | NodeSelection;
  codeBlocks: CodeBlockNode[];
}) {
  $addUpdateTag(HISTORY_PUSH_TAG);
  if ($isRangeSelection(selection)) {
    $setSelection(selection);
    selection.removeText();
  } else {
    const nodes = selection.getNodes();
    const first = nodes.reduce((earliest, node) => (node.isBefore(earliest) ? node : earliest));
    first.getParentOrThrow().select(first.getIndexWithinParent(), first.getIndexWithinParent());
    nodes.forEach((node) => node.remove());
  }
  codeBlocks.forEach((node) => {
    if (node.isAttached()) node.remove();
  });

  const root = $getRoot();
  if (root.getChildrenSize() === 0) {
    const paragraph = $createParagraphNode();
    root.append(paragraph);
    paragraph.select();
  }
}

function $restoreEditorFocus(root: HTMLElement) {
  const active = root.ownerDocument.activeElement;
  if (
    active instanceof HTMLElement &&
    root.contains(active) &&
    active.matches(".cm-content, textarea")
  ) {
    active.blur();
  }
  $onUpdate(() => root.focus({ preventScroll: true }));
}

export function registerCodeBlockSelectionDelete(editor: LexicalEditor) {
  function handleDOMDeletion(event: KeyboardEvent | ClipboardEvent, root: HTMLElement) {
    if (
      !editor.isEditable() ||
      editor.isComposing() ||
      ("isComposing" in event && event.isComposing)
    ) {
      return;
    }
    const range = getDocumentSelectionRange(
      root,
      root.ownerDocument.defaultView?.getSelection() ?? null,
    );
    if (!range || isLocalInput(event.target, range)) return;
    const clipboard = "clipboardData" in event ? event.clipboardData : null;
    if (event.type === "cut" && !clipboard) return;

    editor.update(
      () => {
        const selected = $getCodeBlockDOMSelection(editor, range);
        if (!selected) return;
        if (clipboard) {
          setLexicalClipboardDataTransfer(
            clipboard,
            $getClipboardDataFromSelection(selected.selection),
          );
        }
        event.preventDefault();
        event.stopPropagation();
        $deleteCodeBlockSelection(selected);
        $restoreEditorFocus(root);
      },
      { discrete: true },
    );
  }

  function $handleLexicalDeletion(event: KeyboardEvent) {
    const target = event.target;
    if (
      !editor.isEditable() ||
      event.isComposing ||
      editor.isComposing() ||
      isLocalInput(target, null)
    ) {
      return false;
    }
    if (
      target &&
      target instanceof Element &&
      (target.closest(".cm-content") || getNearestEditorFromDOMNode(target) !== editor)
    ) {
      return false;
    }
    const selected = $getCodeBlockSelection();
    if (!selected) return false;

    event.preventDefault();
    event.stopPropagation();
    $deleteCodeBlockSelection(selected);
    const root = editor.getRootElement();
    if (root) $restoreEditorFocus(root);
    return true;
  }

  return mergeRegister(
    editor.registerRootListener((root) => {
      if (!root) return;
      let drag: AbortController | undefined;
      const mousedown = (event: MouseEvent) => {
        drag?.abort();
        if (editor.isEditable()) drag = trackCodeMirrorDrag(root, event);
      };
      const keydown = (event: KeyboardEvent) => {
        if (event.key === "Backspace" || event.key === "Delete") handleDOMDeletion(event, root);
      };
      const cut = (event: ClipboardEvent) => handleDOMDeletion(event, root);
      root.addEventListener("mousedown", mousedown, true);
      root.addEventListener("keydown", keydown, true);
      root.addEventListener("cut", cut, true);
      return () => {
        drag?.abort();
        root.removeEventListener("mousedown", mousedown, true);
        root.removeEventListener("keydown", keydown, true);
        root.removeEventListener("cut", cut, true);
      };
    }),
    editor.registerCommand(KEY_BACKSPACE_COMMAND, $handleLexicalDeletion, COMMAND_PRIORITY_HIGH),
    editor.registerCommand(KEY_DELETE_COMMAND, $handleLexicalDeletion, COMMAND_PRIORITY_HIGH),
  );
}

export function useCodeBlockContextDelete(
  blockRef: RefObject<HTMLDivElement | null>,
  editor: LexicalEditor,
  node: CodeBlockNode,
) {
  useEffect(() => {
    const block = blockRef.current;
    if (!block) return;
    const remove = () => {
      if (!editor.isEditable()) return;
      editor.update(() => {
        if (!node.isAttached()) return;
        const selection = $createNodeSelection();
        selection.add(node.getKey());
        $deleteCodeBlockSelection({ selection, codeBlocks: [node] });
        const root = editor.getRootElement();
        if (root) $restoreEditorFocus(root);
      });
    };
    block.addEventListener("floral-delete-code-block", remove);
    return () => block.removeEventListener("floral-delete-code-block", remove);
  }, [blockRef, editor, node]);
}

function CodeBlockSelectionDelete() {
  const [editor] = useLexicalComposerContext();
  useEffect(() => registerCodeBlockSelectionDelete(editor), [editor]);
  return null;
}

export const codeBlockSelectionDeletePlugin = realmPlugin({
  init(realm) {
    realm.pub(addComposerChild$, CodeBlockSelectionDelete);
  },
});
