import { mediaSource } from "./api";
import type { FileType, MediaFile } from "./files";

export type { FileType, MediaFile };

export class FileProblem extends Error {}

export const canSave = true;

async function fetchFile({ path, name, type }: MediaFile): Promise<globalThis.File> {
  const response = await fetch(mediaSource(path).uri, { credentials: "include" });
  if (!response.ok) throw new FileProblem("The camera does not have this any more.");
  return new globalThis.File([await response.blob()], name, { type });
}

export async function canShare(): Promise<boolean> {
  const probe = new globalThis.File([], "clip.mp4", { type: "video/mp4" });
  return navigator.canShare?.({ files: [probe] }) ?? false;
}

export async function shareFile(file: MediaFile): Promise<void> {
  try {
    await navigator.share({ files: [await fetchFile(file)] });
  } catch (err) {
    if (!(err instanceof DOMException && err.name === "AbortError")) throw err;
  }
}

export async function saveFile({ path, name }: MediaFile): Promise<string> {
  const link = document.createElement("a");
  link.href = mediaSource(path).uri;
  link.download = name;
  link.click();
  return "Download started";
}
