export type Source = "none" | "file" | "mic" | "tone";

/** Hands over the sound it receives in stereo blocks, numbered by their first sample. */
const TAP = `registerProcessor("tap", class extends AudioWorkletProcessor {
  constructor() { super(); this.size = 2048; this.fresh(); }
  fresh() { this.pcm = new Float32Array(this.size * 2); this.n = 0; }
  process([input]) {
    if (!this.n) this.first = currentFrame;
    const left = input[0], right = input[1] || left;
    if (left) { this.pcm.set(left, this.n); this.pcm.set(right, this.size + this.n); }
    this.n += 128;
    if (this.n >= this.size) {
      this.port.postMessage({ pcm: this.pcm, first: this.first }, [this.pcm.buffer]);
      this.fresh();
    }
    return true;
  }
});`;
type SoundListener = (pcm: Float32Array<ArrayBuffer>, first: number) => void;

/** Owns the audio graph. Exactly one source feeds the analyser at a time. */
export class AudioInput {
  source: Source = "none";
  readonly player = new Audio();
  toneHz = 1234;
  tonePlaying = false;
  private ctx?: AudioContext;
  private analyser!: AnalyserNode;
  private fileNode!: MediaElementAudioSourceNode;
  private toneGain!: GainNode;
  private osc!: OscillatorNode;
  /** Everything the plate hears, for a video's sound. */
  private recording!: GainNode;
  private stream!: MediaStreamAudioDestinationNode;
  private tap?: Promise<void>;
  private listener?: SoundListener;
  private mic?: { stream: MediaStream; node: MediaStreamAudioSourceNode };
  private url = "";
  private db!: Float32Array<ArrayBuffer>;
  private wave!: Float32Array<ArrayBuffer>;
  private power!: Float32Array;

  /** Browsers only allow this after a click or key press. */
  private async start() {
    if (!this.ctx) {
      const ctx = (this.ctx = new AudioContext());
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 8192;
      this.analyser.smoothingTimeConstant = 0;
      this.db = new Float32Array(this.analyser.frequencyBinCount);
      this.power = new Float32Array(this.analyser.frequencyBinCount);
      this.wave = new Float32Array(2048);
      this.fileNode = ctx.createMediaElementSource(this.player);
      this.fileNode.connect(this.analyser);
      this.fileNode.connect(ctx.destination);
      this.recording = ctx.createGain();
      this.stream = ctx.createMediaStreamDestination();
      this.recording.connect(this.stream);
      this.fileNode.connect(this.recording);
      this.toneGain = ctx.createGain();
      this.toneGain.gain.value = 0;
      this.toneGain.connect(ctx.destination);
      this.toneGain.connect(this.recording);
      this.osc = ctx.createOscillator();
      this.osc.connect(this.toneGain);
      this.osc.start();
    }
    await this.ctx.resume();
    return this.ctx;
  }

  private release() {
    this.player.pause();
    this.setTone(false);
    this.mic?.node.disconnect();
    this.mic?.stream.getTracks().forEach((t) => t.stop());
    this.mic = undefined;
    this.source = "none";
  }

  async useFile(file: File) {
    this.release();
    await this.start();
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = URL.createObjectURL(file);
    this.player.src = this.url;
    this.source = "file";
    await this.player.play();
  }

  async resumeFile() {
    this.release();
    this.source = "file";
    await this.start();
  }

  async useMic(onEnded: () => void) {
    this.release();
    const ctx = await this.start();
    // Voice-call processing would strip the music out of the signal.
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const node = ctx.createMediaStreamSource(stream);
    // Recording starts a moment after the first sound is noticed; the delay keeps that sound.
    // It also makes up for the time the figure takes to answer the music.
    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.25;
    node.connect(delay).connect(this.recording);
    node.connect(this.analyser); // not to the speakers, which would feed back
    stream.getAudioTracks()[0].onended = onEnded;
    this.mic = { stream, node };
    this.source = "mic";
  }

  async useTone() {
    this.release();
    this.source = "tone";
    await this.start();
  }

  /** Gets ready to record sound. */
  async prepare() {
    const ctx = await this.start();
    this.tap ??= (async () => {
      const url = URL.createObjectURL(new Blob([TAP], { type: "text/javascript" }));
      await ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      const node = new AudioWorkletNode(ctx, "tap", { channelCount: 2, channelCountMode: "explicit" });
      node.port.onmessage = ({ data }) => this.listener?.(data.pcm, data.first);
      this.recording.connect(node).connect(ctx.destination); // silent, but keeps it running
    })();
    await this.tap;
  }

  /** Calls `listener` with the sound being recorded, until given `undefined`. */
  tapSound(listener: SoundListener | undefined) {
    this.listener = listener;
  }

  get soundTrack(): MediaStreamTrack {
    return this.stream.stream.getAudioTracks()[0];
  }

  get sampleRate() {
    return this.ctx!.sampleRate;
  }

  get sampleNow() {
    return Math.round(this.ctx!.currentTime * this.ctx!.sampleRate);
  }

  stop() {
    this.release();
  }

  setTone(on: boolean) {
    this.tonePlaying = on;
    if (this.ctx) this.toneGain.gain.setTargetAtTime(on ? 0.12 : 0, this.ctx.currentTime, 0.02);
  }

  setToneHz(hz: number) {
    this.toneHz = hz;
    if (this.ctx) this.osc.frequency.setTargetAtTime(hz, this.ctx.currentTime, 0.01);
  }

  get binHz() {
    return this.ctx ? this.ctx.sampleRate / this.analyser.fftSize : 5.86;
  }

  /** Power spectrum and loudness of what is playing right now. */
  read(): { power: Float32Array; rms: number } {
    this.analyser.getFloatFrequencyData(this.db);
    this.analyser.getFloatTimeDomainData(this.wave);
    for (let i = 0; i < this.db.length; i++) this.power[i] = 10 ** (this.db[i] / 10);
    let s = 0;
    for (const v of this.wave) s += v * v;
    return { power: this.power, rms: Math.sqrt(s / this.wave.length) };
  }
}
