import {BANDS_HZ} from './band-timeline.js';

export const COLORS = ['#8dcaff', '#ffac68', '#9bea80', '#ff8390', '#c7afff', '#f2d296'];
const WIDTH = 1440;
const LEFT = 96;
const RIGHT = 28;
const TOP = 61;
const STRIDE = 258;
const PLOT_HEIGHT = 184;
const FLOOR = -70;
const plotWidth = WIDTH - LEFT - RIGHT;
export const chartSeconds = tracks => Math.max(...tracks.map(track => track.durationSeconds));

export function drawBandChart(canvas, tracks) {
  canvas.width = WIDTH;
  canvas.height = TOP + STRIDE * tracks.length + 8;
  const context = canvas.getContext('2d');
  const maxTime = chartSeconds(tracks);
  const x = seconds => LEFT + seconds * plotWidth / maxTime;
  const y = (level, i) => TOP + i * STRIDE + (0 - Math.max(FLOOR, Math.min(0, level))) * PLOT_HEIGHT / -FLOOR;
  function label(text, xPos, yPos, color = '#f4f4ee', size = 19, maxWidth) {
    context.fillStyle = color;
    context.font = size + 'px system-ui, sans-serif';
    if (maxWidth) context.fillText(text, xPos, yPos, maxWidth);
    else context.fillText(text, xPos, yPos);
  }
  function line(x1, y1, x2, y2, color) {
    context.strokeStyle = color;
    context.beginPath();
    context.moveTo(x1, y1);
    context.lineTo(x2, y2);
    context.stroke();
  }
  context.fillStyle = '#101113';
  context.fillRect(0, 0, canvas.width, canvas.height);
  label('Band levels · dBFS', LEFT, 31, '#e9fe70', 20);
  const step = [0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 180].find(value => maxTime / value <= 18) ?? 240;
  tracks.forEach((track, i) => {
    const top = TOP + STRIDE * i, bottom = top + PLOT_HEIGHT;
    label(track.fileName, LEFT, top - (i ? 13 : 5), '#f4f4ee', 20, plotWidth);
    for (let level = 0; level >= FLOOR; level -= 10) {
      const at = y(level, i);
      line(LEFT, at, WIDTH - RIGHT, at, '#36383c');
      label(String(level), LEFT - 51, at + 6, '#bfc2c9', 17);
    }
    for (let time = 0; time <= maxTime + 1e-9; time += step) {
      const at = x(time);
      line(at, top, at, bottom, '#36383c');
      label(time + 's', at - 11, bottom + 24, '#bfc2c9', 16, 55);
    }
    for (let band = 0; band < BANDS_HZ.length; band++) {
      context.beginPath();
      context.strokeStyle = COLORS[band];
      context.lineWidth = 2;
      let open = false;
      for (const point of track.points) {
        const level = point.levelsDbfs[band];
        if (level === null) {
          open = false;
          continue;
        }
        const at = x((point.startSeconds + point.endSeconds) / 2);
        if (open) context.lineTo(at, y(level, i));
        else {
          context.moveTo(x(point.startSeconds), y(level, i));
          context.lineTo(at, y(level, i));
          open = true;
        }
      }
      if (open) context.lineTo(x(track.durationSeconds), y(track.points.at(-1).levelsDbfs[band], i));
      context.stroke();
      context.lineWidth = 1;
    }
    BANDS_HZ.forEach(([lo, hi], band) => {
      const at = LEFT + band * (plotWidth / 6);
      line(at, bottom + 48, at + 26, bottom + 48, COLORS[band]);
      label(lo + '–' + hi + ' Hz', at + 34, bottom + 54, COLORS[band], 17, plotWidth / 6 - 38);
    });
  });
}

export function bandChartPosition(event, canvas, tracks) {
  const bounds = canvas.getBoundingClientRect();
  const x = (event.clientX - bounds.left) * WIDTH / bounds.width;
  const y = (event.clientY - bounds.top) * canvas.height / bounds.height;
  if (x < LEFT || x > WIDTH - RIGHT || y < TOP || (y - TOP) % STRIDE > PLOT_HEIGHT) return null;
  const track = tracks[Math.floor((y - TOP) / STRIDE)];
  const seconds = (x - LEFT) / plotWidth * chartSeconds(tracks);
  if (!track || seconds > track.durationSeconds) return null;
  const point = track.points[Math.min(track.points.length - 1, Math.floor(seconds / track.intervalSeconds))];
  return {track, seconds, point};
}

export function bandTimelineCsv(tracks) {
  const escape = name => '"' + (/^[\s]*[=+@\-\t\r\n]/.test(name) ? "'" : '') + name.replaceAll('"', '""') + '"';
  const lines = [['track', 'start_seconds', 'end_seconds', ...BANDS_HZ.map(([lo, hi]) => lo + '-' + hi + '_Hz_dBFS')].join(',')];
  for (const track of tracks) {
    const name = escape(track.fileName);
    for (const point of track.points) lines.push([name, point.startSeconds, point.endSeconds, ...point.levelsDbfs].join(','));
  }
  return lines.join('\r\n') + '\r\n';
}
