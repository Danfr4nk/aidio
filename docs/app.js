import {musicalPosition} from './listening.js';
import {renderListeningMap} from './listening-map.js';

const $ = id => document.getElementById(id);
const audio = $('audio');
const input = $('file');
const upload = input.closest('label');
let worker, report, mapData, objectUrl, loadId = 0;
let pins = [];
const stamp = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
const MAX_BYTES = 150 * 1024 ** 2;
const MAX_SECONDS = 20 * 60;
const MAX_SAMPLES = 100_000_000;

async function load(file) {
  if (!file) return;
  const id = ++loadId;
  worker?.terminate();
  worker = null;
  report = null;
  mapData = null;
  pins = [];
  renderPins();
  $('pin').disabled = true;
  sync();
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  $('player').hidden = true;
  $('results').hidden = true;
  $('progress').hidden = true;
  $('now').textContent = '';
  $('copied').textContent = '';
  if (!file.size || file.size > MAX_BYTES) {
    $('status').textContent = 'Choose a nonempty audio file under 150 MB.';
    return;
  }
  $('status').textContent = 'Decoding audio…';
  let context;
  try {
    // decodeAudioData resamples to this rate while retaining the original channel layout.
    context = new AudioContext({sampleRate: 44100});
    const decoded = await context.decodeAudioData(await file.arrayBuffer());
    if (id !== loadId) return;
    if (decoded.duration > MAX_SECONDS || decoded.length * decoded.numberOfChannels > MAX_SAMPLES) {
      throw new Error('Choose a track up to 20 minutes long with no more than 100 million decoded samples across all channels.');
    }
    objectUrl = URL.createObjectURL(file);
    audio.src = objectUrl;
    $('track').textContent = file.name;
    $('seek').max = decoded.duration;
    $('seek').value = 0;
    $('position').textContent = stamp(0);
    $('player').hidden = false;
    $('pin').disabled = false;
    $('status').textContent = 'Analyzing audio. Playback is ready.';
    $('progress').value = 0;
    $('progress').hidden = false;
    const channels = Array.from({length: decoded.numberOfChannels}, (_, index) => decoded.getChannelData(index).slice());
    worker = new Worker(new URL('./worker.js', import.meta.url), {type: 'module'});
    worker.onmessage = ({data}) => {
      if (id !== loadId) return;
      if ('fraction' in data) {
        $('progress').value = data.fraction;
        return;
      }
      worker.terminate();
      worker = null;
      $('progress').hidden = true;
      if (data.error) {
        $('status').textContent = 'Analysis failed. ' + data.error;
        return;
      }
      report = {...data.report, fileName: file.name};
      mapData = data.map;
      $('status').textContent = 'Analysis ready.';
      render();
    };
    worker.onerror = () => {
      if (id !== loadId) return;
      worker.terminate();
      worker = null;
      $('progress').hidden = true;
      $('status').textContent = 'The analysis worker stopped. Try reloading the page or choosing a shorter file.';
    };
    worker.postMessage({channels, rate: decoded.sampleRate}, channels.map(channel => channel.buffer));
  } catch (error) {
    if (id === loadId) {
      worker?.terminate();
      worker = null;
      $('progress').hidden = true;
      $('status').textContent = error.name === 'EncodingError'
        ? 'This browser could not decode the file. Try a WAV or MP3 file.' : error.message;
    }
  } finally {
    await context?.close().catch(() => {});
  }
}

