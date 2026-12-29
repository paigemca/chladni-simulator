import "@fontsource/im-fell-dw-pica/400.css";
import "@fontsource/alegreya-sans/400.css";
import "@fontsource/alegreya-sans/500.css";
import "@fontsource/alegreya-sans/700.css";
import "./style.css";
import { AudioInput, type Source } from "./audio";
import { Excitation } from "./excitation";
import { MusicGate } from "./gate";
import { MicLevel } from "./miclevel";
import type { Modes } from "./physics/plate";
import { MATERIALS, PlateResponse } from "./physics/response";
import PlateWorker from "./physics/worker?worker";
import { createRecorder, type Recorder } from "./recorder";
import { Sand, type Rgb } from "./sand";
import { DRIVES, IMAGE_SIZES, LIMITS, PRESETS, embedded, link, load, platePlacement, save } from "./settings";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => $<HTMLInputElement>(id);
const button = (id: string) => $<HTMLButtonElement>(id);

const settings = load();
const audio = new AudioInput();
const status = $("status");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

document.documentElement.classList.toggle("embedded", embedded);

let plate: PlateResponse | undefined;
let excitation: Excitation | undefined;
let songName = "";
let notice = "";
let previewHz = 0;
let micLevel = new MicLevel();

// Color

const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;
const luminance = (hex: string) => {
  const [r, g, b] = rgb(hex).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

function applyColors() {
  const { background, sand } = settings;
  input("background").value = background;
  input("sand").value = sand;
  // The page wears the chosen colors, unless they would make its text unreadable.
  const ink = contrast(background, sand) >= 4.5 ? sand
    : contrast(background, "#ffffff") > contrast(background, "#000000") ? "#ffffff" : "#000000";
  document.documentElement.style.setProperty("--bg", background);
  document.documentElement.style.setProperty("--ink", ink);
}

// Sand and plate

let sand: Sand;
try {
  sand = new Sand($<HTMLCanvasElement>("plate"));
} catch (e) {
  status.textContent = "This page needs WebGL2 to draw the sand. Try a current version of Chrome, Safari or Firefox.";
  throw e;
}

const solved = new Map<number, Promise<Modes>>();
function solve(nu: number): Promise<Modes> {
  let p = solved.get(nu);
  if (!p) {
    p = new Promise<Modes>((resolve, reject) => {
      const worker = new PlateWorker();
      worker.onmessage = (e: MessageEvent<Modes>) => { resolve(e.data); worker.terminate(); };
      worker.onerror = reject;
      worker.postMessage(nu);
    });
    solved.set(nu, p);
  }
  return p;
}

let plateRequest = 0;
async function updatePlate() {
  const request = ++plateRequest;
  const material = MATERIALS[settings.material];
  const modes = await solve(material.nu);
  if (request !== plateRequest) return;
  plate = new PlateResponse(modes, {
    material, side: settings.side / 100, thickness: settings.thickness / 1000, drive: DRIVES[settings.drive].at,
  });
  if (excitation) excitation.setPlate(plate, audio.binHz);
  else excitation = new Excitation(plate, audio.binHz);
  previewHz = plate.resonances[Math.min(11, plate.resonances.length - 1)];
  $("range").textContent =
    `Figures start near ${Math.round(plate.resonances[0])} Hz. Sound above ${Math.round(plate.maxHz).toLocaleString()} Hz is ignored.`;
  setTone(audio.toneHz);
  if (reducedMotion && audio.source === "none") settle();
}

/** Shows a finished figure without animating its formation. */
function settle() {
  if (!excitation) return;
  excitation.tone(previewHz, 10);
  sand.setField(excitation.field);
  sand.step(1500, settings.sensitivity);
}

// Controls

function bindRange(id: "grains" | "sensitivity" | "side" | "thickness" | "margin", show: (v: number) => string, changed?: () => void) {
  const el = input(id), out = el.parentElement!.querySelector("output")!;
  [el.min, el.max] = LIMITS[id].map(String);
  el.value = String(settings[id]);
  out.textContent = show(settings[id]);
  el.addEventListener("input", () => {
    settings[id] = Number(el.value);
    out.textContent = show(settings[id]);
    save(settings);
    changed?.();
  });
}
function bindSelect(id: "material" | "drive", options: Record<string, { name: string }>) {
  const el = $<HTMLSelectElement>(id);
  for (const [value, { name }] of Object.entries(options)) el.add(new Option(name, value));
  el.value = settings[id];
  el.addEventListener("change", () => {
    settings[id] = el.value;
    save(settings);
    void updatePlate();
  });
}

const scatter = () => {
  sand.scatter(settings.grains * 1000);
  if (reducedMotion && audio.source === "none") settle();
};
bindRange("sensitivity", (v) => v.toFixed(1));
bindRange("grains", (v) => `${v},000`, scatter);
bindRange("side", (v) => `${v} cm`, () => void updatePlate());
bindRange("thickness", (v) => `${v.toFixed(1)} mm`, () => void updatePlate());
bindSelect("material", MATERIALS);
bindSelect("drive", DRIVES);

// Saved image size

function showImageSize() {
  const { imageWidth: w, imageHeight: h } = settings, { side, x, y } = platePlacement(settings);
  input("imageWidth").value = String(w);
  input("imageHeight").value = String(h);
  $<HTMLSelectElement>("shape").value = IMAGE_SIZES.find((s) => s.width === w && s.height === h)?.name ?? "Custom";
  const place = (id: string, box: Record<string, number>) => {
    for (const [k, v] of Object.entries(box)) document.getElementById(id)!.setAttribute(k, String(v));
  };
  const edge = Math.max(w, h) * 0.02; // keeps the outline inside the drawing
  document.getElementById("frame")!.setAttribute("viewBox", `${-edge} ${-edge} ${w + 2 * edge} ${h + 2 * edge}`);
  place("paper", { width: w, height: h });
  place("square", { x, y, width: side, height: side });
}
for (const { name } of IMAGE_SIZES) $<HTMLSelectElement>("shape").add(new Option(name));
$<HTMLSelectElement>("shape").add(new Option("Custom"));
$("shape").addEventListener("change", () => {
  const size = IMAGE_SIZES.find((s) => s.name === $<HTMLSelectElement>("shape").value);
  if (!size) return input("imageWidth").focus();
  settings.imageWidth = size.width;
  settings.imageHeight = size.height;
  save(settings);
  showImageSize();
});
for (const id of ["imageWidth", "imageHeight"] as const) {
  const el = input(id), [min, max] = LIMITS[id];
  [el.min, el.max] = [String(min), String(max)];
  el.addEventListener("change", () => {
    if (el.value) settings[id] = Math.round(Math.min(max, Math.max(min, Number(el.value))));
    save(settings);
    showImageSize();
  });
}
input("videoSound").checked = settings.videoSound;
input("videoSound").addEventListener("change", () => {
  settings.videoSound = input("videoSound").checked;
  save(settings);
});
bindRange("margin", (v) => `${v}%`, showImageSize);
showImageSize();

for (const el of document.querySelectorAll<HTMLInputElement>('input[name="mode"]')) {
  el.checked = el.value === settings.mode;
  el.addEventListener("change", () => {
    settings.mode = el.value === "realistic" ? "realistic" : "clear";
    excitation?.resetLevels();
    save(settings);
  });
}
for (const id of ["background", "sand"] as const) {
  input(id).addEventListener("input", () => {
    settings[id] = input(id).value;
    applyColors();
    save(settings);
  });
}
for (const p of PRESETS) {
  const b = document.createElement("button");
  b.title = p.name;
  b.setAttribute("aria-label", p.name);
  b.style.setProperty("--a", p.background);
  b.style.setProperty("--b", p.sand);
  b.addEventListener("click", () => {
    Object.assign(settings, { background: p.background, sand: p.sand });
    applyColors();
    save(settings);
  });
  $("presets").append(b);
}

// Sound

function showSource() {
  const s = audio.source;
  $("player").hidden = !audio.player.src;
  $("toner").hidden = s !== "tone";
  button("mic").setAttribute("aria-pressed", String(s === "mic"));
  button("mic").textContent = s === "mic" ? "Stop microphone" : "Use microphone";
  button("tone").setAttribute("aria-pressed", String(s === "tone"));
  button("tone").textContent = s === "tone" ? "Stop tone" : "Play a tone";
  button("play").textContent = audio.player.paused ? "Play" : "Pause";
  button("sound").textContent = audio.tonePlaying ? "Mute" : "Unmute";
}

/** Runs an audio change, then brings the page in line with whatever it left playing. */
async function change(action: () => Promise<void> | void, onError: (e: unknown) => string) {
  notice = "";
  // Moving on from the microphone finishes a recording made with it.
  if (gate) endRecording(gate.state !== "waiting");
  try {
    await action();
  } catch (e) {
    audio.stop();
    notice = onError(e);
  }
  if (plate) excitation?.setPlate(plate, audio.binHz);
  showSource();
}

const openFile = (file: File) => change(async () => {
  songName = file.name;
  await audio.useFile(file);
}, () => {
  audio.player.removeAttribute("src");
  return `Can't play ${file.name}. Try an MP3, M4A, WAV or FLAC file.`;
});

const togglePlay = () => change(async () => {
  if (audio.source === "file" && !audio.player.paused) return audio.player.pause();
  await audio.resumeFile();
  await audio.player.play();
}, () => "Can't play this file. Choose another one.");

button("choose").addEventListener("click", () => input("file").click());
input("file").addEventListener("change", () => {
  const file = input("file").files?.[0];
  input("file").value = "";
  if (file) void openFile(file);
});
button("play").addEventListener("click", () => void togglePlay());
for (const ev of ["play", "pause", "ended"]) audio.player.addEventListener(ev, showSource);

button("mic").addEventListener("click", () => {
  if (audio.source !== "mic") return void openMic();
  if (gate) endRecording(gate.state !== "waiting");
  void change(() => audio.stop(), () => "");
});

const TONE_MIN = 50;
function setTone(hz: number) {
  const max = plate?.maxHz ?? 10000;
  hz = Math.min(max, Math.max(TONE_MIN, hz));
  audio.setToneHz(hz);
  input("hz").value = String(Math.log(hz / TONE_MIN) / Math.log(max / TONE_MIN));
  $("hzOut").textContent = `${Math.round(hz).toLocaleString()} Hz`;
}
button("tone").addEventListener("click", () => void change(async () => {
  if (audio.source === "tone") return audio.stop();
  await audio.useTone();
  audio.setTone(true);
}, () => "Can't start the tone. Reload the page and try again."));
input("hz").addEventListener("input", () =>
  setTone(TONE_MIN * ((plate?.maxHz ?? 10000) / TONE_MIN) ** Number(input("hz").value)));
button("sound").addEventListener("click", () => { audio.setTone(!audio.tonePlaying); showSource(); });
button("prev").addEventListener("click", () =>
  setTone(plate?.resonances.findLast((r) => r < audio.toneHz - 0.5) ?? audio.toneHz));
button("next").addEventListener("click", () =>
  setTone(plate?.resonances.find((r) => r > audio.toneHz + 0.5) ?? audio.toneHz));

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
input("seek").addEventListener("input", () => {
  if (Number.isFinite(audio.player.duration)) audio.player.currentTime = Number(input("seek").value) * audio.player.duration;
});

let drags = 0;
addEventListener("dragenter", (e) => { e.preventDefault(); drags++; $("drop").hidden = false; });
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("dragleave", () => { drags = Math.max(0, drags - 1); if (!drags) $("drop").hidden = true; });
addEventListener("drop", (e) => {
  e.preventDefault();
  drags = 0;
  $("drop").hidden = true;
  const file = e.dataTransfer?.files[0];
  if (file) void openFile(file);
});

// Actions

const paint = (forVideo = false) => sand.draw(rgb(settings.background), rgb(settings.sand), forVideo);

function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

function flash(id: string, text: string) {
  const b = button(id), was = (b.dataset.label ??= b.textContent!);
  b.textContent = text;
  setTimeout(() => (b.textContent = was), 1600);
}
button("scatter").addEventListener("click", scatter);
button("save").addEventListener("click", () => {
  const { side, x, y } = platePlacement(settings), screen = sand.canvas.width;
  const image = document.createElement("canvas");
  image.width = settings.imageWidth;
  image.height = settings.imageHeight;
  const to = image.getContext("2d")!;
  to.fillStyle = settings.background;
  to.fillRect(0, 0, image.width, image.height);
  // Redraw the grains at the saved size, copy them, and restore the screen before it refreshes.
  sand.canvas.width = sand.canvas.height = side;
  paint();
  to.drawImage(sand.canvas, x, y, side, side);
  sand.canvas.width = sand.canvas.height = screen;
  paint();
  image.toBlob((blob) => {
    if (!blob) return flash("save", "Too large to save");
    download(blob, "chladni.png");
    flash("save", "Saved");
  });
});

let recorder: Recorder | undefined;
/** Set while recording the microphone: leaves out the silence before and after the music. */
let gate: MusicGate | undefined;
let startingRecorder = false;
/** The record button turned the microphone on, so it turns it off again. */
let borrowedMic = false;

function endRecording(keep = true) {
  if (keep) recorder?.stop();
  else recorder?.cancel();
  recorder = undefined;
  gate = undefined;
  if (borrowedMic && audio.source === "mic") audio.stop();
  borrowedMic = false;
  fitCanvas();
  showSource();
}
const openMic = () => change(async () => {
  micLevel = new MicLevel();
  await audio.useMic(() => {
    if (recorder) endRecording(gate?.state !== "waiting");
    audio.stop();
    showSource();
  });
}, (e) => e instanceof DOMException && e.name === "NotAllowedError"
  ? "Microphone access is blocked. Allow it in your browser's site settings, then try again."
  : "No microphone found. Connect one, then try again.");

button("record").addEventListener("click", async () => {
  if (recorder) return endRecording(gate?.state !== "waiting");
  if (startingRecorder) return;
  startingRecorder = true;
  notice = "";
  try {
    if (audio.source === "none") {
      await openMic();
      if ((audio.source as Source) !== "mic") return; // blocked or missing: the page already says so
      borrowedMic = true;
    }
    recorder = await createRecorder(settings, audio, (video, extension) => {
      if (video.size) download(video, `chladni.${extension}`);
      else notice = "The video came out empty. Try recording again.";
    });
    if (audio.source === "mic") {
      gate = new MusicGate();
      excitation?.resetLevels();
    } else {
      recorder.resume();
      if (audio.source === "file" && audio.player.paused) await togglePlay();
    }
    fitCanvas();
  } catch {
    if (recorder || borrowedMic) endRecording(false);
    notice = "This browser can't record video. Try a current version of Chrome, Safari or Firefox.";
  } finally {
    startingRecorder = false;
    showSource();
  }
});
button("startNow").addEventListener("click", () => {
  gate?.begin(audio.read().rms);
  recorder?.resume();
});
audio.player.addEventListener("ended", () => { if (recorder && audio.source === "file") endRecording(); });
addEventListener("beforeunload", (e) => { if (recorder) e.preventDefault(); });

/** Pauses, resumes or finishes the recording as the music comes and goes. */
function followMusic(rms: number, dt: number, musical: boolean) {
  if (!gate || !recorder) return;
  gate.update(rms, dt, musical);
  if (gate.state === "playing") recorder.resume();
  else if (gate.state === "quiet") recorder.pause();
  else if (gate.state === "done") endRecording();
}

function showRecorder() {
  const set = (id: string, text: string) => { if ($(id).textContent !== text) $(id).textContent = text; };
  const waiting = gate?.state === "waiting";
  button("record").setAttribute("aria-pressed", String(!!recorder));
  button("startNow").hidden = !waiting;
  button("save").hidden = waiting;
  set("record", waiting ? "Cancel"
    : recorder ? `Stop and save ${clock(recorder.seconds)}`
    : audio.source === "none" ? "Record from microphone" : "Record video");
  set("recordHint", waiting ? "Ready. Start your music and recording begins by itself."
    : gate ? "Recording. It saves by itself when the music ends."
    : recorder ? "Recording."
    : audio.source === "none" || audio.source === "mic" ? "Starts and stops with the music, so there's no silence to trim."
    : "");
}

button("share").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(link(settings));
    flash("share", "Copied");
  } catch {
    flash("share", "Couldn't copy");
  }
});
button("full").addEventListener("click", () => void $("stage").requestFullscreen?.());
// A shared link sets the starting point; after that, this visitor's own changes should stick.
if (location.hash && !embedded) {
  save(settings);
  history.replaceState(null, "", location.pathname + location.search);
}

