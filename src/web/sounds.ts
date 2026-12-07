// Small sounds made with Web Audio (no audio files to download).
type Kind = "deal" | "chip" | "check" | "fold" | "turn" | "win";

let ctx: AudioContext | null = null;
let muted = (() => { try { return localStorage.getItem("poker.muted") === "1"; } catch { return false; } })();

export const isMuted = () => muted;
export function setMuted(m: boolean) {
  muted = m;
  try { localStorage.setItem("poker.muted", m ? "1" : "0"); } catch { /* ignore */ }
}

/** Browsers only allow audio after a tap or click, so unlock on the first one. */
export function unlockAudio() {
  if (!ctx) {
    try { ctx = new AudioContext(); } catch { return; }
  }
  if (ctx.state === "suspended") void ctx.resume();
}

function tone(freq: number, start: number, dur: number, type: OscillatorType, gain: number) {
  const c = ctx!;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, c.currentTime + start);
  g.gain.setValueAtTime(0, c.currentTime + start);
  g.gain.linearRampToValueAtTime(gain, c.currentTime + start + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + start + dur);
  o.connect(g).connect(c.destination);
  o.start(c.currentTime + start);
  o.stop(c.currentTime + start + dur + 0.02);
}

function noise(start: number, dur: number, gain: number, hp: number) {
  const c = ctx!;
  const buf = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 2;
  const src = c.createBufferSource();
  const f = c.createBiquadFilter();
  const g = c.createGain();
  src.buffer = buf;
  f.type = "highpass";
  f.frequency.value = hp;
  g.gain.value = gain;
  src.connect(f).connect(g).connect(c.destination);
  src.start(c.currentTime + start);
}

export function play(kind: Kind) {
  if (muted || !ctx || ctx.state !== "running") return;
  switch (kind) {
    case "deal": noise(0, 0.06, 0.25, 2500); noise(0.08, 0.06, 0.25, 2500); break;
    case "chip": tone(2400, 0, 0.05, "triangle", 0.12); tone(3100, 0.04, 0.06, "triangle", 0.1); break;
    case "check": noise(0, 0.05, 0.5, 300); noise(0.11, 0.05, 0.5, 300); break;
    case "fold": noise(0, 0.12, 0.18, 1200); break;
    case "turn": tone(880, 0, 0.18, "sine", 0.2); tone(1320, 0.12, 0.25, "sine", 0.18); break;
    case "win": [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.08, 0.3, "triangle", 0.12)); break;
  }
}
