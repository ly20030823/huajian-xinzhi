import { htmlTags } from "@mdxeditor/editor";
import { fromMarkdown } from "mdast-util-from-markdown";
import { frontmatterFromMarkdown } from "mdast-util-frontmatter";
import { gfmFootnoteFromMarkdown } from "mdast-util-gfm-footnote";
import { mathFromMarkdown } from "mdast-util-math";
import { toMarkdown } from "mdast-util-to-markdown";
import { frontmatter } from "micromark-extension-frontmatter";
import { gfmFootnote } from "micromark-extension-gfm-footnote";
import { math } from "micromark-extension-math";
import { EXIT, visit } from "unist-util-visit";

// MDXEditor has no visitors for references or definitions. Keep the original
// source editable in the source pane instead of flattening or losing definitions.
export function hasMarkdownDefinitions(markdown: string): boolean {
  if (!markdown.includes("]:")) return false;
  const tree = fromMarkdown(markdown, {
    extensions: [frontmatter(), gfmFootnote(), math()],
    mdastExtensions: [
      frontmatterFromMarkdown("yaml"),
      gfmFootnoteFromMarkdown(),
      mathFromMarkdown(),
    ],
  });
  let found = false;
  visit(tree, ["definition", "footnoteDefinition"], () => {
    found = true;
    return EXIT;
  });
  return found;
}

export function prepareMarkdownForContentEditor(markdown: string): string {
  return transformMarkdown(markdown, "prepare");
}

export function restoreMarkdownFromContentEditor(markdown: string): string {
  return transformMarkdown(markdown, "restore");
}

export function formatContentEditorErrorDetail(rawError: string): string {
  const detail = rawError
    .trim()
    .replace(/^Error parsing markdown:\s*/i, "")
    .replace(/\s+/g, " ");
  const characters = Array.from(detail);
  return characters.length > 140 ? characters.slice(0, 139).join("").trimEnd() + "…" : detail;
}

const voidElements = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

function normalizeTag(tag: string, name: string, attributes: string): string {
  const lowerName = name.toLowerCase();
  const isVoid = voidElements.has(lowerName);
  if (!isVoid && !htmlTags.includes(lowerName)) return tag;
  if (tag.startsWith("</")) return `</${lowerName}>`;

  // Consume quoted strings whole so embedded equals signs and slashes stay intact.
  const quoted = attributes
    .trimEnd()
    .replace(/"[^"]*"|'[^']*'|(=\s*)([^\s"'=<>`]+)/g, (match, equals, value) =>
      equals ? `${equals}"${value}"` : match,
    );
  const ending = isVoid || tag.endsWith("/>") ? " />" : ">";
  return `<${lowerName}${quoted}${ending}`;
}

function inlineLink(value: string) {
  const label = value.replace(/^mailto:/i, "");
  const url = /^https?:\/\//i.test(value) ? value : `mailto:${label}`;
  // Use the Markdown writer to protect brackets, parentheses and other syntax.
  return toMarkdown(
    { type: "link", url, children: [{ type: "text", value: label }] },
    { resourceLink: true },
  ).trimEnd();
}

// A later greater-than sign can make "x<y and z>0" resemble an opening
// tag. Preserve real pairs, void elements and self-closing tags.
function looksLikeComparison(markdown: string, index: number, tag: RegExpExecArray) {
  const [source, name] = tag;
  return (
    /[\p{L}\p{N})\]]/u.test(markdown[index - 1] ?? "") &&
    !source.startsWith("</") &&
    !source.endsWith("/>") &&
    !voidElements.has(name.toLowerCase()) &&
    !new RegExp(`</${name}\\s*>`, "i").test(markdown.slice(index + source.length))
  );
}

