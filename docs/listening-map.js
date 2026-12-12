import {MAP_WIDTH, SPECTRUM_ROWS} from './map-data.js';

const WIDTH = 1600, HEIGHT = 900, LEFT = 120;
const BG = '#101113', LIME = '#e9fe70', TEXT = '#f4f4ee', MUTED = '#b4b5bf';
const LABELS = {silence_gap: 'SILENCE', drop: 'DROP', breakdown: 'BREAKDOWN', entry: 'ENTRY', exit: 'EXIT'};
const stamp = value => Math.floor(value / 60) + ':' + String(Math.floor(value % 60)).padStart(2, '0');

function spectrumImage(data) {
  const pixels = new ImageData(MAP_WIDTH, SPECTRUM_ROWS);
  const colors = [[16, 17, 19], [182, 208, 45], [255, 255, 248]];
  for (let i = 0; i < data.length; i++) {
    const value = data[i] / 255;
    const low = value < .72 ? 0 : 1;
    const mix = low ? (value - .72) / .28 : value / .72;
    for (let channel = 0; channel < 3; channel++) {
      pixels.data[i * 4 + channel] = colors[low][channel] + mix * (colors[low + 1][channel] - colors[low][channel]);
    }
    pixels.data[i * 4 + 3] = 255;
  }
  const canvas = document.createElement('canvas');
  canvas.width = MAP_WIDTH;
  canvas.height = SPECTRUM_ROWS;
  canvas.getContext('2d').putImageData(pixels, 0, 0);
  return canvas;
}