function sync() {
  const seconds = audio.currentTime;
  $('seek').value = seconds;
  $('position').textContent = stamp(seconds);
  $('seek').setAttribute('aria-valuetext', stamp(seconds));
  const canvas = $('wave'), ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!report) {
    drawPins(ctx, canvas);
    return;
  }
  const bar = canvas.width / report.waveform.length;
  const ratio = Math.min(1, seconds / Number($('seek').max));
  report.waveform.forEach((peak, i) => {
    const height = Math.max(2, peak * canvas.height * .88);
    ctx.fillStyle = i * bar <= canvas.width * ratio ? '#e9fe70' : '#727880';
    ctx.fillRect(i * bar, (canvas.height - height) / 2, Math.max(1, bar - .6), height);
  });
  const position = musicalPosition(seconds, report.musicalTime);
  drawPins(ctx, canvas);
  const window = report.windows.find(row => seconds >= row.start && seconds < row.end) ?? report.windows.at(-1);
  const section = report.sections.find(row => seconds >= row.startSeconds && seconds < row.endSeconds) ?? report.sections.at(-1);
  const frame = report.frames[Math.min(report.frames.length - 1, Math.floor(seconds * 50))];
  const chord = report.tonal.chords.find(row => seconds >= row.startSeconds && seconds < row.endSeconds);
  $('now').textContent = [
    section && 'Section ' + section.id + (section.repeatGroup ? ' (repeat ' + section.repeatGroup + ')' : ''),
    position.bar && report.musicalTime.status !== 'ambiguous' && 'Est. bar ' + position.bar + ' · beat ' + position.beatInBar.toFixed(1),
    chord?.chord ? 'Chord candidate ' + chord.chord + (chord.margin < .025 ? ' (uncertain)' : '') : 'Harmony unclear',
    frame?.dominantPitch && 'Dominant spectral pitch ' + frame.dominantPitch.note,
    window && window.rmsDbfs + ' dBFS RMS',
  ].filter(Boolean).join(' · ');
}

function render() {
  const {tonal, signal, spectrum, sections, methods, musicalTime} = report;
  $('tempo').textContent = musicalTime.bpm === null ? 'Unclear' : musicalTime.status === 'ambiguous' ? 'Ambiguous' : musicalTime.bpm.toFixed(1) + ' BPM';
  $('key').textContent = tonal.keyStatus === 'ambiguous' ? 'Ambiguous' : tonal.keyCandidates[0]?.label ?? 'Unclear';
  $('level').textContent = signal.rmsDbfs + ' dBFS';
  $('centroid').textContent = spectrum.meanCentroidHz + ' Hz';
  $('sections').replaceChildren(...sections.map(section => {
    const row = document.createElement('li'), button = document.createElement('button');
    button.textContent = stamp(section.startSeconds) + '–' + stamp(section.endSeconds) + ' · Section ' + section.id
      + (section.repeatGroup ? ' · Repeat ' + section.repeatGroup : '');
    button.addEventListener('click', () => { audio.currentTime = section.startSeconds; sync(); });
    row.append(button);
    return row;
  }));
  $('bands').replaceChildren(...spectrum.bandEnergy.map((energy, i) => {
    const row = document.createElement('div');
    row.className = 'band';
    const label = document.createElement('span'), meter = document.createElement('meter'), value = document.createElement('span');
    label.textContent = spectrum.bandEdgesHz[i] + '–' + spectrum.bandEdgesHz[i + 1] + ' Hz';
    meter.max = 1;
    meter.value = energy;
    meter.setAttribute('aria-label', label.textContent);
    value.textContent = (energy * 100).toFixed(1) + '%';
    row.append(label, meter, value);
    return row;
  }));
  $('methods').replaceChildren(...Object.values({...methods, ...report.listeningMethods}).map(method => {
    const item = document.createElement('li');
    item.textContent = method;
    return item;
  }));
  $('results').hidden = false;
  sync();
}

