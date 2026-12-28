import path from "node:path";

/**
 * Makes every URI in an HLS playlist relative to the playlist, so that players keep fetching
 * through the hub. `root` is the upstream folder that the hub's route stands for.
 */
export function rewritePlaylist(playlist: string, source: URL, root: string): string {
  const folder = path.posix.dirname(source.pathname);
  const rewrite = (uri: string) => {
    const target = URL.parse(uri, source.href);
    if (!target || !/^https?:$/.test(target.protocol) || !target.pathname.startsWith(root)) {
      throw new Error("Frigate sent a playlist that leads elsewhere");
    }
    return path.posix.relative(folder, target.pathname) + target.search;
  };
  return playlist
    .split(/\r?\n/)
    .map((line) => {
      if (!line.trim()) return line;
      if (!line.startsWith("#")) return rewrite(line.trim());
      return line.replace(/\bURI="([^"]*)"/g, (_, uri: string) => `URI="${rewrite(uri)}"`);
    })
    .join("\n");
}
