/** Seek the video and resolve once the frame is decoded ("seeked"), with a
 * timeout so a withheld event (target already current) can't hang the caller.
 * A caller that must not read a stale frame checks video.seeking after. */
export function seekTo(
  video: HTMLVideoElement,
  seconds: number,
  timeoutMs = 600,
): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener("seeked", done);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    video.addEventListener("seeked", done);
    try {
      video.currentTime = seconds;
    } catch {
      done();
    }
  });
}