function transformMarkdown(markdown: string, direction: "prepare" | "restore"): string {
  const prepare = direction === "prepare";
  // Scan in source order so delimiters inside comments, tags or code cannot
  // start a second construct. Keep unmatched backtick runs as ordinary text.
  const tokens =
    /^ {0,3}(`{3,}(?!`)(?=[^`\r\n]*$)|~{3,})|<!--|(?<!\\)_\{<(?=[A-Za-z][^\s<>]*\})|\\_\{\\<(?=[A-Za-z][^\s<>]*\})|\\[\\`<$]|`+|\$+|</gm;
  const autolink =
    /<((?:https?:\/\/|mailto:)[^\s<>]+|[\w.!#$%&'*+/=?^`{|}~-]+@[\w-]+(?:\.[\w-]+)+)>/iy;
  const htmlTag = /<\/?([a-zA-Z][\w:-]*)(?=[\s/>])((?:[^"'<>]|"[^"]*"|'[^']*')*?)\/?>/y;
  let result = "";
  let start = 0;
  for (let match; (match = tokens.exec(markdown)); ) {
    const [token, fence] = match;
    let replacement;
    if (token === "_{<" || token === "\\_{\\<") {
      replacement = prepare ? "\\_{\\<" : "_{<";
    } else if (token.startsWith("\\")) {
      // The scanner consumes backslashes in pairs. Only remove a remaining
      // escape for a numeric comparison or an identifier between operands.
      if (prepare || token !== "\\<") continue;
      const next = markdown[tokens.lastIndex] ?? "";
      if (
        !/\d/.test(next) &&
        !(/[\p{L}\p{N})\]]/u.test(markdown[match.index - 1] ?? "") && /[A-Za-z]/.test(next))
      ) {
        continue;
      }
      htmlTag.lastIndex = match.index + 1;
      const tag = htmlTag.exec(markdown);
      if (tag && !looksLikeComparison(markdown, match.index, tag)) continue;
      replacement = "<";
    } else if (token === "<") {
      autolink.lastIndex = htmlTag.lastIndex = match.index;
      const link = autolink.exec(markdown);
      const tag = !link && htmlTag.exec(markdown);
      if (link) {
        tokens.lastIndex = autolink.lastIndex;
        // An angle-bracket destination is already part of an inline link.
        if (prepare && !/\]\(\s*$/.test(markdown.slice(start, match.index))) {
          replacement = inlineLink(link[1]);
        }
      } else if (tag && !looksLikeComparison(markdown, match.index, tag)) {
        tokens.lastIndex = htmlTag.lastIndex;
        if (prepare) {
          replacement = normalizeTag(tag[0], tag[1], tag[2]);
          // A multi-paragraph details element must start as a JSX flow block.
          if (
            tag[1].toLowerCase() === "details" &&
            !tag[0].startsWith("</") &&
            /^[ \t]*<summary\b[^\r\n]*<\/summary>[ \t]*\r?\n/i.test(
              markdown.slice(tokens.lastIndex),
            )
          ) {
            replacement += markdown.includes("\r\n") ? "\r\n" : "\n";
          }
        }
      } else {
        if (!prepare || !/[A-Za-z0-9]/.test(markdown[tokens.lastIndex] ?? "")) continue;
        replacement = "\\<";
      }
    } else if (token === "<!--") {
      const end = markdown.indexOf("-->", tokens.lastIndex);
      tokens.lastIndex = end === -1 ? markdown.length : end + 3;
    } else if (fence) {
      const close = new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \\t]*$`, "gm");
      close.lastIndex = tokens.lastIndex;
      tokens.lastIndex = close.exec(markdown) ? close.lastIndex : markdown.length;
    } else if (token.startsWith("$")) {
      // Only display math can span blank lines. Skip escaped dollars in the formula.
      const close = /\\[\\$]|\$+|\r?\n[ \t]*\r?\n/g;
      close.lastIndex = tokens.lastIndex;
      let end;
      while ((end = close.exec(markdown))) {
        if (end[0] === token || (token === "$" && end[0].includes("\n"))) break;
      }
      if (end?.[0] !== token) continue;
      tokens.lastIndex = close.lastIndex;
    } else if (token.startsWith("`")) {
      // A span ends only at a run of exactly the opening length, within its block.
      const close = /^ {0,3}(?:`{3,}(?!`)(?=[^`\r\n]*$)|~{3,})|\r?\n[ \t]*\r?\n|(`+)/gm;
      close.lastIndex = tokens.lastIndex;
      let end = close.exec(markdown);
      while (end?.[1] && end[1] !== token) end = close.exec(markdown);
      if (end?.[1] !== token) continue;
      tokens.lastIndex = close.lastIndex;
    }
    result += markdown.slice(start, match.index);
    result += replacement ?? markdown.slice(match.index, tokens.lastIndex);
    start = tokens.lastIndex;
  }
  return result + markdown.slice(start);
}
