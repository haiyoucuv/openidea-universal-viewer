/**
 * Converts SubRip (.srt) text to WebVTT (.vtt) so HTMLVideoElement `<track>` can render it natively.
 */
export function srtToVtt(text: string): string {
  const cleaned = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (/^WEBVTT\b/i.test(cleaned)) {
    return cleaned + "\n";
  }
  const converted = cleaned
    .split(/\n{2,}/)
    .map((block) => {
      const lines = block.split("\n");
      // Drop leading numeric cue index if present
      if (lines.length >= 2 && /^\d+$/.test(lines[0].trim())) {
        lines.shift();
      }
      if (lines[0]) {
        lines[0] = lines[0].replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
      }
      return lines.join("\n");
    })
    .join("\n\n");
  return `WEBVTT\n\n${converted}\n`;
}

export function createSubtitleBlobUrl(rawText: string): string {
  const vtt = srtToVtt(rawText);
  return URL.createObjectURL(new Blob([vtt], { type: "text/vtt;charset=utf-8" }));
}