/** Matches the drawing to the screen, or to the video while recording. */
function fitCanvas() {
  const px = recorder?.side ?? Math.round(Math.min(sand.canvas.clientWidth * devicePixelRatio, 2400));
  if (px && px !== sand.canvas.width) {
    sand.canvas.width = sand.canvas.height = px;
    paint();
  }
}
new ResizeObserver(fitCanvas).observe(sand.canvas);

// Loop

const STEP_HZ = 120;
/** How long a grain lasts on average while music plays before a fresh one replaces it. */
const SPRINKLE_SECONDS = 10;

/** An embedded plate has no sound to follow, so it drifts from one figure to the next. */
const FIGURE_SECONDS = 9;
let onScreen = true;
if (embedded) {
  new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; }).observe(sand.canvas);
  let figure = 11;
  setInterval(() => {
    if (!plate || !onScreen || document.hidden || reducedMotion) return;
    figure = figure >= 16 ? 6 : figure + 1;
    previewHz = plate.resonances[Math.min(figure, plate.resonances.length - 1)];
  }, FIGURE_SECONDS * 1000);
}
let last = performance.now(), sinceField = 0, owed = 0, heardAt = 0;

function describe(): string {
  if (notice) return notice;
  if (!plate) return "Working out how the plate vibrates.";
  switch (audio.source) {
    case "none": return `Silent preview at ${Math.round(previewHz).toLocaleString()} Hz.`;
    case "tone": return "";
    case "file": return songName;
    case "mic": return "Listening. Play music near the microphone.";
  }
}

