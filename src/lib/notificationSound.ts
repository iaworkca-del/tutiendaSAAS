// Campanita sintetizada (sin archivo de audio): dos tonos cortos ascendentes,
// suficiente para un aviso de "pedido nuevo" sin agregar peso al bundle.
export function playBellSound() {
  if (typeof window === "undefined") return;
  try {
    const AudioContextClass =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    const playTone = (freq: number, startAt: number, duration: number) => {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + startAt);
      gain.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + startAt + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + startAt + duration);
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      oscillator.start(ctx.currentTime + startAt);
      oscillator.stop(ctx.currentTime + startAt + duration + 0.05);
    };
    playTone(880, 0, 0.18);
    playTone(1174.66, 0.16, 0.22);
    window.setTimeout(() => void ctx.close(), 600);
  } catch {
    // Sin audio (navegador bloqueó el contexto, etc.): el aviso visual igual se muestra.
  }
}
