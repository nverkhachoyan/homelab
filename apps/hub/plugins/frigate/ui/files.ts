import { File, Paths } from "expo-file-system";
import { Asset, requestPermissionsAsync } from "expo-media-library";
import { isAvailableAsync, shareAsync } from "expo-sharing";
import { Platform } from "react-native";
import { mediaSource } from "./api";

export type FileType = "video/mp4" | "image/jpeg";

export interface MediaFile {
  /** Below the plugin's address. */
  path: string;
  name: string;
  type: FileType;
}

/** Why something could not be saved, in words for the person who tried. */
export class FileProblem extends Error {}

export const canSave = true;

const UTI: Record<FileType, string> = {
  "video/mp4": "public.mpeg-4",
  "image/jpeg": "public.jpeg",
};

/** The copy is only needed for a moment, and should not stay on the device. */
async function withCopy(
  { path, name }: MediaFile,
  use: (uri: string) => Promise<unknown>,
): Promise<void> {
  const { uri, headers } = mediaSource(path);
  const target = new File(Paths.cache, name);
  try {
    const { uri: copy } = await File.downloadFileAsync(uri, target, { headers, idempotent: true });
    await use(copy);
  } finally {
    if (target.exists) target.delete();
  }
}

export async function canShare(): Promise<boolean> {
  return isAvailableAsync();
}

export async function shareFile(file: MediaFile): Promise<void> {
  await withCopy(file, (uri) => shareAsync(uri, { mimeType: file.type, UTI: UTI[file.type] }));
}

export async function saveFile(file: MediaFile): Promise<string> {
  // Android lets every app add pictures, and would ask for access to all of them.
  if (Platform.OS === "ios") {
    const { granted } = await requestPermissionsAsync(true);
    if (!granted) {
      throw new FileProblem("Allow Homelab Hub to add photos in the settings, then try again.");
    }
  }
  await withCopy(file, (uri) => Asset.create(uri));
  return "Saved to your photos";
}
