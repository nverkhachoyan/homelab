import assert from "node:assert/strict";
import { test } from "node:test";
import { rewritePlaylist } from "./playlist.js";

const SOURCE = new URL("https://frigate.test/base/vod/doorbell/start/1/end/2/master.m3u8");
const ROOT = "/base/vod/doorbell/";

test("every kind of URI becomes relative to the playlist", () => {
  const playlist = [
    "#EXTM3U",
    '#EXT-X-MAP:URI="/base/vod/doorbell/start/1/end/2/init-v1.mp4"',
    "#EXTINF:10.0,",
    "seg-1-v1.m4s?a=1",
    "https://frigate.test/base/vod/doorbell/start/1/end/2/seg-2-v1.m4s",
    "../../../start/3/end/4/seg-3-v1.m4s",
    "",
    "#EXT-X-ENDLIST",
  ].join("\r\n");
  assert.deepEqual(rewritePlaylist(playlist, SOURCE, ROOT).split("\n"), [
    "#EXTM3U",
    '#EXT-X-MAP:URI="init-v1.mp4"',
    "#EXTINF:10.0,",
    "seg-1-v1.m4s?a=1",
    "seg-2-v1.m4s",
    "../../../start/3/end/4/seg-3-v1.m4s",
    "",
    "#EXT-X-ENDLIST",
  ]);
});

test("playlists that lead outside the camera are refused", () => {
  for (const uri of ["/api/config", "../../../../../garage/seg.m4s", "data:text/plain,x"]) {
    assert.throws(() => rewritePlaylist(uri, SOURCE, ROOT), /leads elsewhere/);
    assert.throws(() => rewritePlaylist(`#EXT-X-KEY:URI="${uri}"`, SOURCE, ROOT));
  }
});
