import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { getParentDirectory, resolveMarkdownImageSrc } from "./imageSrc";
import { MarkdownPreview } from "./MarkdownPreview";

vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
  convertFileSrc: (path: string) => "asset://localhost/" + encodeURIComponent(path),
}));

test.each([false, true])(
  "resolves local images in MarkdownPreview (renderHtml=%s)",
  (renderHtml) => {
    const markup = renderToStaticMarkup(
      createElement(MarkdownPreview, {
        imageBaseDir: "/notes/report",
        renderHtml,
        content: [
          "![](./图表/a%20b.png)",
          "![](../shared/photo.png)",
          "![](/tmp/photo.png)",
          "![](https://example.com/p.png)",
        ].join("\n"),
      }),
    );
    for (const path of [
      "/notes/report/图表/a b.png",
      "/notes/shared/photo.png",
      "/tmp/photo.png",
    ]) {
      expect(markup).toContain('src="asset://localhost/' + encodeURIComponent(path) + '"');
    }
    expect(markup).toContain('src="https://example.com/p.png"');
  },
);

describe("getParentDirectory", () => {
  test.each([
    [undefined, undefined],
    ["", undefined],
    ["doc.md", undefined],
    ["/a/b/doc.md", "/a/b"],
    ["/doc.md", "/"],
    ["C:\\a\\b\\doc.md", "C:/a/b"],
    ["C:\\doc.md", "C:/"],
    ["d:/notes/中文.md", "d:/notes"],
  ])("finds the parent of %s", (path, expected) => {
    expect(getParentDirectory(path)).toBe(expected);
  });
});

describe("resolveMarkdownImageSrc", () => {
  test.each([
    ["images/photo.png", "/notes", "/notes/images/photo.png"],
    ["./photo.png", "/notes/", "/notes/photo.png"],
    [
      "./BLE被动异常检测工作汇报_v5.4_图表/fig1.png",
      "/报告",
      "/报告/BLE被动异常检测工作汇报_v5.4_图表/fig1.png",
    ],
    ["subdir/img.png", "/", "/subdir/img.png"],
    ["assets/./a.png?size=2#frag", "/notes", "/notes/assets/a.png"],
    ["../shared/a.png", "/notes/doc", "/notes/shared/a.png"],
    ["../../../img.png", "/notes", "/img.png"],
    ["./my%20dir/a%20b.png", "/100%20", "/100%20/my dir/a b.png"],
    ["%2E%2E/a%23b%3Fc.png#view", "/notes/doc", "/notes/a#b?c.png"],
    ["bad%ZZ/a%20b.png", "/notes", "/notes/bad%ZZ/a b.png"],
    ["images\\photo.png", "C:\\notes\\note-1", "C:/notes/note-1/images/photo.png"],
    ["..\\..\\img.png", "C:/notes", "C:/img.png"],
    ["./a.png", "C:/", "C:/a.png"],
    ["/tmp/a%20b.png?size=2", undefined, "/tmp/a b.png"],
    ["D:/docs/photo.png#hash", "/notes", "D:/docs/photo.png"],
    ["C:\\docs\\a%20b.png", undefined, "C:/docs/a b.png"],
    ["file:///tmp/a%20b.png?query#hash", undefined, "/tmp/a b.png"],
    ["file://localhost/tmp/a.png", "/notes", "/tmp/a.png"],
    ["file:///C:/my%20dir/a.png", undefined, "C:/my dir/a.png"],
    ["file://D:/bad%/a%20b.png", "/notes", "D:/bad%/a b.png"],
  ])("converts %s relative to %s", (src, base, expected) => {
    const convert = vi.fn((path: string) => "asset://" + path);
    expect(resolveMarkdownImageSrc(src, base, convert)).toBe("asset://" + expected);
    expect(convert).toHaveBeenCalledExactlyOnceWith(expected);
  });

  test.each([
    "http://example.com/a.png",
    "https://example.com/a.png?v=1#hash",
    "//cdn.example.com/a.png",
    "data:image/png;base64,AAAA",
    "blob:https://example.com/abcd",
    "asset://localhost/a.png",
    "tauri://localhost/a.png",
    "mailto:me@example.com",
    "#fragment",
    "Custom+v1.2-test:abc",
  ])("preserves special URLs like %s", (src) => {
    const convert = vi.fn();
    expect(resolveMarkdownImageSrc(src, "/notes", convert)).toBe(src);
    expect(convert).not.toHaveBeenCalled();
  });

  test.each(["images/photo.png", "./photo.png", "..\\a%20b.png?q#hash"])(
    "keeps %s unchanged without a base",
    (src) => {
      const convert = vi.fn();
      expect(resolveMarkdownImageSrc(src, undefined, convert)).toBe(src);
      expect(convert).not.toHaveBeenCalled();
    },
  );

  test.each([undefined, "", " \t\n"])("handles empty sources (%j)", (src) => {
    const convert = vi.fn();
    expect(resolveMarkdownImageSrc(src, "/notes", convert)).toBe("");
    expect(convert).not.toHaveBeenCalled();
  });
});
