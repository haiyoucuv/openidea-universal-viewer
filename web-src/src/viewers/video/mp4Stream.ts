import { createFile, type ISOFile, type Movie, type MP4BoxBuffer, type Track } from "mp4box";
import { OPENIDEA_RANGE_MAX } from "@/core/bridge";
import type { RandomAccessSource } from "@/core/types";

export interface StreamStats {
  bytesRead: number;
  totalBytes: number;
  width: number;
  height: number;
  duration: number;
  videoCodec?: string;
  audioCodec?: string;
  fps?: number;
  bitrateKbps?: number;
  audioSampleRate?: number;
  audioChannels?: number;
  brands?: string[];
}

interface TopBox {
  type: string;
  offset: number;
  size: number;
  header: Uint8Array;
}

interface TrackBufferState {
  id: number;
  sb: SourceBuffer;
  queue: ArrayBuffer[];
  flushing: boolean;
  drainResolvers: Array<() => void>;
}

const FIRST_CHUNK_BYTES = 512 * 1024;
const STREAM_CHUNK_BYTES = OPENIDEA_RANGE_MAX; // 1 MiB (OpenIDEA's per-call cap)
const TARGET_LOOKAHEAD_SEC = 16;
const MAX_MOOV_BYTES = 32 * 1024 * 1024;

function toMp4BoxBuffer(bytes: Uint8Array, fileStart: number): MP4BoxBuffer {
  const ab =
    bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
      ? (bytes.buffer as ArrayBuffer)
      : bytes.slice().buffer;
  const mb = ab as MP4BoxBuffer;
  mb.fileStart = fileStart;
  return mb;
}

/**
 * Walks top-level MP4/MOV boxes by reading only 16-byte headers so we can jump straight
 * past multi-gigabyte `mdat` payloads and locate `ftyp` + `moov` in 1-2 range reads.
 */
async function scanTopBoxes(source: RandomAccessSource): Promise<TopBox[]> {
  const boxes: TopBox[] = [];
  let offset = 0;
  let guard = 0;

  while (offset + 8 <= source.size && guard++ < 64) {
    const hdr = await source.readRange(offset, Math.min(16, source.size - offset));
    if (hdr.byteLength < 8) break;
    const view = new DataView(hdr.buffer, hdr.byteOffset, hdr.byteLength);
    let size = view.getUint32(0, false);
    const type = String.fromCharCode(hdr[4], hdr[5], hdr[6], hdr[7]);

    if (size === 1) {
      if (hdr.byteLength < 16) break;
      const hi = view.getUint32(8, false);
      const lo = view.getUint32(12, false);
      size = hi * 2 ** 32 + lo;
    } else if (size === 0) {
      size = source.size - offset;
    }

    if (size < 8 || offset + size > source.size + 16) break;
    const clampedSize = Math.min(size, source.size - offset);
    boxes.push({ type, offset, size: clampedSize, header: hdr });
    offset += clampedSize;

    // Once we have seen moov we have every top-level box needed to bootstrap playback
    if (type === "moov") {
      break;
    }
  }

  return boxes;
}

function getBufferedAhead(ranges: TimeRanges, time: number): number {
  for (let i = 0; i < ranges.length; i++) {
    const start = ranges.start(i);
    const end = ranges.end(i);
    if (time >= start - 0.35 && time <= end + 0.05) {
      return Math.max(0, end - time);
    }
  }
  return 0;
}

function isTimeBuffered(ranges: TimeRanges, time: number): boolean {
  for (let i = 0; i < ranges.length; i++) {
    if (time >= ranges.start(i) - 0.15 && time <= ranges.end(i) - 0.1) {
      return true;
    }
  }
  return false;
}

export class Mp4StreamController {
  private readonly videoEl: HTMLVideoElement;
  private readonly source: RandomAccessSource;
  private readonly onStats?: (stats: StreamStats) => void;

  private mediaSource: MediaSource | null = null;
  private objectUrl: string | null = null;
  private mp4: ISOFile | null = null;
  private tracks = new Map<number, TrackBufferState>();

  private disposed = false;
  private pumping = false;
  private seekGen = 0;
  private readOffset = 0;
  private bytesRead = 0;
  private firstDataChunk = true;
  private movieInfo: Movie | null = null;

  constructor(
    videoEl: HTMLVideoElement,
    source: RandomAccessSource,
    onStats?: (stats: StreamStats) => void
  ) {
    this.videoEl = videoEl;
    this.source = source;
    this.onStats = onStats;
  }

