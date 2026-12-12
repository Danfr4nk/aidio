const $ = id => document.getElementById(id);
const audio = $('audio');
const input = $('file');
const upload = input.closest('label');
let worker, report, objectUrl, loadId = 0;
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
  if (!report) return;
  const bar = canvas.width / report.waveform.length;
  const ratio = Math.min(1, seconds / Number($('seek').max));
  report.waveform.forEach((peak, i) => {
    const height = Math.max(2, peak * canvas.height * .88);
    ctx.fillStyle = i * bar <= canvas.width * ratio ? '#e9fe70' : '#727880';
    ctx.fillRect(i * bar, (canvas.height - height) / 2, Math.max(1, bar - .6), height);
  });
  const window = report.windows.find(row => seconds >= row.start && seconds < row.end) ?? report.windows.at(-1);
  const section = report.sections.find(row => seconds >= row.start && seconds < row.end) ?? report.sections.at(-1);
  const frame = report.frames[Math.min(report.frames.length - 1, Math.floor(seconds * 50))];
  $('now').textContent = [
    section && 'Section ' + section.id,
    window?.chord && 'Chord candidate ' + window.chord.label,
    frame?.dominantPitch && 'Dominant spectral pitch ' + frame.dominantPitch.note,
    window && window.rmsDbfs + ' dBFS RMS',
  ].filter(Boolean).join(' · ');
}

function render() {
  const {rhythm, harmony, signal, spectrum, sections, methods} = report;
  $('tempo').textContent = rhythm.candidates.length ? rhythm.candidates[0].bpm + ' BPM' : 'Unclear';
  $('key').textContent = harmony.keyCandidates[0]?.label ?? 'Unclear';
  $('level').textContent = signal.rmsDbfs + ' dBFS';
  $('centroid').textContent = spectrum.meanCentroidHz + ' Hz';
  $('sections').replaceChildren(...sections.map(section => {
    const row = document.createElement('li'), button = document.createElement('button');
    button.textContent = stamp(section.start) + '–' + stamp(section.end) + ' · Section ' + section.id
      + (section.chordCandidates.length ? ' · ' + section.chordCandidates.slice(0, 5).join(', ') : '');
    button.addEventListener('click', () => { audio.currentTime = section.start; sync(); });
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
  $('methods').replaceChildren(...Object.values(methods).map(method => {
    const item = document.createElement('li');
    item.textContent = method;
    return item;
  }));
  $('results').hidden = false;
  sync();
}

function brief(includeSections) {
  const {fileName, durationSeconds, rhythm, harmony, signal, spectrum, sections} = report;
  const tempo = rhythm.candidates.map(item => item.bpm + ' BPM (' + item.periodicity + ')').join(', ');
  const keys = harmony.keyCandidates.map(item => item.label + ' (' + item.correlation + ')').join(', ');
  const bands = spectrum.bandEnergy.map((value, i) =>
    spectrum.bandEdgesHz[i] + '–' + spectrum.bandEdgesHz[i + 1] + ' Hz ' + (100 * value).toFixed(1) + '%').join(', ');
  const time = audio.currentTime;
  const lines = [
    '# Listening brief for Sammy', '',
    'Track: ' + JSON.stringify(fileName) + ' · ' + durationSeconds + ' s',
    'Treat these measurements as evidence and candidate labels as estimates. Discuss the timestamp I’m hearing and flag ambiguous interpretations.', '',
    'Tempo candidates (periodicity): ' + (tempo || 'unclear'),
    'Key candidates (correlation): ' + (keys || 'unclear'),
    'Signal: ' + signal.rmsDbfs + ' dBFS RMS, ' + signal.peakDbfs + ' dBFS sample peak'
      + (signal.crestDb === null ? '' : ', ' + signal.crestDb + ' dB crest factor')
      + (signal.stereoCorrelation === null ? '' : ', stereo correlation ' + signal.stereoCorrelation),
    'Spectrum: ' + spectrum.meanCentroidHz + ' Hz mean centroid, ' + spectrum.meanBandwidthHz
      + ' Hz mean bandwidth, ' + spectrum.meanRolloff85Hz + ' Hz mean 85% rolloff. Band energy: ' + bands + '.',
  ];
  if (includeSections) {
    lines.push('', '## Candidate sections', ...sections.map(section =>
      '- ' + stamp(section.start) + '–' + stamp(section.end) + ' · ' + section.meanWindowRmsDbfs
      + ' dBFS mean window RMS · ' + section.centroidHz + ' Hz mean centroid · chords '
      + (section.chordCandidates.join(', ') || 'unclear')));
    lines.push('', '## Methods and limitations', ...Object.values(report.methods).map(method => '- ' + method));
  } else {
    lines.push('', 'Playback position: ' + time.toFixed(2) + ' s (' + stamp(time) + '). ' + $('now').textContent,
      '', 'Nearby one-second windows (start time | RMS | spectral centroid | chord candidate)');
    lines.push(...report.windows.filter(row => row.end > time - 6 && row.start < time + 6).map(row =>
      '- ' + row.start.toFixed(2) + ' s | ' + row.rmsDbfs + ' dBFS | ' + row.centroidHz + ' Hz | '
      + (row.chord?.label ?? 'unclear')));
    lines.push('', report.methods.pitch, report.methods.scope);
  }
  return lines.join('\n') + '\n';
}

function download(contents, extension, type) {
  const url = URL.createObjectURL(new Blob([contents], {type}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'aidio-' + report.fileName.replace(/\.[^.]+$/, '') + extension;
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
$('json').addEventListener('click', () => download(JSON.stringify(report, null, 2), '-analysis.json', 'application/json'));
