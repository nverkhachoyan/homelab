import type { Connection } from "../lib/http";

export const signsOutOffline = false;

export function getHubUrl(): string {
  return "";
}

export function getConnection(): Connection {
  return { baseUrl: "", token: null, credentials: "same-origin" };
}

export async function loadSession(): Promise<void> {}

export async function saveHubUrl(_next: string): Promise<void> {}

export async function saveToken(_next: string): Promise<void> {}

export async function clearSession(): Promise<void> {}

export async function savePushPreviewCredential(_snapshotToken: string): Promise<void> {}

export async function clearPushPreviewCredential(): Promise<void> {}