  async start(): Promise<void> {
    if (typeof MediaSource === "undefined") {
      throw new Error("MediaSource API unavailable");
    }

    const boxes = await scanTopBoxes(this.source);
    const moov = boxes.find((b) => b.type === "moov");
    if (!moov || moov.size > MAX_MOOV_BYTES) {
      throw new Error("MP4 moov box not found or exceeds streaming cap");
    }

    const ms = new MediaSource();
    this.mediaSource = ms;
    this.objectUrl = URL.createObjectURL(ms);

    const sourceOpenPromise = new Promise<void>((resolve, reject) => {
      const onOpen = () => {
        ms.removeEventListener("sourceopen", onOpen);
        resolve();
      };
      const onErr = () => {
        ms.removeEventListener("sourceopen", onOpen);
        reject(new Error("MediaSource failed to open"));
      };
      ms.addEventListener("sourceopen", onOpen, { once: true });
      this.videoEl.addEventListener("error", onErr, { once: true });
    });

    this.videoEl.src = this.objectUrl;
    await sourceOpenPromise;
    if (this.disposed) return;

    const mp4 = createFile();
    this.mp4 = mp4;

    const readyPromise = new Promise<Movie>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error("MP4 moov parse timeout")), 6000);
      mp4.onReady = (info) => {
        window.clearTimeout(timer);
        resolve(info);
      };
      mp4.onError = (mod, msg) => {
        window.clearTimeout(timer);
        reject(new Error(`MP4Box (${mod}): ${msg}`));
      };
    });

    // Feed all top-level boxes up to moov, sending ONLY the 16-byte header for mdat
    // so mp4box skips multi-GB mdat payloads immediately and fires onReady after ~moov bytes.
    for (const box of boxes) {
      if (box.type === "mdat") {
        const hdrSlice = box.header.subarray(0, Math.min(box.header.byteLength, box.size));
        mp4.appendBuffer(toMp4BoxBuffer(hdrSlice, box.offset));
      } else if (box.size <= box.header.byteLength) {
        mp4.appendBuffer(toMp4BoxBuffer(box.header.subarray(0, box.size), box.offset));
      } else {
        const boxBytes = await this.readTracked(box.offset, box.size);
        mp4.appendBuffer(toMp4BoxBuffer(boxBytes, box.offset));
      }
      if (box.type === "moov") break;
    }

    const info = await readyPromise;
    if (this.disposed) return;
    this.movieInfo = info;

    if (info.isFragmented) {
      throw new Error("Pre-fragmented MP4 uses fallback loader");
    }

    const selected: Array<{ track: Track; mime: string }> = [];
    const primaryVideo = info.videoTracks[0];
    const primaryAudio = info.audioTracks[0];

    if (primaryVideo) {
      const mime = `video/mp4; codecs="${primaryVideo.codec}"`;
      if (!MediaSource.isTypeSupported(mime)) {
        throw new Error(`Unsupported MSE video codec: ${mime}`);
      }
      selected.push({ track: primaryVideo, mime });
    }
    if (primaryAudio) {
      const mime = `audio/mp4; codecs="${primaryAudio.codec}"`;
      if (!MediaSource.isTypeSupported(mime)) {
        throw new Error(`Unsupported MSE audio codec: ${mime}`);
      }
      selected.push({ track: primaryAudio, mime });
    }
    if (selected.length === 0) {
      throw new Error("No playable tracks found in MP4");
    }

    if (info.timescale > 0 && info.duration > 0) {
      const dur = info.duration / info.timescale;
      if (Number.isFinite(dur) && dur > 0 && ms.readyState === "open") {
        ms.duration = dur;
      }
    }

    for (const { track, mime } of selected) {
      const sb = ms.addSourceBuffer(mime);
      const state: TrackBufferState = {
        id: track.id,
        sb,
        queue: [],
        flushing: false,
        drainResolvers: [],
      };
      this.tracks.set(track.id, state);
      sb.addEventListener("updateend", () => this.onBufferUpdateEnd(state));

      mp4.setSegmentOptions(track.id, state, {
        nbSamples: 45,
        rapAlignement: true,
        normalizeAudioSampleEntriesForMSE: true,
      });
    }

    mp4.onSegment = (id, _user, buffer, nextSample) => {
      if (this.disposed) return;
      const state = this.tracks.get(id);
      if (state) this.enqueueSegment(state, buffer);
      mp4.releaseUsedSamples(id, nextSample);
    };

    const initSegs = mp4.initializeSegmentation("per-track");
    for (const seg of initSegs) {
      const state = this.tracks.get(seg.id);
      if (state) this.enqueueSegment(state, seg.buffer);
    }
    await this.waitAllDrained();
    if (this.disposed) return;

    mp4.start();

    const startPos = mp4.seek(0, true);
    this.readOffset = Math.max(0, startPos.offset);
    this.firstDataChunk = true;

    this.videoEl.addEventListener("timeupdate", this.handleTimeUpdate);
    this.videoEl.addEventListener("waiting", this.handleTimeUpdate);
    this.videoEl.addEventListener("seeking", this.handleSeeking);

    this.emitStats();
    // Kick off initial buffer fill (non-blocking once first frames arrive)
    void this.pump(this.seekGen);
  }

  private async readTracked(offset: number, length: number): Promise<Uint8Array> {
    const data = await this.source.readRange(offset, length);
    this.bytesRead += data.byteLength;
    this.emitStats();
    return data;
  }

  private emitStats(): void {
    if (!this.onStats) return;
    const v = this.movieInfo?.videoTracks[0];
    const a = this.movieInfo?.audioTracks[0];
    const dur =
      this.movieInfo && this.movieInfo.timescale > 0
        ? this.movieInfo.duration / this.movieInfo.timescale
        : 0;
    const vDur = v && v.timescale > 0 ? v.duration / v.timescale : dur;
    const fps = v && v.nb_samples > 0 && vDur > 0 ? +(v.nb_samples / vDur).toFixed(2) : undefined;
    const bitrateKbps = dur > 0 ? Math.round((this.source.size * 8) / dur / 1000) : undefined;

    this.onStats({
      bytesRead: Math.min(this.bytesRead, this.source.size),
      totalBytes: this.source.size,
      width: v?.video?.width ?? v?.track_width ?? this.videoEl.videoWidth ?? 0,
      height: v?.video?.height ?? v?.track_height ?? this.videoEl.videoHeight ?? 0,
      duration: dur,
      videoCodec: v?.codec,
      audioCodec: a?.codec,
      fps,
      bitrateKbps,
      audioSampleRate: a?.audio?.sample_rate,
      audioChannels: a?.audio?.channel_count,
      brands: this.movieInfo?.brands,
    });
  }

  private enqueueSegment(state: TrackBufferState, buffer: ArrayBuffer): void {
    state.queue.push(buffer);
    this.flushTrackQueue(state);
  }

  private flushTrackQueue(state: TrackBufferState): void {
    if (this.disposed || state.flushing || state.sb.updating || state.queue.length === 0) {
      if (!state.sb.updating && state.queue.length === 0) {
        this.resolveDrains(state);
      }
      return;
    }

    const next = state.queue[0];
    state.flushing = true;
    try {
      state.sb.appendBuffer(next);
      state.queue.shift();
    } catch (err) {
      state.flushing = false;
      if (err instanceof DOMException && err.name === "QuotaExceededError") {
        this.evictOldRanges(state);
      } else {
        // Drop malformed/stale chunk if SourceBuffer was detached
        state.queue.shift();
        this.resolveDrains(state);
      }
    }
  }

  private evictOldRanges(state: TrackBufferState): void {
    if (state.sb.updating || state.sb.buffered.length === 0) return;
    const now = this.videoEl.currentTime;
    const start = state.sb.buffered.start(0);
    const removeEnd = Math.max(start, now - 12);
    if (removeEnd > start + 1) {
      try {
        state.sb.remove(start, removeEnd);
        return;
      } catch {
        // ignore
      }
    }
    // Otherwise trim far-future buffer
    const lastIdx = state.sb.buffered.length - 1;
    const end = state.sb.buffered.end(lastIdx);
    const futureStart = Math.max(now + 20, state.sb.buffered.start(lastIdx));
    if (end > futureStart + 1) {
      try {
        state.sb.remove(futureStart, end);
      } catch {
        // ignore
      }
    }
  }

  private onBufferUpdateEnd(state: TrackBufferState): void {
    state.flushing = false;
    if (this.disposed) {
      this.resolveDrains(state);
      return;
    }
    if (state.queue.length > 0) {
      this.flushTrackQueue(state);
    } else {
      this.resolveDrains(state);
    }
  }

  private resolveDrains(state: TrackBufferState): void {
    const list = state.drainResolvers.splice(0, state.drainResolvers.length);
    for (const r of list) r();
  }

  private waitTrackDrained(state: TrackBufferState): Promise<void> {
    if (!state.sb.updating && state.queue.length === 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      state.drainResolvers.push(resolve);
    });
  }

  private async waitAllDrained(): Promise<void> {
    await Promise.all(Array.from(this.tracks.values(), (s) => this.waitTrackDrained(s)));
  }

  private getMinBufferedAhead(): number {
    if (this.tracks.size === 0) return 0;
    const t = this.videoEl.currentTime;
    let minAhead = Infinity;
    for (const s of this.tracks.values()) {
      minAhead = Math.min(minAhead, getBufferedAhead(s.sb.buffered, t));
    }
    return Number.isFinite(minAhead) ? minAhead : 0;
  }

  private isTimeFullyBuffered(time: number): boolean {
    if (this.tracks.size === 0) return false;
    for (const s of this.tracks.values()) {
      if (!isTimeBuffered(s.sb.buffered, time)) return false;
    }
    return true;
  }

  private handleTimeUpdate = (): void => {
    if (this.disposed || this.pumping) return;
    if (this.readOffset < this.source.size && this.getMinBufferedAhead() < TARGET_LOOKAHEAD_SEC * 0.6) {
      void this.pump(this.seekGen);
    }
  };

  private handleSeeking = (): void => {
    if (this.disposed || !this.mp4) return;
    const target = this.videoEl.currentTime;
    if (this.isTimeFullyBuffered(target)) return;

    const nextGen = ++this.seekGen;
    void this.performSeek(target, nextGen);
  };

  private async performSeek(targetTime: number, gen: number): Promise<void> {
    if (this.disposed || !this.mp4 || gen !== this.seekGen) return;

    // Clear queued segments and wait for any active SourceBuffer op to finish
    for (const state of this.tracks.values()) {
      state.queue.length = 0;
    }
    await this.waitAllDrained();
    if (this.disposed || !this.mp4 || gen !== this.seekGen) return;

    const seekRes = this.mp4.seek(targetTime, true);
    this.readOffset = Math.max(0, seekRes.offset);
    this.firstDataChunk = true;
    await this.pump(gen);
  }

  private async pump(gen: number): Promise<void> {
    if (this.pumping || this.disposed || !this.mp4) return;
    this.pumping = true;

    try {
      while (!this.disposed && gen === this.seekGen && this.readOffset < this.source.size) {
        if (this.getMinBufferedAhead() >= TARGET_LOOKAHEAD_SEC) {
          break;
        }

        const chunkLen = Math.min(
          this.firstDataChunk ? FIRST_CHUNK_BYTES : STREAM_CHUNK_BYTES,
          this.source.size - this.readOffset
        );
        this.firstDataChunk = false;

        const data = await this.readTracked(this.readOffset, chunkLen);
        if (this.disposed || gen !== this.seekGen || data.byteLength === 0) break;

        const nextPos = this.mp4.appendBuffer(toMp4BoxBuffer(data, this.readOffset));
        if (typeof nextPos === "number" && nextPos > this.readOffset) {
          this.readOffset = nextPos;
        } else {
          this.readOffset += data.byteLength;
        }

        await this.waitAllDrained();
      }

      if (!this.disposed && gen === this.seekGen && this.readOffset >= this.source.size) {
        this.mp4.flush();
        await this.waitAllDrained();
        if (
          !this.disposed &&
          gen === this.seekGen &&
          this.mediaSource &&
          this.mediaSource.readyState === "open"
        ) {
          try {
            this.mediaSource.endOfStream();
          } catch {
            // ignore if already ended or buffer updating
          }
        }
      }
    } finally {
      this.pumping = false;
      // If a seek arrived while we were winding down, trigger pump for the latest generation
      if (!this.disposed && gen !== this.seekGen && this.readOffset < this.source.size) {
        void this.pump(this.seekGen);
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    this.seekGen++;
    this.videoEl.removeEventListener("timeupdate", this.handleTimeUpdate);
    this.videoEl.removeEventListener("waiting", this.handleTimeUpdate);
    this.videoEl.removeEventListener("seeking", this.handleSeeking);

    for (const state of this.tracks.values()) {
      state.queue.length = 0;
      this.resolveDrains(state);
    }
    this.tracks.clear();

    try {
      this.mp4?.stop();
    } catch {
      // ignore
    }
    this.mp4 = null;

    if (this.mediaSource && this.mediaSource.readyState === "open") {
      try {
        this.mediaSource.endOfStream();
      } catch {
        // ignore
      }
    }
    this.mediaSource = null;

    this.videoEl.removeAttribute("src");
    this.videoEl.load();
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
  }
}
