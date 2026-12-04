import type { Element, ElementContent, Root } from "hast";
import { visit } from "unist-util-visit";
import type { VFile } from "vfile";

const taskMarker = /^((?:[-*+]|\d{1,9}[.)])[ \t\r\n>]+\[)[ xX]\]/;

function taskLabelText(node: ElementContent): string {
  if (node.type === "text") return node.value;
  if (node.type !== "element") return "";
  if (node.tagName === "img") return String(node.properties.alt ?? "");
  if (node.tagName === "br") return " ";
  return node.children.map(taskLabelText).join("");
}

export default function rehypeTaskLists() {
  return (tree: Root, file: VFile) => {
    const source = String(file);
    // The Markdown parser strips a leading BOM before computing positions.
    const bomLength = source.startsWith("\uFEFF") ? 1 : 0;

    visit(tree, "element", (node: Element) => {
      const classes = node.properties.className;
      if (node.tagName !== "li" || !Array.isArray(classes) || !classes.includes("task-list-item"))
        return;

      const { start, end } = node.position ?? {};
      if (start?.offset == null || end?.offset == null) return;
      const startOffset = start.offset + bomLength;
      const marker = taskMarker.exec(source.slice(startOffset, end.offset + bomLength));
      if (!marker) return;

      // GFM inserts the checkbox directly in a tight item or in its first paragraph.
      const firstElement = node.children.find((child) => child.type === "element");
      const children = firstElement?.tagName === "p" ? firstElement.children : node.children;
      const inputIndex = children.findIndex((child) => child.type === "element");
      const input = children[inputIndex];
      if (
        input?.type !== "element" ||
        input.tagName !== "input" ||
        input.properties.type !== "checkbox" ||
        input.position
      ) {
        return;
      }

      const label: string[] = [];
      for (const child of children.slice(inputIndex + 1)) {
        if (child.type === "element" && ["ol", "ul", "p"].includes(child.tagName)) break;
        label.push(taskLabelText(child));
      }
      input.properties.dataTaskOffset = startOffset + marker[1].length;
      input.properties.dataTaskLabel = label.join("").replace(/\s+/g, " ").trim();
    });
  };
}
