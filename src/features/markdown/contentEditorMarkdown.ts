// MDXEditor parses HTML as JSX and mistakes the comparison in O_{<t} for a tag.
// Only the LaTeX escape needs reversing on save. Self-closing HTML is valid Markdown.
export function prepareMarkdownForContentEditor(markdown: string): string {
  return transformMarkdown(
    markdown,
    (text) => text.replace(/(?<!\\)_\{<(?=[A-Za-z][^\s<>]*\})/g, "\\_{\\<"),
    normalizeVoidTag,
  );
}

export function restoreMarkdownFromContentEditor(markdown: string): string {
  return transformMarkdown(markdown, (text) =>
    text.replace(/\\_\{\\<(?=[A-Za-z][^\s<>]*\})/g, "_{<"),
  );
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

function normalizeVoidTag(tag: string, name: string, attributes: string): string {
  const lowerName = name.toLowerCase();
  if (!voidElements.has(lowerName)) return tag;

  // Consume quoted strings whole so embedded equals signs and slashes stay intact.
  const quoted = attributes
    .trimEnd()
    .replace(/"[^"]*"|'[^']*'|(=\s*)([^\s"'=<>`]+)/g, (match, equals, value) =>
      equals ? `${equals}"${value}"` : match,
    );
  return `<${lowerName}${quoted} />`;
}

function transformMarkdown(
  markdown: string,
  transformText: (text: string) => string,
  transformTag?: typeof normalizeVoidTag,
): string {
  // Scan in source order so delimiters inside comments, tags or code cannot
  // start a second construct. Keep unmatched backtick runs as ordinary text.
  const tokens = /^ {0,3}(`{3,}(?!`)(?=[^`\r\n]*$)|~{3,})|<!--|\\[\\`<$]|`+|\$+|</gm;
  const openingTag = /<([a-zA-Z][\w:-]*)(?=[\s/>])((?:[^"'<>]|"[^"]*"|'[^']*')*?)\/?>/y;
  let result = "";
  let start = 0;
  for (let match; (match = tokens.exec(markdown)); ) {
    const [token, fence] = match;
    let replacement;
    if (token.startsWith("\\")) continue;
    if (token === "<") {
      openingTag.lastIndex = match.index;
      const tag = openingTag.exec(markdown);
      if (!tag) continue;
      tokens.lastIndex = openingTag.lastIndex;
      replacement = transformTag?.(tag[0], tag[1], tag[2]);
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
    result += transformText(markdown.slice(start, match.index));
    result += replacement ?? markdown.slice(match.index, tokens.lastIndex);
    start = tokens.lastIndex;
  }
  return result + transformText(markdown.slice(start));
}
