import type { AudioInput } from "./audio";
import type { FromEncoder, ToEncoder } from "./encoder.worker";
import EncoderWorker from "./encoder.worker?worker";
import { platePlacement, type Settings } from "./settings";

const LONGEST = 1920;
const FPS = 30;
const BITRATE = 14e6;

/** Video size: the saved image's shape, no longer than 1920 px. Encoders need even numbers. */
export function videoSettings(s: Settings): Settings {
  const k = Math.min(1, LONGEST / Math.max(s.imageWidth, s.imageHeight));
  const even = (v: number) => 2 * Math.round((v * k) / 2);
  return { ...s, imageWidth: even(s.imageWidth), imageHeight: even(s.imageHeight) };
}

type Done = (video: Blob, extension: string) => void;

/** Draws the plate framed like a saved image. Nothing is recorded until `resume`. */
export abstract class Recorder {
  /** Side of the plate in the video, in pixels. */
  readonly side: number;
  protected readonly frame = document.createElement("canvas");
  protected running = false;
  private readonly to: CanvasRenderingContext2D;
  private readonly x: number;
  private readonly y: number;
  private recorded = 0;
  private since = 0;

  constructor(s: Settings) {
    ({ side: this.side, x: this.x, y: this.y } = platePlacement(s));
    this.frame.width = s.imageWidth;
    this.frame.height = s.imageHeight;
    this.to = this.frame.getContext("2d", { alpha: false })!;
  }

  get seconds() {
    return (this.recorded + (this.running ? performance.now() - this.since : 0)) / 1000;
  }

  resume() {
    if (this.running) return;
    this.since = performance.now();
    this.running = true;
    this.onResume();
  }

  /** Leaves out what happens until `resume`. */
  pause() {
    if (!this.running) return;
    this.recorded += performance.now() - this.since;
    this.running = false;
    this.onPause();
  }

  /** Call on every screen refresh. */
  draw(plate: HTMLCanvasElement, background: string) {
    if (!this.running || !this.due()) return;
    this.to.fillStyle = background;
    this.to.fillRect(0, 0, this.frame.width, this.frame.height);
    this.to.drawImage(plate, this.x, this.y, this.side, this.side);
    this.onFrame();
  }

  /** Finishes and hands over the video. */
  abstract stop(): void;
  /** Throws the recording away. */
  abstract cancel(): void;
  protected abstract due(): boolean;
  protected onFrame() {}
  protected onResume() {}
  protected onPause() {}
}

/**
 * Encodes the frames itself, for an even frame rate, standard color and a predictable size.
 * Safari's own recorder gives none of those.
 */
class EncodingRecorder extends Recorder {
  private next = 0;
  private waiting = 0;
  private startSample = 0;

  constructor(s: Settings, private readonly worker: Worker, private readonly audio: AudioInput | undefined, done: Done) {
    super(s);
    worker.onmessage = (e: MessageEvent<FromEncoder>) => {
      const m = e.data;
      if (m.type === "taken") this.waiting--;
      else if (m.type === "done" || m.type === "error") {
        this.audio?.tapSound(undefined);
        worker.terminate();
        done(new Blob(m.type === "done" ? [m.file] : [], { type: "video/mp4" }), "mp4");
      }
    };
    audio?.tapSound((pcm, first) => {
      if (!this.running) return;
      const length = pcm.length / 2, skip = Math.min(length, Math.max(0, this.startSample - first));
      if (skip === length) return;
      const kept = new Float32Array((length - skip) * 2);
      kept.set(pcm.subarray(skip, length));
      kept.set(pcm.subarray(length + skip), length - skip);
      this.send({ type: "sound", pcm: kept }, [kept.buffer]);
    });
  }

  private send(m: ToEncoder, transfer: Transferable[] = []) {
    this.worker.postMessage(m, transfer);
  }

  private get index() {
    // The margin keeps screen refreshes that arrive a hair early from slipping a frame.
    return Math.floor(this.seconds * FPS + 0.2);
  }

  protected due() {
    return this.index >= this.next && this.waiting < 6;
  }

  protected onFrame() {
    const index = this.index;
    const frame = new VideoFrame(this.frame, { timestamp: Math.round((index * 1e6) / FPS) });
    this.send({ type: "frame", frame, index }, [frame]);
    this.waiting++;
    this.next = index + 1;
  }

  protected onResume() {
    if (this.audio) {
      this.startSample = this.audio.sampleNow;
      if (this.next) this.send({ type: "align", frames: Math.round(this.seconds * FPS) });
    }
  }

  stop() {
    this.pause();
    this.audio?.tapSound(undefined);
    this.send({ type: "finish", frames: this.next && Math.max(this.next, Math.round(this.seconds * FPS)) });
  }

  cancel() {
    this.audio?.tapSound(undefined);
    this.worker.terminate();
  }
}

// MP4 plays nearly everywhere; browsers that can't write it get WebM.
const FORMATS = [
  "video/mp4;codecs=avc1.640033,mp4a.40.2",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm",
];

/** For browsers that can't encode H.264 and AAC directly. */
class BuiltInRecorder extends Recorder {
  private readonly media: MediaRecorder;
  private cancelled = false;
  private nextFrame = 0;

  constructor(s: Settings, sound: MediaStreamTrack | undefined, done: Done) {
    super(s);
    const stream = this.frame.captureStream(FPS);
    if (sound) stream.addTrack(sound);
    const mimeType = FORMATS.find((f) => MediaRecorder.isTypeSupported(f));
    this.media = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: BITRATE, audioBitsPerSecond: 192e3 });
    const parts: Blob[] = [];
    this.media.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    this.media.onstop = () => {
      stream.getVideoTracks().forEach((t) => t.stop()); // the sound track is shared, so it stays live
      if (this.cancelled) return;
      const type = this.media.mimeType.split(";")[0];
      done(new Blob(parts, { type }), type === "video/mp4" ? "mp4" : "webm");
    };
  }

  protected due() {
    const now = performance.now(), gap = 1000 / FPS;
    if (now < this.nextFrame - gap / 4) return false;
    this.nextFrame = Math.max(this.nextFrame + gap, now);
    return true;
  }

  // Never start and pause at once: Chrome then writes an MP4 header without a sound track,
  // and the file is unreadable.
  protected onResume() {
    if (this.media.state === "inactive") this.media.start(1000);
    else this.media.resume();
  }

  protected onPause() {
    this.media.pause();
  }

  stop() {
    this.running = false;
    if (this.media.state !== "inactive") this.media.stop();
  }

  cancel() {
    this.cancelled = true;
    this.stop();
  }
}

export async function createRecorder(settings: Settings, audio: AudioInput, done: Done): Promise<Recorder> {
  const s = videoSettings(settings), sound = settings.videoSound;
  if (sound) await audio.prepare();
  if ("VideoEncoder" in window && "OffscreenCanvas" in window && (!sound || "AudioEncoder" in window)) {
    const worker = new EncoderWorker();
    const ready = await new Promise<boolean>((resolve) => {
      worker.onmessage = (e: MessageEvent<FromEncoder>) => resolve(e.data.type === "ready");
      worker.onerror = () => resolve(false);
      const init: ToEncoder = {
        type: "init", width: s.imageWidth, height: s.imageHeight, fps: FPS, bitrate: BITRATE,
        rate: sound ? audio.sampleRate : 0,
      };
      worker.postMessage(init);
    });
    if (ready) return new EncodingRecorder(s, worker, sound ? audio : undefined, done);
    worker.terminate();
  }
  return new BuiltInRecorder(s, sound ? audio.soundTrack : undefined, done);
}
