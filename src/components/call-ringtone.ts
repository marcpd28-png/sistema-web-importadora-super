"use client";

let audio: AudioContext | undefined;

export function canRing() {
  return audio?.state === "running";
}

// A gesture in this tab can unlock Web Audio. The OS remains in control
// of sound when the page is hidden or no tab is running.
export function prepareRingtone() {
  try {
    if (!audio || audio.state === "closed") audio = new AudioContext();
    if (audio.state !== "running") void audio.resume().catch(() => {});
  } catch { /* The answer controls work even when audio is unavailable. */ }
}

export function ringPhone() {
  let current: GainNode | undefined;
  function stopTone() {
    current?.disconnect();
    current = undefined;
  }
  function ring() {
    stopTone();
    if (document.hidden) return;
    prepareRingtone();
    const context = audio;
    if (!context || context.state !== "running") return;
    const gain = context.createGain();
    current = gain;
    gain.connect(context.destination);
    const now = context.currentTime;
    gain.gain.setValueAtTime(0, now);
    for (const [offset, frequency] of [[0, 660], [0.22, 880], [0.64, 660], [0.86, 880]]) {
      const tone = context.createOscillator();
      const start = now + offset;
      tone.frequency.value = frequency;
      tone.connect(gain);
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.12, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.2);
      tone.start(start);
      tone.stop(start + 0.21);
    }
  }
  ring();
  const timer = window.setInterval(ring, 2800);
  document.addEventListener("visibilitychange", ring);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", ring);
    stopTone();
  };
}
