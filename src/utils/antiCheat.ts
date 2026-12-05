// Synthetic Web Audio Alarm Beep (zero external dependencies)
export function playViolationAlarm(type: 'warning' | 'lock' = 'warning') {
  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();

    if (type === 'lock') {
      // 3 urgent low-pitch warning beeps
      [0, 0.2, 0.4].forEach(delay => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(300, ctx.currentTime + delay);
        gain.gain.setValueAtTime(0.3, ctx.currentTime + delay);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + delay + 0.15);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + delay);
        osc.stop(ctx.currentTime + delay + 0.15);
      });
    } else {
      // Gentle warning double beep
      [0, 0.15].forEach(delay => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, ctx.currentTime + delay);
        gain.gain.setValueAtTime(0.2, ctx.currentTime + delay);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + delay + 0.1);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + delay);
        osc.stop(ctx.currentTime + delay + 0.1);
      });
    }
  } catch (e) {
    // Ignore audio permission errors
  }
}

export function requestExamFullscreen(): Promise<void> {
  try {
    const elem = document.documentElement;
    if (typeof elem.requestFullscreen === 'function') {
      return Promise.resolve(elem.requestFullscreen()).catch(() => undefined);
    }
  } catch {
    // Ignore blocked fullscreen permission errors
  }
  return Promise.resolve();
}

export function exitExamFullscreen(): Promise<void> {
  try {
    if (!document.fullscreenElement) return Promise.resolve();
    if (typeof document.exitFullscreen === 'function') {
      return Promise.resolve(document.exitFullscreen()).catch(() => undefined);
    }
  } catch {
    // Ignore exitFullscreen permission errors
  }
  return Promise.resolve();
}

export function isFullscreen(): boolean {
  return Boolean(document.fullscreenElement);
}
