export function spectrumSetup(size) {
  const window = Float64Array.from({length: size}, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / size));
  const reverse = new Uint16Array(size);
  const cos = Float64Array.from({length: size / 2}, (_, i) => Math.cos(-2 * Math.PI * i / size));
  const sin = Float64Array.from({length: size / 2}, (_, i) => Math.sin(-2 * Math.PI * i / size));
  for (let i = 1; i < size; i++) reverse[i] = (reverse[i >> 1] >> 1) | ((i & 1) * size / 2);
  const real = new Float64Array(size), imag = new Float64Array(size);
  const magnitude = new Float64Array(size / 2);
  return (samples, center) => {
    for (let i = 0; i < size; i++) {
      real[reverse[i]] = (samples[center + i - size / 2] || 0) * window[i];
      imag[i] = 0;
    }
    for (let span = 2; span <= size; span *= 2) {
      const half = span / 2;
      for (let base = 0; base < size; base += span) for (let j = 0; j < half; j++) {
        const a = base + j, b = a + half, index = j * size / span;
        const re = real[b] * cos[index] - imag[b] * sin[index];
        const im = real[b] * sin[index] + imag[b] * cos[index];
        real[b] = real[a] - re;
        imag[b] = imag[a] - im;
        real[a] += re;
        imag[a] += im;
      }
    }
    for (let i = 0; i < magnitude.length; i++) magnitude[i] = Math.hypot(real[i], imag[i]);
    return magnitude;
  };
}
