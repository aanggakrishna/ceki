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