export function renderListeningMap(report, data) {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d');
  const duration = report.durationSeconds || 1;
  const x = seconds => LEFT + MAP_WIDTH * seconds / duration;
  function label(text, xPos, y, color = TEXT, size = 17, maxWidth) {
    ctx.fillStyle = color;
    ctx.font = size + 'px system-ui, sans-serif';
    if (maxWidth) ctx.fillText(text, xPos, y, maxWidth);
    else ctx.fillText(text, xPos, y);
  }
  function line(x1, y1, x2, y2, color) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(Math.round(x1) + .5, Math.round(y1) + .5);
    ctx.lineTo(Math.round(x2) + .5, Math.round(y2) + .5);
    ctx.stroke();
  }

  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  const tempo = report.musicalTime.bpm;
  label('aidio.  /  LISTENING MAP', LEFT, 39, LIME, 18);
  label(report.fileName, LEFT, 85, TEXT, 37, MAP_WIDTH);
  label(stamp(duration) + '  ·  ' + duration.toFixed(1) + ' s  ·  '
    + (tempo === null ? 'Tempo unclear' : report.musicalTime.status === 'ambiguous' ? 'Tempo ambiguous' : tempo.toFixed(1) + ' BPM (est.)') + '  ·  '
    + (report.tonal.keyStatus === 'candidate' ? report.tonal.keyCandidates[0].label + ' (est.)' : 'Key unclear'), LEFT, 118, MUTED, 20);

  ctx.fillStyle = '#181a1e';
  ctx.fillRect(LEFT, 153, MAP_WIDTH, 137);
  const center = 225;
  line(LEFT, center, LEFT + MAP_WIDTH, center, '#3d4238');
  for (let i = 0; i < MAP_WIDTH; i++) {
    const low = Math.max(-1, data.minMax[i * 2]);
    const high = Math.min(1, data.minMax[i * 2 + 1]);
    line(LEFT + i, center - high * 57, LEFT + i, center - low * 57 + 1, LIME);
  }
  label('WAVE', 36, center, MUTED, 15);
  const top = 312, spectrumHeight = 278;
  ctx.drawImage(spectrumImage(data.spectrum), LEFT, top, MAP_WIDTH, spectrumHeight);
  for (const frequency of [20, 100, 1000, 4000, 16000]) {
    const y = top + spectrumHeight * (1 - Math.log(frequency / 20) / Math.log(800));
    label(frequency < 1000 ? frequency + ' Hz' : frequency / 1000 + ' kHz', 36, y + 4, MUTED, 15);
    line(LEFT - 8, y, LEFT, y, MUTED);
  }
  // Draw section lines from the waveform into the spectrogram as time guides.
  ctx.save();
  ctx.beginPath();
  ctx.rect(LEFT, 153, MAP_WIDTH, top + spectrumHeight - 153);
  ctx.clip();
  for (const section of report.sections) {
    const left = x(section.startSeconds);
    const right = x(section.endSeconds);
    line(left, 154, left, 288, '#f4f4ee');
    line(left, top, left, top + spectrumHeight, '#ffffff52');
    label(String(section.id), left + 6, 173, TEXT, 15, Math.max(8, right - left - 10));
  }
  ctx.restore();

  const bars = report.musicalTime;
  const plotRight = LEFT + MAP_WIDTH;
  line(LEFT, 621, plotRight, 621, '#555a5d');
  line(LEFT, 659, plotRight, 659, '#555a5d');
  label('EST. BARS', 36, 644, MUTED, 15);
  label('SECONDS', 36, 681, MUTED, 15);
  if (bars.barLengthSeconds && bars.status !== 'ambiguous') {
    const total = Math.max(1, Math.ceil((duration - bars.firstBeatOffsetSeconds) / bars.barLengthSeconds));
    const step = Math.max(1, Math.ceil(total / 18));
    for (let index = 0; index < total; index++) {
      const t = bars.firstBeatOffsetSeconds + index * bars.barLengthSeconds;
      const at = x(t);
      line(at, 621, at, 621 + (index % step === 0 ? 9 : 4), LIME);
      if (index % step === 0) label(String(index + 1), Math.min(at + 3, plotRight - 30), 646, LIME, 15);
    }
  } else label(bars.status === 'ambiguous' ? 'Beat grid ambiguous' : 'Beat grid unavailable', LEFT + 6, 646, MUTED, 15);
  const target = duration / 12;
  const exponent = 10 ** Math.floor(Math.log10(target));
  const step = [1, 2, 5, 10].find(n => n * exponent >= target) * exponent;
  for (let t = 0; t <= duration; t += step) {
    line(x(t), 659, x(t), 669, MUTED);
    label(step < 1 ? t.toFixed(2) + 's' : stamp(t), Math.min(x(t) + 3, plotRight - 48), 684, TEXT, 15);
  }

  label('EVENTS', 36, 721, MUTED, 15);
  label('PINS', 36, 845, MUTED, 15);
  const eventRows = Array(4).fill(LEFT - 10);
  const grouped = new Map();
  for (const event of report.events.filter(item => !['entry', 'exit', 'onset_gap'].includes(item.type))) {
    const key = event.seconds + ':' + event.type;
    const entry = grouped.get(key);
    if (entry) entry.count++;
    else grouped.set(key, {event, count: 1});
  }
  for (const {event, count} of grouped.values()) {
    const at = x(event.seconds);
    const name = LABELS[event.type] + (count > 1 ? ' ×' + count : '');
    ctx.font = '14px system-ui, sans-serif';
    const width = ctx.measureText(name).width + 10;
    const left = Math.max(LEFT, Math.min(at + 3, plotRight - width));
    const row = eventRows.findIndex(end => left > end);
    line(at, 699, at, 710, LIME);
    if (row < 0) continue;
    const y = 726 + row * 22;
    line(at, 710, at, y - 13, '#717a4b');
    label(name, left, y, LIME, 14);
    eventRows[row] = left + width;
  }
  const pinRows = [LEFT - 10, LEFT - 10];
  for (let i = 0; i < report.pins.length; i++) {
    const pin = report.pins[i];
    const at = x(pin.seconds);
    line(at, 816, at, 829, TEXT);
    const title = 'PIN ' + String(i + 1) + (pin.comment ? ' · ' + pin.comment : '');
    const left = Math.min(at + 4, plotRight - 130);
    const row = pinRows.findIndex(end => left > end);
    if (row < 0) continue;
    ctx.font = '15px system-ui, sans-serif';
    const textWidth = Math.min(220, ctx.measureText(title).width);
    label(title, left, 847 + row * 22, TEXT, 15, Math.min(textWidth, plotRight - left));
    pinRows[row] = left + textWidth + 10;
  }
  return canvas;
}