function brief(includeSections) {
  const {fileName, durationSeconds, rhythm, tonal, musicalTime, sections, events, form} = report;
  const tempo = rhythm.candidates.map(item => item.bpm + ' BPM (' + item.periodicity + ')').join(', ');
  const keys = tonal.keyCandidates.map(item => item.label + ' (' + item.correlation + ')').join(', ');
  const time = audio.currentTime;
  const formatTime = seconds => seconds.toFixed(2) + ' s';
  const lines = [
    '# Listening brief for Sammy', '',
    'Track: ' + JSON.stringify(fileName) + ' · ' + durationSeconds + ' s',
    'Tempo ' + musicalTime.status + '. Candidates (periodicity): ' + (tempo || 'unavailable') + '. Any bar grid uses an assumed downbeat.',
    'Key ' + tonal.keyStatus + '. Candidates (correlation): ' + (keys || 'unavailable') + '.',
  ];
  if (!includeSections) lines.push('', 'Playback position: ' + formatTime(time) + ' (' + stamp(time) + '). ' + $('now').textContent);
  function overlaps(start, end) {
    return includeSections || (start <= time + 7 && end >= time - 7);
  }
  const highlights = events.filter(event => !['entry', 'exit', 'onset_gap'].includes(event.type)
    && overlaps(event.seconds, event.endSeconds ?? event.seconds));
  if (highlights.length) {
    lines.push('', '## Measured highlights');
    for (const event of highlights) {
      const e = event.evidence;
      const measure = event.type === 'drop'
        ? 'Bass share ' + (e.lowBandBeforeShare * 100).toFixed(0) + '% → '
          + (e.lowBandAfterShare * 100).toFixed(0) + '%, RMS ' + e.beforeRmsDbfs + ' → ' + e.afterRmsDbfs + ' dBFS'
        : event.type === 'silence_gap'
          ? 'Quiet for ' + e.gapDurationSeconds + ' s, maximum RMS ' + e.maxRmsDbfs + ' dBFS'
          : 'Region RMS ' + e.sectionDeficitDb + ' dB below the loudest region';
      lines.push('- ' + formatTime(event.seconds) + ' · ' + measure + '.');
    }
  }
  const chords = tonal.chords.filter(chord => overlaps(chord.startSeconds, chord.endSeconds) && chord.chord);
  if (chords.length) {
    lines.push('', '## Timed chord candidates');
    const displayed = includeSections ? chords.filter(chord => chord.lengthSeconds >= .5) : chords;
    for (let i = 0; i < displayed.length; i += 8) {
      lines.push('- ' + displayed.slice(i, i + 8).map(chord => formatTime(chord.startSeconds) + ' ' + chord.chord + (chord.margin < .025 ? '?' : '')).join(' · '));
    }
  }
  if (includeSections) {
    lines.push('', '## Candidate sections', ...sections.map(section =>
      '- ' + formatTime(section.startSeconds) + '–' + formatTime(section.endSeconds) + ' · Region ' + section.id
      + (section.repeatGroup ? ' · candidate repeat group ' + section.repeatGroup : '')));
    if (form.repeatGroups.length) lines.push('', 'Repeat groups compare sound and pitch patterns. Song roles are unresolved.');
    lines.push('', '## Phrase changes', ...report.deltaLog.map(phrase =>
      '- ' + formatTime(phrase.startSeconds) + ' · ' + phrase.description));
  }
  const sharedPins = [...pins].filter(pin => overlaps(pin.seconds, pin.seconds)).sort((a, b) => a.seconds - b.seconds);
  if (sharedPins.length) lines.push('', '## Listening pins', ...sharedPins.map(pin =>
    '- ' + formatTime(pin.seconds) + (pin.comment ? ' · ' + pin.comment : '')));
  lines.push('', tonal.method, report.listeningMethods.melody);
  return lines.join('\n') + '\n';
}

