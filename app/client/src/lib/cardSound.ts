// A short filtered paper rustle. Discards sound lower and land faster.
let context: AudioContext | undefined;

export function enableCardAudio() {
  try {
    context ??= new AudioContext();
    if (context.state === "suspended") void context.resume().catch(() => {});
  } catch { /* Audio may be unavailable in embedded browsers. */ }
}

export function playCardSound(action: "draw" | "discard") {
  if (context?.state !== "running") return;
  const draw = action === "draw";
  const duration = draw ? 0.16 : 0.085;
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * duration), context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  const source = context.createBufferSource();
  const filter = context.createBiquadFilter();
  const gain = context.createGain();
  const now = context.currentTime;
  source.buffer = buffer;
  filter.type = "bandpass";
  filter.frequency.setValueAtTime(draw ? 1700 : 950, now);
  filter.frequency.exponentialRampToValueAtTime(draw ? 4200 : 340, now + duration);
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.exponentialRampToValueAtTime(draw ? 0.22 : 0.38, now + (draw ? 0.035 : 0.005));
  gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
  source.connect(filter).connect(gain).connect(context.destination);
  source.onended = () => {
    source.disconnect();
    filter.disconnect();
    gain.disconnect();
  };
  source.start();
}

/** A soft two-note pop for social reactions. Audio plays only after browser audio is unlocked. */
export function playReactionSound() {
  if (context?.state !== "running") return;
  const now = context.currentTime;
  for (const [index, frequency] of [720, 980].entries()) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const startAt = now + index * 0.045;
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(frequency, startAt);
    gain.gain.setValueAtTime(0.0001, startAt);
    gain.gain.exponentialRampToValueAtTime(0.065, startAt + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.16);
    oscillator.connect(gain).connect(context.destination);
    oscillator.onended = () => {
      oscillator.disconnect();
      gain.disconnect();
    };
    oscillator.start(startAt);
    oscillator.stop(startAt + 0.18);
  }
}

export function playVictorySound() {
  if (context?.state !== "running") return;
  const startAt = context.currentTime + 0.025;
  const notes = [
    { frequency: 523.25, at: 0, duration: 0.34 },
    { frequency: 659.25, at: 0.12, duration: 0.38 },
    { frequency: 783.99, at: 0.24, duration: 0.42 },
    { frequency: 1046.5, at: 0.39, duration: 0.72 },
  ];
  for (const note of notes) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(note.frequency, startAt + note.at);
    gain.gain.setValueAtTime(0.0001, startAt + note.at);
    gain.gain.exponentialRampToValueAtTime(0.12, startAt + note.at + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + note.at + note.duration);
    oscillator.connect(gain).connect(context.destination);
    oscillator.onended = () => {
      oscillator.disconnect();
      gain.disconnect();
    };
    oscillator.start(startAt + note.at);
    oscillator.stop(startAt + note.at + note.duration + 0.02);
  }
}
