# chladni plate simulator

Play music and watch virtual sand form the patterns it would make on a vibrating metal plate.

![The chladni plate simulator site: a sand figure on a blue plate, with sound, mode and color controls beside it](docs/page.png)

## What is a Chladni figure?

Sprinkle sand on a metal plate and make the plate vibrate. Some parts shake hard and others stay almost still. The sand bounces away from the shaking parts and collects along the still lines. Each pitch makes its own pattern, named after the physicist Ernst Chladni.

This site simulates that plate in your browser.

## Try it

Open **[chladni plate simulator](https://paigemca.github.io/chladni-simulator/)** in a current version of Chrome, Safari or Firefox, then choose a sound:

- **Music file:** choose or drop in an MP3, M4A, WAV or FLAC.
- **Microphone:** play music from any speaker nearby.
- **Tone:** play a single pitch, which gives the sharpest figures.

Audio stays on your computer. Nothing is uploaded.

## Two modes

| Clear (default) | Realistic |
| --- | --- |
| ![Clear mode: four separate loops of sand around a small ring](docs/clear.png) | ![Realistic mode: softer, overlapping arcs of sand around a small ring](docs/realistic.png) |
| Follows up to three of the strongest pitches, so figures are easier to read. | Uses the whole spectrum the plate model covers, so patterns overlap and blur. |

Both images show the same moment of the same short test song.

You can also change the colors, the amount of sand, and the plate's size, thickness, material and shaking point. Copy a link to share your settings.

**Save image** can make a square, portrait, landscape or custom-size picture. The plate stays square in the middle and the background color fills the rest. Pick a **Shape**, or set an exact size under **Size, margin and sound**.

**Record video** captures the moving sand with its sound, in the same shape, up to 1,920 pixels on the longer side at 30 frames a second. With a music file, it saves when you stop or when the song ends. With the microphone, it waits for the music, starts by itself, and saves after about 5 seconds of silence, leaving most of that silence out. Keep the tab visible while recording, because browsers pause drawing in hidden tabs.

## How accurate is it?

The site solves the physics of a thin metal plate with free edges, shaken at one point. Its resonances land within 3% of a [published simulation](https://arxiv.org/pdf/2008.01693) of a real lab plate.

Some things are simplified:

- Grains move by statistical rules and don't collide with each other. Air currents are left out.
- Very high sounds are ignored: above about 4,150 Hz on the default 45 cm plate.
- Shaking strength adapts to the music's volume, and fresh sand is added while music plays, to keep figures visible.

## For developers

You need [Node.js](https://nodejs.org).

```sh
npm install
npm run dev      # run the site on your computer
npm test         # check the physics, music analysis and settings
npm run build    # create the static site in dist/
```

Every push to `main` is tested and built. When the repository is public, it is also published to GitHub Pages.

| File | What it does |
| --- | --- |
| `src/physics/plate.ts` | Finds the plate's 400 lowest vibration modes (Kirchhoff-Love theory, Ritz method) |
| `src/physics/response.ts` | Works out how the plate moves at a given frequency |
| `src/excitation.ts` | Turns sound into shaking, for both modes |
| `src/sand.ts` | Moves and draws the sand on the GPU |
| `src/recorder.ts`, `src/encoder.worker.ts` | Record video |
| `src/miclevel.ts` | Recognizes music heard by the microphone and evens out its loudness |
| `src/gate.ts` | Notices when microphone music starts and ends |
| `src/audio.ts` | Handles files, the microphone and tones |

## License

[MIT](LICENSE). The bundled fonts, Alegreya Sans and IM Fell DW Pica, are under the SIL Open Font License 1.1, and Mediabunny, which writes the video files, is under the MPL 2.0.

---

Not AI-generated visuals. This is a physics simulation of sand on a vibrating plate, driven by the music.
