import {
  AudioSample, AudioSampleSource, BufferTarget, Mp4OutputFormat, Output, VideoSample, VideoSampleSource,
  canEncodeAudio, canEncodeVideo,
} from "mediabunny";
import { toNv12 } from "./color";

export type ToEncoder =
  /** `rate` is the sound's sample rate, or 0 for a silent video. */
  | { type: "init"; width: number; height: number; fps: number; bitrate: number; rate: number }
  | { type: "frame"; frame: VideoFrame; index: number }
  /** Stereo: all of the left channel, then all of the right. */
  | { type: "sound"; pcm: Float32Array<ArrayBuffer> }
  /** After a pause: brings the sound level with the picture, which is `frames` long. */
  | { type: "align"; frames: number }
  | { type: "finish"; frames: number };
export type FromEncoder =
  | { type: "ready" } | { type: "unsupported" } | { type: "taken" } | { type: "error" }
  | { type: "done"; file: ArrayBuffer };

const AUDIO_BITRATE = 192e3;
const post = (m: FromEncoder, transfer: Transferable[] = []) => self.postMessage(m, { transfer });

let output: Output<Mp4OutputFormat, BufferTarget>;
let video: VideoSampleSource;
let audio: AudioSampleSource | undefined;
let context: OffscreenCanvasRenderingContext2D;
let pixels: Uint8Array<ArrayBuffer>;
let width = 0, height = 0, fps = 30, rate = 0;
let written = 0; // video frames
let sounded = 0; // audio samples
let drop = 0;

/** Writes the current picture as every frame up to `end`, so the frame rate never varies. */
async function writeUntil(end: number) {
  for (; written < end; written++) {
    const sample = new VideoSample(pixels, {
      format: "NV12", codedWidth: width, codedHeight: height, timestamp: written / fps, duration: 1 / fps,
      colorSpace: { primaries: "bt709", transfer: "bt709", matrix: "bt709", fullRange: false },
    });
    await video.add(sample);
    sample.close();
  }
}

async function writeSound(pcm: Float32Array<ArrayBuffer>) {
  const length = pcm.length / 2, skip = Math.min(drop, length);
  drop -= skip;
  if (!audio || skip === length) return;
  const data = new Float32Array((length - skip) * 2);
  data.set(pcm.subarray(skip, length));
  data.set(pcm.subarray(length + skip), length - skip);
  const sample = new AudioSample({
    data, format: "f32-planar", numberOfChannels: 2, sampleRate: rate, timestamp: sounded / rate,
  });
  sounded += length - skip;
  await audio.add(sample);
  sample.close();
}

async function handle(m: ToEncoder) {
  switch (m.type) {
    case "init": {
      ({ width, height, fps, rate } = m);
      const able = await canEncodeVideo("avc", { width, height, bitrate: m.bitrate }) &&
        (!rate || await canEncodeAudio("aac", { numberOfChannels: 2, sampleRate: rate, bitrate: AUDIO_BITRATE }));
      if (!able) return post({ type: "unsupported" });
      context = new OffscreenCanvas(width, height).getContext("2d", { alpha: false, willReadFrequently: true })!;
      pixels = new Uint8Array((width * height * 3) / 2);
      output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
      video = new VideoSampleSource({ codec: "avc", bitrate: m.bitrate, keyFrameInterval: 2 });
      output.addVideoTrack(video, { frameRate: fps });
      if (rate) {
        audio = new AudioSampleSource({ codec: "aac", bitrate: AUDIO_BITRATE });
        output.addAudioTrack(audio);
      }
      await output.start();
      return post({ type: "ready" });
    }
    case "frame": {
      // Frames skipped while busy are filled in by holding the previous picture.
      if (written) await writeUntil(m.index);
      context.drawImage(m.frame, 0, 0);
      m.frame.close();
      toNv12(context.getImageData(0, 0, width, height).data, width, height, pixels);
      await writeUntil(m.index + 1);
      return post({ type: "taken" });
    }
    case "sound":
      return writeSound(m.pcm);
    case "align": {
      const missing = Math.round((m.frames * rate) / fps) - sounded;
      if (missing > 0) return writeSound(new Float32Array(missing * 2));
      drop = -missing;
      return;
    }
    case "finish":
      await writeUntil(m.frames);
      await output.finalize();
      post({ type: "done", file: output.target.buffer! }, [output.target.buffer!]);
  }
}

let queue: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<ToEncoder>) => {
  queue = queue.then(() => handle(e.data)).catch((error) => {
    console.error(error);
    post({ type: "error" });
  });
};
