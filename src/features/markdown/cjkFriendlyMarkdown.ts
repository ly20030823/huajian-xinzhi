import {
  addMdastExtension$,
  addSyntaxExtension$,
  addToMarkdownExtension$,
  realmPlugin,
} from "@mdxeditor/editor";
import type { Root } from "mdast";
import {
  gfmAutolinkLiteralFromMarkdown,
  gfmAutolinkLiteralToMarkdown,
} from "mdast-util-gfm-autolink-literal";
import { highlightMarkFromMarkdown, highlightMarkToMarkdown } from "mdast-util-highlight-mark";
import { defaultHandlers, type Handle } from "mdast-util-to-markdown";
import { attention } from "micromark-core-commonmark";
import { gfmAutolinkLiteral } from "micromark-extension-gfm-autolink-literal";
import { gfmStrikethrough } from "micromark-extension-gfm-strikethrough";
import { highlightMark } from "micromark-extension-highlight-mark";
import { classifyCharacter } from "micromark-util-classify-character";
import type { Code, Construct, Extension, TokenizeContext } from "micromark-util-types";
import type {} from "remark-stringify";
import type { Plugin } from "unified";
import { visit } from "unist-util-visit";

function isCjkCharacter(code: Code) {
  return (
    code !== null &&
    code >= 0x1100 &&
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}]/u.test(
      String.fromCodePoint(code),
    )
  );
}

function isCjkOrFullwidthPunctuation(code: Code) {
  return (
    code !== null &&
    code >= 0 &&
    /[\u3000-\u303f\uff00-\uffef“”‘’—–…·]/u.test(String.fromCodePoint(code))
  );
}

// Micromark passes UTF-16 code units. Read the pair only for supplementary
// characters (including Han extensions B and later), without consuming it.
function neighbor(context: TokenizeContext, code: Code, before: boolean): Code {
  if (code === null || code < 0xd800 || code > 0xdfff) return code;
  const point = context.now();
  const index = point._bufferIndex - (before ? 2 : 0);
  return (
    context
      .sliceSerialize({
        start: { ...point, _bufferIndex: index },
        end: { ...point, _bufferIndex: index + 2 },
      })
      .codePointAt(0) ?? code
  );
}

function cjkFlanking(construct: Construct): Construct {
  return {
    ...construct,
    tokenize(effects, ok, nok) {
      const before = classifyCharacter(this.previous);
      const previous = neighbor(this, this.previous, true);
      // Let the original tokenizer handle escapes, run lengths, whitespace
      // and attention markers. Its success callback follows the sequence exit.
      return construct.tokenize.call(
        this,
        effects,
        (code) => {
          const token = this.events[this.events.length - 1][1];
          const next = neighbor(this, code, false);
          if (
            classifyCharacter(code) === 2 &&
            (isCjkCharacter(previous) || isCjkOrFullwidthPunctuation(code))
          ) {
            token._open = true;
          }
          if (before === 2 && (isCjkCharacter(next) || isCjkOrFullwidthPunctuation(previous))) {
            token._close = true;
          }
          return ok(code);
        },
        nok,
      );
    },
  };
}

export function cjkFriendlySyntax(): Extension {
  // Later constructs run first. Disabling 'attention' would also disable '_'.
  // Reuse the upstream resolvers, including for spans nested inside links.
  const strike = cjkFlanking(gfmStrikethrough().text![126] as Construct);
  const highlight = cjkFlanking(highlightMark().text![61] as Construct);
  return {
    text: { 42: cjkFlanking(attention), 126: strike, 61: highlight },
    insideSpan: { null: [highlight, strike] },
    attentionMarkers: { null: [61, 126] },
  };
}

// The default writer requests numeric entities around punctuation to satisfy
// strict CommonMark. Suppress only those that our flanking rules make redundant.
function cjkAttentionWriter(handler: Handle, size: number): Handle {
  const write: Handle = (node, parent, state, info) => {
    const value = handler(node, parent, state, info);
    const encode = state.attentionEncodeSurroundingInfo;
    if (encode && value.startsWith("*")) {
      const before = info.before.charCodeAt(info.before.length - 1);
      const after = info.after.charCodeAt(0);
      // The writer only supplies one UTF-16 unit per side. Never turn
      // half of a supplementary character into a numeric entity.
      if (
        (before >= 0xdc00 && before <= 0xdfff) ||
        isCjkCharacter(before) ||
        isCjkOrFullwidthPunctuation(value.charCodeAt(size))
      ) {
        encode.before = false;
      }
      if (
        (after >= 0xd800 && after <= 0xdbff) ||
        isCjkCharacter(after) ||
        isCjkOrFullwidthPunctuation(value.charCodeAt(value.length - size - 1))
      ) {
        encode.after = false;
      }
    }
    return value;
  };
  return Object.assign(write, handler); // Preserve the writer's marker peek.
}

const cjkToMarkdown = {
  handlers: {
    strong: cjkAttentionWriter(defaultHandlers.strong, 2),
    emphasis: cjkAttentionWriter(defaultHandlers.emphasis, 1),
  },
};

export const cjkFriendlyMarkdownPlugin = realmPlugin({
  init(realm) {
    realm.pubIn({
      [addSyntaxExtension$]: [cjkFriendlySyntax(), gfmAutolinkLiteral()],
      [addMdastExtension$]: gfmAutolinkLiteralFromMarkdown(),
      [addToMarkdownExtension$]: [cjkToMarkdown, gfmAutolinkLiteralToMarkdown()],
    });
  },
});

export const remarkCjkFriendly: Plugin<[], Root> = function () {
  const data = this.data();
  (data.micromarkExtensions ??= []).push(cjkFriendlySyntax());
  (data.fromMarkdownExtensions ??= []).push(highlightMarkFromMarkdown);
  (data.toMarkdownExtensions ??= []).push(highlightMarkToMarkdown, cjkToMarkdown);
  return (tree) => {
    visit(tree, "highlight", (node) => {
      node.data = { ...node.data, hName: "mark" };
    });
  };
};
