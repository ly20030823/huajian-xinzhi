export type FileSrcConverter = (path: string) => string;

const windowsDrive = /^[a-z]:\//i;

export function getParentDirectory(filePath: string | undefined): string | undefined {
  if (!filePath) return undefined;
  const path = filePath.replace(/\\/g, "/");
  const slash = path.lastIndexOf("/");
  if (slash < 0) return undefined;
  if (slash === 0 || (slash === 2 && windowsDrive.test(path))) return path.slice(0, slash + 1);
  return path.slice(0, slash);
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function normalizePath(path: string): string {
  const root = path.match(/^(?:[a-z]:\/|\/\/?)/i)?.[0] ?? "";
  const parts: string[] = [];
  for (const part of path.slice(root.length).split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (parts.length && parts[parts.length - 1] !== "..") {
        parts.pop();
        continue;
      }
      if (root) continue;
    }
    parts.push(part);
  }
  return root + parts.join("/");
}

export function resolveMarkdownImageSrc(
  src: string | undefined,
  imageBaseDir: string | undefined,
  convertFileSrc: FileSrcConverter,
): string {
  if (!src?.trim()) return "";
  if (src.startsWith("//") || src.startsWith("#")) return src;

  const isFileUrl = /^file:\/\//i.test(src);
  if (!isFileUrl && !/^[a-z]:[\\/]/i.test(src) && /^[a-z][a-z\d+.-]*:/i.test(src)) {
    return src;
  }

  let path = src.split(/[?#]/, 1)[0].replace(/\\/g, "/");
  if (isFileUrl) path = path.slice("file://".length).replace(/^localhost\//i, "/");
  path = path.split("/").map(decodeSegment).join("/").replace(/\\/g, "/");
  if (isFileUrl) path = path.replace(/^\/(?=[a-z]:\/)/i, "");

  if (!isFileUrl && !path.startsWith("/") && !windowsDrive.test(path)) {
    if (!imageBaseDir) return src;
    // The base is a native filesystem path, not a percent-encoded Markdown URL.
    path = imageBaseDir.replace(/\\/g, "/").replace(/\/+$/, "") + "/" + path;
  }
  return convertFileSrc(normalizePath(path));
}
