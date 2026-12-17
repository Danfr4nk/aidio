export const MAP_WIDTH = 1400;
export const SPECTRUM_ROWS = 192;

export function createMapData(samples, binHz, fftSize) {
  const minMax = new Float32Array(MAP_WIDTH * 2);
  for (let column = 0; column < MAP_WIDTH; column++) {
    minMax[column * 2] = Infinity;
    minMax[column * 2 + 1] = -Infinity;
  }
  for (let column = 0; column < MAP_WIDTH; column++) {
    const start = Math.floor(column * samples.length / MAP_WIDTH);
    const end = Math.floor((column + 1) * samples.length / MAP_WIDTH);
    let low = samples[start], high = low;
    for (let i = start + 1; i < end; i++) {
      low = Math.min(low, samples[i]);
      high = Math.max(high, samples[i]);
    }
    minMax[column * 2] = low;
    minMax[column * 2 + 1] = high;
  }
  for (let column = 0; column < MAP_WIDTH; column++) {
    if (minMax[column * 2] !== Infinity) continue;
    const sample = samples[Math.min(samples.length - 1, Math.floor(column * samples.length / MAP_WIDTH))] || 0;
    minMax[column * 2] = sample;
    minMax[column * 2 + 1] = sample;
  }
  const spectrum = new Uint8Array(MAP_WIDTH * SPECTRUM_ROWS);
  // Keep 96 log-spaced bins at the full 20 ms hop for the 3D viewer.
  const volume = new Uint8Array(96 * Math.ceil(samples.length/Math.round(binHz*fftSize*.02)));
  let frame=0;
  const counts = new Uint16Array(MAP_WIDTH);
  const bins = Array.from({length: SPECTRUM_ROWS}, (_, i) => 20 * (16000 / 20) ** (i / (SPECTRUM_ROWS - 1)) / binHz);

  return {
    add(center, magnitude) {
      const column = Math.floor(center * MAP_WIDTH / samples.length);
      counts[column]++;
      for (let row = 0; row < bins.length; row++) {
        const bin = bins[row];
        const lo = Math.floor(bin);
        if (lo + 1 >= magnitude.length) break;
        const peak = magnitude[lo] + (magnitude[lo + 1] - magnitude[lo]) * (bin - lo);
        const db = 20 * Math.log10(Math.max(1e-6, peak * 4 / fftSize));
        const code = Math.round(Math.max(0, Math.min(255, (db + 96) * 255 / 96)));
        const slot=frame*96+(row>>1);
        volume[slot]=Math.max(volume[slot],code);
        const index = (SPECTRUM_ROWS - row - 1) * MAP_WIDTH + column;
        spectrum[index] = Math.max(spectrum[index], code);
      }
      frame++;
    },
    finish() {
      // Interpolate unobserved time columns for tracks with fewer FFT frames than pixels.
      let left = 0;
      for (let right = 1; right <= MAP_WIDTH; right++) {
        if (right < MAP_WIDTH && counts[right] === 0) continue;
        for (let column = left + 1; column < right; column++) {
          for (let row = 0; row < SPECTRUM_ROWS; row++) {
            const base = row * MAP_WIDTH;
            spectrum[base + column] = right === MAP_WIDTH ? spectrum[base + left]
              : Math.round(spectrum[base + left] + (spectrum[base + right] - spectrum[base + left]) * (column - left) / (right - left));
          }
        }
        left = right;
      }
      return {minMax, spectrum, volume};
    },
  };
}