function updateField(dt: number) {
  const x = excitation!;
  if (audio.source === "none") x.tone(previewHz, dt);
  else if (audio.source === "tone") x.tone(audio.toneHz, dt);
  else if (audio.source === "file" && audio.player.paused) x.still(dt);
  else {
    const raw = audio.read();
    const { power, rms } = audio.source === "mic" ? micLevel.update(raw.power, raw.rms, audio.binHz, dt) : raw;
    followMusic(raw.rms, dt, micLevel.musical);
    // Room noise shouldn't stir the sand before or after the recorded music.
    if (gate && gate.state !== "playing") x.still(dt);
    else x.music(power, rms, settings.mode, dt);
  }
  sand.setField(x.field);
}

function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!onScreen) return void requestAnimationFrame(frame);
  const animate = !(reducedMotion && audio.source === "none");
  if (excitation && animate) {
    sinceField += dt;
    if (sinceField >= 0.03) {
      updateField(sinceField);
      sinceField = 0;
    }
    owed = Math.min(6, owed + dt * STEP_HZ);
    const n = Math.floor(owed);
    owed -= n;
    const playing = excitation.heard.length > 0 || settings.mode === "realistic";
    const music = audio.source === "file" || (audio.source === "mic" && (!gate || gate.state === "playing"));
    sand.step(n, settings.sensitivity, (music && playing) || embedded ? 1 / (SPRINKLE_SECONDS * STEP_HZ) : 0);
  }
  paint(!!recorder);
  recorder?.draw(sand.canvas, settings.background);
  showRecorder();
  const text = describe();
  if (status.textContent !== text) status.textContent = text;
  if (now - heardAt > 250) {
    heardAt = now;
    const music = audio.source === "file" || audio.source === "mic";
    const heard = music ? excitation?.heard ?? [] : [];
    $("heard").textContent = heard.length ? `Following ${heard.map((h) => Math.round(h).toLocaleString()).join(", ")} Hz` : "";
  }
  const { currentTime, duration } = audio.player;
  if (Number.isFinite(duration)) {
    if (document.activeElement !== input("seek") || !audio.player.paused) input("seek").value = String(currentTime / duration);
    $("time").textContent = `${clock(currentTime)} / ${clock(duration)}`;
  }
  requestAnimationFrame(frame);
}

applyColors();
showSource();
scatter();
updatePlate().catch(() => { notice = "The plate calculation failed. Reload the page to try again."; });
requestAnimationFrame(frame);