function download(contents, extension, type, filename = report.fileName) {
  const url = URL.createObjectURL(contents instanceof Blob ? contents : new Blob([contents], {type}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'aidio-' + filename.replace(/\.[^.]+$/, '') + extension;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

input.addEventListener('change', () => { const [file] = input.files; input.value = ''; load(file); });
upload.addEventListener('dragover', event => { event.preventDefault(); upload.classList.add('drag'); });
upload.addEventListener('dragleave', () => upload.classList.remove('drag'));
upload.addEventListener('drop', event => { event.preventDefault(); upload.classList.remove('drag'); load(event.dataTransfer.files[0]); });
audio.addEventListener('timeupdate', sync);
audio.addEventListener('seeked', sync);
$('seek').addEventListener('input', () => { audio.currentTime = Number($('seek').value); sync(); });
let waveformPress;
$('seek').addEventListener('pointerdown', event => {
  if (event.isPrimary && event.button === 0) waveformPress = {x: event.clientX, y: event.clientY};
});
$('seek').addEventListener('pointercancel', () => { waveformPress = null; });
$('seek').addEventListener('pointerup', event => {
  const press = waveformPress;
  waveformPress = null;
  if (!press || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 6) return;
  const {left, width} = $('seek').getBoundingClientRect();
  const fraction = Math.min(1, Math.max(0, (event.clientX - left) / width));
  audio.currentTime = fraction * Number($('seek').max);
  addPin(audio.currentTime);
});
$('pin').addEventListener('click', () => addPin(audio.currentTime));
$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(brief(false));
    $('copied').textContent = 'Listening context copied.';
  } catch {
    download(brief(false), '-moment.md', 'text/markdown');
    $('copied').textContent = 'Listening context downloaded.';
  }
});
$('brief').addEventListener('click', () => download(brief(true), '-brief.md', 'text/markdown'));
$('json').addEventListener('click', () => download(JSON.stringify(exportReport(), null, 2), '-analysis.json', 'application/json'));
$('map').addEventListener('click', () => {
  const snapshot = exportReport();
  const canvas = renderListeningMap(snapshot, mapData);
  canvas.toBlob(blob => {
    if (blob) download(blob, '-listening-map.png', 'image/png', snapshot.fileName);
    else $('copied').textContent = 'The listening map could not be saved.';
  }, 'image/png');
});

function exportReport() {
  return {...report, pins: [...pins].sort((a, b) => a.seconds - b.seconds).map(pin => ({
    ...pin, ...musicalPosition(pin.seconds, report.musicalTime),
  }))};
}

function drawPins(ctx, canvas) {
  const duration = Number($('seek').max) || 1;
  ctx.fillStyle = '#f4f4ee';
  for (const pin of pins) {
    const x = Math.min(canvas.width - 2, pin.seconds / duration * canvas.width);
    ctx.fillRect(x, 0, 2, canvas.height);
    ctx.beginPath();
    ctx.moveTo(x - 8, 0);
    ctx.lineTo(x + 8, 0);
    ctx.lineTo(x + 1, 13);
    ctx.fill();
  }
}

function addPin(seconds) {
  if ($('player').hidden || !Number.isFinite(seconds)) return;
  const pin = {seconds: Math.round(seconds * 1000) / 1000, comment: ''};
  pins.push(pin);
  renderPins(pin);
  sync();
}

function renderPins(focusPin) {
  const rows = [...pins].sort((a, b) => a.seconds - b.seconds).map((pin, index) => {
    const row = document.createElement('li');
    const jump = document.createElement('button'), comment = document.createElement('input');
    const remove = document.createElement('button');
    jump.textContent = stamp(pin.seconds);
    jump.setAttribute('aria-label', 'Seek to pin ' + (index + 1) + ' at ' + pin.seconds + ' seconds');
    jump.addEventListener('click', () => { audio.currentTime = pin.seconds; sync(); });
    comment.type = 'text';
    comment.maxLength = 160;
    comment.value = pin.comment;
    comment.placeholder = 'Add a comment';
    comment.setAttribute('aria-label', 'Comment for pin ' + (index + 1));
    comment.addEventListener('input', () => { pin.comment = comment.value; });
    remove.textContent = 'Delete';
    remove.setAttribute('aria-label', 'Delete pin ' + (index + 1));
    remove.addEventListener('click', () => {
      pins = pins.filter(item => item !== pin);
      renderPins();
      $('pin').focus();
      sync();
    });
    row.append(jump, comment, remove);
    return row;
  });
  $('pins').replaceChildren(...rows);
  if (focusPin) {
    const index = [...pins].sort((a, b) => a.seconds - b.seconds).indexOf(focusPin);
    rows[index].querySelector('input').focus({preventScroll: true});
  }
}
