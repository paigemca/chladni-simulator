import { describe, expect, it } from "vitest";
import { MusicGate } from "../src/gate";

const run = (g: MusicGate, rms: number, seconds: number) => {
  for (let t = 0; t < seconds; t += 0.03) g.update(rms, 0.03);
  return g.state;
};

describe("music gate", () => {
  it("waits through room noise, then follows the music to its end", () => {
    const g = new MusicGate();
    expect(run(g, 0.003, 5)).toBe("waiting");
    expect(run(g, 0.05, 0.3)).toBe("playing");
    expect(run(g, 0.05, 10)).toBe("playing");
    expect(run(g, 0.003, 0.8)).toBe("playing");
    expect(run(g, 0.003, 0.5)).toBe("quiet");
    expect(run(g, 0.003, 5)).toBe("done");
  });
  it("ignores a click or knock", () => {
    const g = new MusicGate();
    run(g, 0.002, 1);
    expect(run(g, 0.3, 0.06)).toBe("waiting");
    expect(run(g, 0.002, 1)).toBe("waiting");
  });
  it("starts when music is already playing, and doesn't mistake it for noise", () => {
    const g = new MusicGate();
    expect(run(g, 0.04, 1)).toBe("playing");
    expect(run(g, 0.02, 10)).toBe("playing");
  });
  it("carries on after a short pause in the music", () => {
    const g = new MusicGate();
    run(g, 0.002, 1);
    run(g, 0.05, 3);
    expect(run(g, 0.001, 2)).toBe("quiet");
    expect(run(g, 0.05, 0.1)).toBe("playing");
  });
  it("can be started by hand", () => {
    const g = new MusicGate();
    g.begin(0.005);
    expect(run(g, 0.005, 3)).toBe("playing");
  });
});
