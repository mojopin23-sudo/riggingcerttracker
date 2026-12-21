import fs from "node:fs";
import path from "node:path";
import { dataDir } from "@/lib/db";

function isSafeStoredName(storedName: string) {
  if (storedName.length === 0 || storedName.length > 255) return false;
  if (storedName.includes("\0") || storedName.includes("/") || storedName.includes("\\")) return false;
  if (storedName === "." || storedName === "..") return false;
  return path.basename(storedName) === storedName;
}

function isInside(root: string, target: string) {
  const relative = path.relative(root, target);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

/**
 * Resolve a stored upload to a real file inside DATA_DIR/uploads.
 * Returns null when the name escapes that directory, including via a symlink.
 * Returns the candidate path when the name is safe but the file is not on disk yet.
 */
export function resolveStoredUpload(storedName: string) {
  if (!isSafeStoredName(storedName)) return null;
  const root = path.resolve(dataDir(), "uploads");
  const candidate = path.resolve(root, storedName);
  if (!isInside(root, candidate)) return null;
  if (!fs.existsSync(candidate)) return candidate;
  try {
    const realRoot = fs.realpathSync(root);
    const realFile = fs.realpathSync(candidate);
    if (!isInside(realRoot, realFile)) return null;
    return realFile;
  } catch {
    return null;
  }
}

export function safeMime(mime: string) {
  return /^[\w.+-]+\/[\w.+-]+$/.test(mime) ? mime : "application/octet-stream";
}

export function contentDisposition(originalName: string, download: boolean) {
  const cleaned = originalName.replace(/[\r\n"]/g, "").replace(/[\\/]/g, "").trim();
  const filename = cleaned || "certificate";
  const ascii = filename.replace(/[^\x20-\x7E]/g, "_");
  const encoded = encodeURIComponent(filename);
  const kind = download ? "attachment" : "inline";
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
