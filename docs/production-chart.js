import {COLORS} from './band-chart.js';

const WIDTH = 1440, LEFT = 98, RIGHT = 30;
const COLOR = '#f4f4ee', MUTED = '#bfc2c9', GRID = '#383b44';

function chart(canvas, start, end, lanes) {
  canvas.width = WIDTH;
  canvas.height = lanes.length * 248;
  const ctx = canvas.getContext('2d');
  const x = seconds => LEFT + (seconds - start) / (end - start || 1) * (WIDTH - RIGHT - LEFT);
  const span = end - start;
  const step = [.1, .25, .5, 1, 2, 5, 10, 15, 30, 60, 120, 180].find(value => span / value <= 14) ?? 240;
  function text(value, at, y, color = COLOR) {
    ctx.font = '18px system-ui';
    ctx.fillStyle = color;
    ctx.fillText(value, at, y, WIDTH - RIGHT - at);
  }
  function line(x1, y1, x2, y2, color) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.fillStyle = '#101113';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  lanes.forEach((lane, i) => {
    const top = 45 + i * 248, bottom = top + 154;
    const {min, max, increment, title, series} = lane;
    const y = value => bottom - (Math.max(min, Math.min(max, value)) - min) / (max - min) * (bottom - top);
    text(title, LEFT, top - 13);
    for (let tick = min; tick <= max; tick += increment) {
      line(LEFT, y(tick), WIDTH - RIGHT, y(tick), tick === 0 ? '#737883' : GRID);
      text(String(tick), LEFT - 49, y(tick) + 6, MUTED);
    }
    for (let tick = Math.ceil(start / step) * step; tick <= end + 1e-7; tick += step) {
      const at = x(tick);
      if (at > WIDTH - RIGHT) continue;
      line(at, top, at, bottom, Math.abs(tick) < 1e-7 ? '#737883' : GRID);
      text(Number(tick.toFixed(2)) + 's', at - 14, bottom + 24, MUTED);
    }
    series.forEach(({name, color, points}, j) => {
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.3;
      let open = false;
      for (const {seconds, value} of points) {
        if (!Number.isFinite(value)) {
          open = false;
          continue;
        }
        if (open) ctx.lineTo(x(seconds), y(value));
        else ctx.moveTo(x(seconds), y(value));
        open = true;
      }
      ctx.stroke();
      ctx.lineWidth = 1;
      text(name, LEFT + j * (WIDTH - RIGHT - LEFT) / series.length, bottom + 43, color);
    });
  });
}

export function drawAlignedBands(canvas, alignment) {
  const {points, bandsHz} = alignment;
  const series = bandsHz.map(([lo, hi], band) => ({
    name: lo + '–' + hi + ' Hz', color: COLORS[band],
    points: points.map(point => ({seconds: (point.startSeconds + point.endSeconds) / 2, value: point.differenceDb[band]})),
  }));
  let bound = 20;
  for (const entry of series) for (const point of entry.points) bound = Math.max(bound, Math.abs(point.value ?? 0));
  bound = Math.ceil(bound / 10) * 10;
  const increment = Math.ceil(bound / 50) * 10;
  bound = Math.ceil(bound / increment) * increment;
  chart(canvas, points[0].startSeconds, points.at(-1).endSeconds, [
    {title: alignment.mainFileName + ' − ' + alignment.referenceFileName + ' · dB · 0s = chosen anchors', min: -bound, max: bound, increment, series},
  ]);
}

export function drawPunch(canvas, timeline) {
  const series = (name, color, field) => ({
    name, color,
    points: timeline.points.map(row => ({seconds: field === 'shortTermLufs' ? row.endSeconds
      : (row.startSeconds + row.endSeconds) / 2, value: row[field]})),
  });
  chart(canvas, 0, timeline.durationSeconds, [
    {title: 'Short-term loudness and sample levels', min: -70, max: 0, increment: 10, series: [
      series('Short-term LUFS', '#e9fe70', 'shortTermLufs'),
      series('Sample peak dBFS', '#8dcaff', 'samplePeakDbfs'),
      series('RMS dBFS', '#ffac68', 'rmsDbfs'),
    ]},
    {title: 'Crest factor · sample peak minus RMS', min: 0, max: 60, increment: 10,
      series: [series('Crest factor dB', '#c7afff', 'crestDb')]},
  ]);
}
