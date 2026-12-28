import { solveModes } from "./plate";

self.onmessage = (ev: MessageEvent<number>) => {
  self.postMessage(solveModes(ev.data));
};
