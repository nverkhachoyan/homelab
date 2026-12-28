/** go2rtc ignores what follows the name, so `a=sendrecv:x` sends as well. */
const SENDS = /^a\s*=\s*send(?:recv|only)/i;
const DOES_NOT_SEND = /^a=(?:recvonly|inactive)$/;

const splitLines = (sdp: string) => sdp.split(/[\r\n]+/).map((line) => line.trim());

/** The lines of each section, the one that names it first. */
function listMedia(lines: string[]): string[][] {
  const starts = lines.flatMap((line, index) => (/^m\s*=/i.test(line) ? [index] : []));
  return starts.map((start, index) => lines.slice(start, starts[index + 1]));
}

/**
 * Whether an SDP offer could send sound or pictures to the camera. Sending is the default in SDP, so
 * every section has to say that it does not, and anything unclear counts as sending.
 */
export function offersToSend(sdp: string): boolean {
  const lines = splitLines(sdp);
  if (lines.some((line) => SENDS.test(line))) return true;
  return listMedia(lines).some(
    ([name, ...attributes]) =>
      !name.startsWith("m=application ") && !attributes.some((line) => DOES_NOT_SEND.test(line)),
  );
}

/**
 * Whether an SDP offer is for talking: sound in both directions and nothing else. go2rtc takes a
 * peer that only sends as a new source of the camera's stream, and never plays it to the camera.
 */
export function offersToTalk(sdp: string): boolean {
  const media = listMedia(splitLines(sdp));
  return (
    media.length > 0 &&
    media.every(([name, ...lines]) => name.startsWith("m=audio ") && lines.includes("a=sendrecv"))
  );
}
