import {createLab} from './drop-lab.js?v=f87fb5e';
import {demo} from './drop-sound.js?v=f87fb5e';
import {analyzeDropPhrases, dropRanges} from './drop-phrases.js';
import {compareElements, coverageLines, familyLabel, profileElementEvidence} from './element-timeline.js';
import {buildElementReport} from './elements.js';
import {arrangementLines, comparisonLines, describeElements, dropPhraseLines, elementsMarkdown, gridSanityLine} from './element-description.js';
import {makeZip, safeFileName} from './zip.js';
import {alignBands, productionCsv, profileTransitions} from './production.js';
import {drawAlignedBands, drawPunch} from './production-chart.js';
import {bandChartPosition, bandTimelineCsv, drawBandChart} from './band-chart.js';
import {buildMusicLayers, parseChart, parsePitch} from './music-layers.js';
import {musicalPosition} from './listening.js';
import {renderListeningMap} from './listening-map.js';

const $ = id => document.getElementById(id);
const audio = $('audio');
const input = $('file');
const upload = input.closest('label');
let worker, report, mapData, objectUrl, mainSource, loadId = 0;
const audioSources = new WeakMap();
const comparisonTimelines = new WeakMap();
let baseTransitionProfiles;
let completeReportController;
let pins = [];
let bandReferences = [], cancelBandJob = null, alignment = null, alignedReference = null;
let chart = [], chartKey = '', stems = [], stemWorker = null;
let elementReference = null, elementPlayhead = null;
const stamp = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
const MAX_BYTES = 150 * 1024 ** 2;
const MAX_SECONDS = 20 * 60;
const MAX_SAMPLES = 100_000_000;

const lab=createLab(audio,download);
$('vf-demo').onclick=()=>{
  const example=demo();
  load(example.file,{...example,flight:true});
};
$('dl-demo').onclick=()=>{
  const example=demo();
  load(example.file,example);
};
async function load(file,example=null) {
  if (!file) return;
  lab.clear();
  const id = ++loadId;
  completeReportController?.abort();
  completeReportController = null;
  cancelBandJob?.();
  bandReferences = [];
  alignment = null;
  alignedReference = null;
  $('align-form').reset();
  $('align-result').hidden = true;
  $('align-status').textContent = '';
  $('band-files').disabled = false;
  $('band-files').value = '';
  $('band-status').textContent = '';
  $('band-references').replaceChildren();
  worker?.terminate();
  worker = null;
  stemWorker?.terminate();
  stemWorker = null;
  stems = [];
  elementReference = null;
  elementPlayhead = null;
  $('element-grid-form').reset();
  $('element-grid-status').textContent = '';
  chart = [];
  chartKey = '';
  $('chart-form').reset();
  $('stem-form').reset();
  $('stem-submit').disabled = false;
  $('chart-status').textContent = '';
  $('stem-status').textContent = '';
  mainSource = null;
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
  $('complete-status').textContent = '';
  $('complete-report').disabled = false;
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
    mainSource = file;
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
      baseTransitionProfiles = report.transitionProfiles;
      if(example){
        chart=example.chart;
        chartKey='F♯ minor';
        $('chart').value=chart.map(row=>row.startSeconds+' '+row.chord).join('\n');
        $('chart-key').value=chartKey;
        $('chart-status').textContent='Known demo score applied.';
      }
      updateLayers();
      $('status').textContent = 'Analysis ready.';
      render();
      renderBandChart();
      renderProduction();
      try{
        lab.init(report,mapData,decoded,example,chart,chartKey);
        if (example?.flight) lab.fly();
        else if (example) $('dl-lab').scrollIntoView({block:'start'});
      }catch(err){
        console.error(err);
        $('status').textContent='Studio ready. Drop Lab could not open. '+err.message;
      }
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
  const chord = (chart.length ? chart : report.tonal.chords).find(row => seconds >= row.startSeconds && seconds < row.endSeconds);
  $('now').textContent = [
    section && 'Section ' + section.id + (section.repeatGroup ? ' (repeat ' + section.repeatGroup + ')' : ''),
    position.bar && report.musicalTime.status !== 'ambiguous' && 'Est. bar ' + position.bar + ' · beat ' + position.beatInBar.toFixed(1),
    chord?.chord ? (chart.length ? 'Chart chord ' : 'Chord candidate ') + chord.chord
      + (chord.margin < .025 ? ' (uncertain)' : '') : 'Harmony unclear',
    frame?.dominantPitch && 'Dominant spectral pitch ' + frame.dominantPitch.note,
    window && window.rmsDbfs + ' dBFS RMS',
  ].filter(Boolean).join(' · ');
}

function render() {
  const {keyEstimate, signal, spectrum, sections, methods, musicalTime} = report;
  $('tempo').textContent = musicalTime.bpm === null ? 'Unclear' : musicalTime.status === 'ambiguous' ? 'Ambiguous' : musicalTime.bpm.toFixed(1) + ' BPM';
  $('key').textContent = keyEstimate.status === 'ambiguous' ? 'Ambiguous' : keyEstimate.candidate ?? 'Unclear';
  $('key-source').textContent = keyEstimate.comparison === 'disagree'
    ? 'Legacy chroma favors ' + keyEstimate.comparisonCandidates[0].label : '';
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
  const {fileName, durationSeconds, rhythm, tonal, musicalTime, sections, events, form, keyEstimate} = report;
  const tempo = rhythm.candidates.map(item => item.bpm + ' BPM (' + item.periodicity + ')').join(', ');
  const keys = keyEstimate.primaryCandidates.map(item => item.label + ' (' + item.correlation + ')').join(', ');
  const time = audio.currentTime;
  const formatTime = seconds => seconds.toFixed(2) + ' s';
  const lines = [
    '# Listening brief for Sammy', '',
    'Track: ' + JSON.stringify(fileName) + ' · ' + durationSeconds + ' s',
    '', '## Element coverage', ...coverageLines(report.elementIdentifier.coverage).map(line => '- ' + line),
    '', 'Tempo ' + musicalTime.status + '. Candidates (periodicity): ' + (tempo || 'unavailable') + '. Any bar grid uses an assumed downbeat.',
    'Key ' + keyEstimate.status + ' from register-balanced analysis. Candidates (correlation): ' + (keys || 'unavailable') + '.',
    ...(keyEstimate.comparison === 'disagree' ? [
      'Legacy power-weighted chroma favors ' + keyEstimate.comparisonCandidates[0].label + ' (comparison only).',
    ] : []),
  ];
  if (!includeSections) lines.push('', 'Playback position: ' + formatTime(time) + ' (' + stamp(time) + '). ' + $('now').textContent);
  function overlaps(start, end) {
    return includeSections || (start <= time + 7 && end >= time - 7);
  }
  const dropNotes = dropPhraseLines(report.elementIdentifier, includeSections ? null : time);
  if (dropNotes.length) lines.push('', '## What the bass does in the drops', ...dropNotes.map(line => '- ' + line));
  const arrangement = arrangementLines(report.elementIdentifier, includeSections ? null : time);
  if (arrangement.length) lines.push('', '## Arrangement changes', ...arrangement.map(line => '- ' + line));
  if (includeSections && report.elementIdentifier.comparison.length) {
    lines.push('', '## Element comparison', ...comparisonLines(report.elementIdentifier).map(line => '- ' + line));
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
          : 'Local RMS ' + e.beforeRmsDbfs + ' → ' + e.afterRmsDbfs + ' dBFS, below-250 Hz share '
            + (e.lowBandBeforeShare * 100).toFixed(0) + '% → ' + (e.lowBandAfterShare * 100).toFixed(0)
            + '%, ' + e.sectionDeficitDb + ' dB below the loudest region';
      lines.push('- ' + formatTime(event.seconds) + ' · ' + measure + '.');
    }
  }
  const chords = (chart.length ? chart : tonal.chords).filter(chord => overlaps(chord.startSeconds, chord.endSeconds) && chord.chord);
  if (chords.length) {
    lines.push('', chart.length ? '## User-supplied chord chart' : '## Timed chord candidates');
    const displayed = includeSections ? chords.filter(chord => chord.endSeconds - chord.startSeconds >= .5) : chords;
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
  lines.push(...bandBrief(includeSections ? null : time));
  lines.push(...productionBrief(includeSections ? null : time));
  lines.push('', '## Element Identifier');
  for (const section of describeElements(report.elementIdentifier, includeSections ? null : time)) {
    lines.push('', '### ' + section.title, ...section.lines.slice(0, 7).map(text => '- ' + text));
  }
  lines.push(...layerBrief(includeSections ? null : time));
  const sharedPins = [...pins].filter(pin => overlaps(pin.seconds, pin.seconds)).sort((a, b) => a.seconds - b.seconds);
  if (sharedPins.length) lines.push('', '## Listening pins', ...sharedPins.map(pin =>
    '- ' + formatTime(pin.seconds) + (pin.comment ? ' · ' + pin.comment : '')
    + (pin.good ? ' · sounds good ' + pin.good + '/5' : '') + (pin.catchy ? ' · catchy ' + pin.catchy + '/5' : '')));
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
  const {elementMeasurements, dropBassMotion, ...cleanReport} = report;
  return {...cleanReport, bandComparisons: bandReferences, alignedComparison: alignment, pins: [...pins].sort((a, b) => a.seconds - b.seconds).map(pin => ({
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
    const ratings = document.createElement('div');
    ratings.className = 'pin-ratings';
    for (const [key, title] of [['good', 'Sounds good'], ['catchy', 'Catchy']]) {
      const label = document.createElement('label'), select = document.createElement('select');
      label.textContent = title + ' ';
      select.setAttribute('aria-label', title + ' rating for pin ' + (index + 1));
      select.add(new Option('Unrated', ''));
      for (let rating = 1; rating <= 5; rating++) select.add(new Option(rating + '/5', rating));
      select.value = pin[key] ?? '';
      select.addEventListener('change', () => {
        if (select.value) pin[key] = Number(select.value);
        else delete pin[key];
      });
      label.append(select);
      ratings.append(label);
    }
    row.append(jump, comment, remove, ratings);
    return row;
  });
  $('pins').replaceChildren(...rows);
  if (focusPin) {
    const index = [...pins].sort((a, b) => a.seconds - b.seconds).indexOf(focusPin);
    rows[index].querySelector('input').focus({preventScroll: true});
  }
}

function updateLayers() {
  report.musicLayers = buildMusicLayers(report, chart, stems.map(({elementMeasurements, bassMotion, ...stem}) => stem), chartKey);
  rebuildElementReport();
  const {harmony, pitch, groove, stems: stemLayers, arrangement} = report.musicLayers;
  const sections = [
    ['Harmonic loops and voice-leading', [harmony.source,
      ...harmony.loops.slice(0, 4).map(loop => loop.chords.join(' → ') + ' · '
        + loop.occurrences.length + ' passes · ' + loop.coveragePercent + '% of track · '
        + loop.meanSemitones + ' semitones minimum mean motion'
        + (loop.commonPitchClasses.length ? ' · shared ' + loop.commonPitchClasses.join(', ') : '')),
      ...(!harmony.loops.length ? ['No repeated chord sequence met the analysis threshold.'] : [])]],
    ['Pitch and recurring motifs', ['Mix pitch estimates · ' + pitch.noteCount + ' notes',
      ...pitch.motifs.slice(0, 3).map(motif => motif.intervals.join(', ') + ' semitone intervals · '
        + motif.occurrences.length + ' occurrences')]],
    ['Arrangement contrast', [...arrangement.contrasts, ...arrangement.repeatContrasts].slice(0, 4)
      .map(item => item.occurrences.slice(0, 4).map(row => stamp(row.startSeconds) + ' · ' + row.rmsDbfs + ' dBFS'
        + (row.lowBandShare === null ? '' : ', bass share ' + Math.round(row.lowBandShare * 100) + '%')).join(' → '))],
    ['Bass and groove', [groove.status === 'estimated' ? 'Mix onset phases · '
      + groove.quarterBeatPhaseCounts.join(' / ') + ' across the four subdivisions'
      : 'Beat-grid measurements unavailable.',
    ...stemLayers.map(stem => stem.role + ' · ' + stem.onsets.length + ' onsets'
      + (stem.pitch.noteCount ? ' · ' + stem.pitch.noteCount + ' pitched events' : ''))]],
  ];
  $('layers').replaceChildren(...sections.map(([title, observations]) => {
    const details = document.createElement('details'), summary = document.createElement('summary');
    const list = document.createElement('ul');
    summary.textContent = title;
    for (const text of observations.length ? observations : ['No comparable repeated passages detected.']) {
      const item = document.createElement('li');
      item.textContent = text;
      list.append(item);
    }
    details.append(summary, list);
    return details;
  }));
  sync();
  $('stems').replaceChildren(...stems.map(stem => {
    const item = document.createElement('li'), remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', 'Remove ' + stem.role + ' stem');
    remove.addEventListener('click', () => {
      stems = stems.filter(candidate => candidate !== stem);
      updateLayers();
    });
    item.append(document.createTextNode(stem.role + ' · ' + stem.filename + ' '), remove);
    return item;
  }));
}

function layerBrief(time) {
  const {harmony, pitch, arrangement, stems: stemLayers, groove} = report.musicLayers;
  const near = occurrence => time === null || (occurrence.startSeconds < time + 7 && occurrence.endSeconds > time - 7);
  const lines = ['', '## Musical layers', 'Harmonic analysis source: ' + harmony.source + '.'];
  for (const loop of harmony.loops.filter(loop => loop.occurrences.some(near)).slice(0, 3)) {
    lines.push('- ' + loop.chords.join(' → ') + ' · ' + loop.occurrences.length + ' passes · '
      + loop.coveragePercent + '% of track · minimum triad motion ' + loop.totalSemitones + ' semitones per cycle'
      + (loop.commonPitchClasses.length ? ' · theoretical common tones ' + loop.commonPitchClasses.join(', ') : '')
      + (loop.romanNumerals.length ? ' · ' + loop.romanNumerals[0].key + ': ' + loop.romanNumerals[0].progression.join('–') : '') + '.');
  }
  for (const comparison of [...arrangement.contrasts, ...arrangement.repeatContrasts]
    .filter(item => item.occurrences.some(near)).slice(0, 3)) {
    lines.push('- Matched passages: ' + comparison.occurrences.slice(0, 3).map(row =>
      stamp(row.startSeconds) + ' at ' + row.rmsDbfs + ' dBFS'
      + (row.lowBandShare === null ? '' : ', below 250 Hz ' + Math.round(row.lowBandShare * 100) + '%')
      + ', ' + row.onsetsPerSecond + ' onsets/s').join(' vs. ') + '.');
    const first = comparison.occurrences[0], second = comparison.occurrences[1];
    for (const [index, stem] of first.stems.entries()) {
      const later = second.stems[index];
      const delta = later.rmsDbfs - stem.rmsDbfs;
      if (Math.abs(delta) >= 3) lines.push('  - ' + stem.role + ' stem: ' + (delta > 0 ? '+' : '')
        + delta.toFixed(1) + ' dB RMS from ' + stamp(first.startSeconds) + ' to ' + stamp(second.startSeconds) + '.');
    }
  }
  for (const [source, metrics] of [['Mix pitch estimate', pitch], ...stemLayers.map(stem => [stem.role + ' stem', stem.pitch])]) {
    const motif = metrics.motifs.find(candidate => candidate.occurrences.some(near));
    if (motif) lines.push('- ' + source + ' motif intervals ' + motif.intervals.join(', ') + ' semitones at '
      + motif.occurrences.slice(0, 5).map(row => stamp(row.startSeconds)).join(', ') + '.');
  }
  if (groove.status === 'estimated' && time === null) lines.push('- Mix onsets by sixteenth-note phase on the estimated beat grid: '
    + groove.quarterBeatPhaseCounts.join(', ') + '.');
  if (stemLayers.length) lines.push('- Source-specific estimates from user-aligned stems: '
    + stemLayers.map(stem => stem.role + ' (' + stem.pitch.noteCount + ' pitched events, ' + stem.onsets.length + ' onsets)').join(', ') + '.');
  return lines;
}

$('chart-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!report) return;
  try {
    const key = $('chart-key').value.trim();
    const match = /^(\S+) (major|minor)$/i.exec(key);
    if (key && (!match || parsePitch(match[1]) === null)) throw new Error('Enter a key such as E minor or Db major.');
    chart = parseChart($('chart').value, report.durationSeconds);
    chartKey = match ? match[1] + ' ' + match[2].toLowerCase() : '';
    updateLayers();
    $('chart-status').textContent = chart.length ? 'Applied ' + chart.length + ' chart entries.' : 'Using estimated chords.';
  } catch (error) {
    $('chart-status').textContent = error.message;
  }
});

$('chart-clear').addEventListener('click', () => {
  if (!report) return;
  chart = [];
  chartKey = '';
  $('chart-form').reset();
  updateLayers();
  $('chart-status').textContent = 'Using estimated chords and key.';
});

$('stem-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!report || $('stem-submit').disabled) return;
  const file = $('stem-file').files[0];
  if (!file?.size || file.size > MAX_BYTES) {
    $('stem-status').textContent = 'Choose a nonempty audio file under 150 MB.';
    return;
  }
  const id = loadId, duration = report.durationSeconds, role = $('stem-role').value;
  $('stem-submit').disabled = true;
  $('stem-status').textContent = 'Analyzing stem…';
  let context;
  try {
    context = new AudioContext({sampleRate: 44100});
    const decoded = await context.decodeAudioData(await file.arrayBuffer());
    if (id !== loadId) return;
    if (Math.abs(decoded.duration - duration) > .25) throw new Error('Stem duration differs from the mix by more than 0.25 seconds.');
    if (decoded.length * decoded.numberOfChannels > MAX_SAMPLES) throw new Error('This stem exceeds the decoded sample limit.');
    const channels = Array.from({length: decoded.numberOfChannels}, (_, index) => decoded.getChannelData(index).slice());
    const job = new Worker(new URL('./worker.js', import.meta.url), {type: 'module'});
    stemWorker = job;
    function finish(data) {
      job.terminate();
      if (id !== loadId) return;
      stemWorker = null;
      $('stem-submit').disabled = false;
      if (!data.stem) {
        $('stem-status').textContent = data.error || 'Stem analysis stopped.';
        return;
      }
      const stem = {...data.stem, filename: file.name};
      audioSources.set(stem, file);
      stems = [...stems.filter(candidate => candidate.role !== role || candidate.filename !== file.name), stem];
      $('stem-file').value = '';
      updateLayers();
      $('stem-status').textContent = 'Analyzed ' + file.name + '.';
    }
    job.onmessage = ({data}) => finish(data);
    job.onerror = () => finish({});
    job.postMessage({role, rate: decoded.sampleRate, channels, dropRanges: role === 'bass' ? dropRanges(report) : undefined}, channels.map(channel => channel.buffer));
  } catch (error) {
    if (id === loadId) {
      stemWorker?.terminate();
      stemWorker = null;
      $('stem-submit').disabled = false;
      $('stem-status').textContent = error.name === 'EncodingError' ? 'This browser could not decode the stem.' : error.message;
    }
  } finally {
    await context?.close().catch(() => {});
  }
});

function bandTracks() {
  return [{...report.bandTimeline, fileName: report.fileName}, ...bandReferences];
}

function renderBandChart() {
  drawBandChart($('band-graph'), bandTracks());
  $('band-reading').textContent = 'Select a point in the graph to read exact levels. Selecting the main track also seeks playback.';
  updateAlignmentReferences();
  $('band-references').replaceChildren(...bandReferences.map(reference => {
    const row = document.createElement('li'), remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', 'Remove ' + reference.fileName);
    remove.addEventListener('click', () => {
      bandReferences = bandReferences.filter(track => track !== reference);
      renderBandChart();
      refreshElementComparisons();
    });
    row.append(document.createTextNode(reference.fileName + ' '), remove);
    return row;
  }));
}

$('band-graph').addEventListener('click', event => {
  if (!report) return;
  const tracks = bandTracks();
  const hit = bandChartPosition(event, $('band-graph'), tracks);
  if (!hit) return;
  if (hit.track === tracks[0]) {
    audio.currentTime = hit.seconds;
    $('align-main').value = hit.seconds.toFixed(3);
  } else {
    $('align-reference').value = String(bandReferences.indexOf(hit.track));
    $('align-other').value = hit.seconds.toFixed(3);
  }
  $('band-reading').textContent = hit.track.fileName + ' · ' + hit.point.startSeconds.toFixed(1) + ' s · '
    + hit.track.bandsHz.map(([lo, hi], i) => lo + '–' + hi + ' Hz ' + (hit.point.levelsDbfs[i] ?? 'unavailable')).join(' · ') + ' dBFS';
});

$('band-png').addEventListener('click', () => {
  const fileName = report.fileName;
  $('band-graph').toBlob(blob => {
    if (blob) download(blob, '-band-timeline.png', 'image/png', fileName);
  }, 'image/png');
});
$('band-csv').addEventListener('click', () => download(bandTimelineCsv(bandTracks()), '-band-timeline.csv', 'text/csv'));

$('band-files').addEventListener('change', async event => {
  const control = event.currentTarget;
  const files = [...control.files];
  control.value = '';
  if (!report || !files.length) return;
  const id = loadId, capacity = 5 - bandReferences.length;
  const failures = [];
  control.disabled = true;
  for (const file of files.slice(0, capacity)) {
    if (id !== loadId) return;
    $('band-status').textContent = 'Measuring ' + file.name + '…';
    let context;
    try {
      if (!file.size || file.size > MAX_BYTES) throw new Error('Choose a nonempty file under 150 MB.');
      context = new AudioContext({sampleRate: 44100});
      const audio = await context.decodeAudioData(await file.arrayBuffer());
      if (id !== loadId) return;
      if (audio.duration > MAX_SECONDS || audio.length * audio.numberOfChannels > MAX_SAMPLES) {
        throw new Error('This file exceeds the decoded audio limit.');
      }
      const channels = Array.from({length: audio.numberOfChannels}, (_, i) => audio.getChannelData(i).slice());
      const timeline = await new Promise((resolve, reject) => {
        const job = new Worker(new URL('./worker.js', import.meta.url), {type: 'module'});
        const finish = (error, result) => {
          job.terminate();
          cancelBandJob = null;
          if (error) reject(error);
          else resolve(result);
        };
        cancelBandJob = () => finish(null, null);
        job.onmessage = ({data}) => finish(data.error ? new Error(data.error) : null, data);
        job.onerror = () => finish(new Error('The analysis worker stopped.'));
        try {
          job.postMessage({bandComparison: true, channels, rate: audio.sampleRate}, channels.map(channel => channel.buffer));
        } catch (error) {
          finish(error);
        }
      });
      if (id !== loadId) return;
      const reference = {...timeline.bandTimeline, fileName: file.name};
      comparisonTimelines.set(reference, timeline.elementTimeline);
      audioSources.set(reference, file);
      bandReferences.push(reference);
      renderBandChart();
      refreshElementComparisons();
    } catch (error) {
      if (id !== loadId) return;
      failures.push(file.name + ': ' + (error.name === 'EncodingError' ? 'This browser could not decode the file.' : error.message));
    } finally {
      await context?.close().catch(() => {});
    }
  }
  if (id !== loadId) return;
  control.disabled = false;
  $('band-status').textContent = [
    files.length > capacity ? 'The chart supports five comparison tracks. Remove a track to add another.' : '',
    ...failures,
  ].filter(Boolean).join(' ');
});

function bandBrief(seconds) {
  const tracks = bandTracks();
  const lines = ['', '## Absolute frequency-band levels'];
  if (seconds !== null) {
    const point = report.bandTimeline.points[Math.min(report.bandTimeline.points.length - 1, Math.floor(seconds / report.bandTimeline.intervalSeconds))];
    if (point) lines.push('- At ' + point.startSeconds.toFixed(1) + ' s (dBFS): ' + report.bandTimeline.bandsHz
      .map(([lo, hi], i) => lo + '–' + hi + ' Hz ' + (point.levelsDbfs[i] ?? 'unavailable')).join(', ') + '.');
    return lines;
  }
  lines.push('Absolute dBFS, no per-track normalization. Comparisons use elapsed time from each file’s start.');
  for (const track of tracks) {
    lines.push('- ' + track.fileName + ' median levels: ' + track.summary.map(({bandHz, medianDbfs}) =>
      bandHz.join('–') + ' Hz ' + (medianDbfs === null ? 'unavailable' : medianDbfs + ' dBFS')).join(', ') + '.');
  }
  return lines;
}

const bandColumn = ([lo, hi]) => lo + '-' + hi + '_Hz';
const signed = value => value == null ? '—' : (value > 0 ? '+' : '') + value.toFixed(2);
const numeric = value => value == null ? '—' : value.toFixed(2);

function updateAlignmentReferences() {
  const select = $('align-reference');
  const previous = bandReferences[Number(select.value)];
  select.replaceChildren(new Option(bandReferences.length ? 'Choose a reference' : 'Add a comparison file above', ''));
  bandReferences.forEach((reference, i) => select.add(new Option(reference.fileName, String(i))));
  if (alignedReference && !bandReferences.includes(alignedReference)) {
    alignedReference = null;
    alignment = null;
    $('align-result').hidden = true;
    $('align-status').textContent = 'The aligned reference was removed.';
  }
  const selected = alignedReference ?? previous;
  select.value = selected && bandReferences.includes(selected) ? String(bandReferences.indexOf(selected)) : '';
  select.disabled = !bandReferences.length;
  $('align-submit').disabled = !bandReferences.length;
}

function renderProduction() {
  const timeline = report.punchTimeline;
  drawPunch($('punch-plot'), timeline);
  $('punch-status').textContent = 'Short-term LUFS uses a trailing three-second window. RMS, sample peak and crest factor use half-second windows.'
    + (timeline.loudnessStatus === 'available' ? '' : ' LUFS unavailable for this file (' + timeline.loudnessStatus + ').');
  const select = $('transition-select');
  select.replaceChildren();
  report.transitionProfiles.profiles.forEach((profile, i) =>
    select.add(new Option(stamp(profile.seconds) + ' · ' + displayTaxonomy(profile), String(i))));
  const available = select.options.length > 0;
  select.disabled = !available;
  $('transition-seek').disabled = !available;
  $('transition-csv').disabled = !available;
  renderTransition();
}

function renderTransition() {
  const profile = report.transitionProfiles.profiles[Number($('transition-select').value)];
  const table = $('transition-table');
  table.replaceChildren();
  $('transition-elements').replaceChildren();
  if (!profile) {
    $('transition-summary').textContent = 'No drop or breakdown met the detection thresholds.';
    return;
  }
  $('transition-summary').textContent = displayTaxonomy(profile) + ' at ' + profile.seconds.toFixed(2) + ' s'
    + (profile.rmsJumpDb === null ? '' : ' · RMS change ' + signed(profile.rmsJumpDb) + ' dB')
    + (profile.classification?.reasons.length ? ' · ' + profile.classification.reasons.join(' ') : '');
  $('transition-elements').replaceChildren(...(profile.elementEvidence ?? []).map(evidence => {
    const item = document.createElement('li');
    item.textContent = evidence.label + ' · ' + evidence.densityBefore.toFixed(1) + ' → ' + evidence.densityAfter.toFixed(1) + '/s';
    return item;
  }));
  function row(values, header = false) {
    const tr = document.createElement('tr');
    values.forEach((value, index) => {
      const cell = document.createElement(header || index === 0 ? 'th' : 'td');
      if (header || index === 0) cell.scope = header ? 'col' : 'row';
      cell.textContent = value;
      tr.append(cell);
    });
    return tr;
  }
  const thead = document.createElement('thead'), tbody = document.createElement('tbody');
  const timing = window => window ? ' · ' + window.startSeconds.toFixed(2) + '–' + window.endSeconds.toFixed(2) + 's' : '';
  thead.append(row(['Band / level', 'Before dBFS' + timing(profile.before), 'After dBFS' + timing(profile.after),
    'Held dBFS' + timing(profile.hold), 'After Δ dB', 'Held Δ dB'], true));
  report.transitionProfiles.bandsHz.forEach(([lo, hi], i) => tbody.append(row([
    lo + '–' + hi + ' Hz', numeric(profile.before?.levelsDbfs[i]), numeric(profile.after?.levelsDbfs[i]),
    numeric(profile.hold?.levelsDbfs[i]), signed(profile.afterMinusBeforeDb?.[i]), signed(profile.holdMinusBeforeDb?.[i]),
  ])));
  tbody.append(row(['RMS', numeric(profile.before?.rmsDbfs), numeric(profile.after?.rmsDbfs),
    numeric(profile.hold?.rmsDbfs), signed(profile.rmsJumpDb),
    signed(profile.hold && profile.before ? profile.hold.rmsDbfs - profile.before.rmsDbfs : null)]));
  table.append(thead, tbody);
}

$('align-use-playhead').addEventListener('click', () => { $('align-main').value = audio.currentTime.toFixed(3); });
$('align-reference').addEventListener('change', () => { $('align-other').value = '0'; });
$('align-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!report || !$('align-reference').value) return;
  const reference = bandReferences[Number($('align-reference').value)];
  const main = $('align-main').valueAsNumber, other = $('align-other').valueAsNumber;
  if (!reference || !Number.isFinite(main) || !Number.isFinite(other) || main < 0 || other < 0
    || main >= report.bandTimeline.durationSeconds || other >= reference.durationSeconds) {
    $('align-status').textContent = 'Choose one anchor within each track.';
    return;
  }
  const candidate = alignBands(report.bandTimeline, reference, main, other);
  if (!candidate.points.length) {
    $('align-status').textContent = 'These anchors leave too little overlapping audio.';
    return;
  }
  alignment = {...candidate, mainFileName: report.fileName};
  alignedReference = reference;
  drawAlignedBands($('align-plot'), alignment);
  $('align-result').hidden = false;
  refreshElementComparisons();
  $('align-status').textContent = 'Main ' + main.toFixed(2) + ' s aligned with ' + reference.fileName + ' at ' + other.toFixed(2) + ' s.';
});

function exportProductionPng(canvas, suffix) {
  const name = report.fileName;
  canvas.toBlob(blob => { if (blob) download(blob, suffix, 'image/png', name); }, 'image/png');
}
$('align-png').addEventListener('click', () => exportProductionPng($('align-plot'), '-aligned-bands.png'));
$('punch-png').addEventListener('click', () => exportProductionPng($('punch-plot'), '-loudness-punch.png'));
$('transition-select').addEventListener('change', renderTransition);
$('transition-seek').addEventListener('click', () => {
  const profile = report.transitionProfiles.profiles[Number($('transition-select').value)];
  if (profile) audio.currentTime = profile.seconds;
});

function alignedCsv(aligned) {
  const {bandsHz, points, mainFileName, referenceFileName, mainAnchorSeconds, referenceAnchorSeconds} = aligned;
  const bands = bandsHz.map(bandColumn);
  return productionCsv(['main_track', 'reference_track', 'main_anchor_seconds', 'reference_anchor_seconds',
    'relative_start_seconds', 'relative_end_seconds', ...bands.map(band => band + '_delta_dB'),
    ...bands.map(band => band + '_main_dBFS'), ...bands.map(band => band + '_reference_dBFS')],
  points.map(point => [mainFileName, referenceFileName, mainAnchorSeconds, referenceAnchorSeconds, point.startSeconds,
    point.endSeconds, ...point.differenceDb, ...point.mainLevelsDbfs, ...point.referenceLevelsDbfs]));
}
$('align-csv').addEventListener('click', () => download(alignedCsv(alignment), '-aligned-bands.csv', 'text/csv'));

function transitionsCsv({profiles, bandsHz}) {
  const fields = ['before', 'after', 'hold'];
  const headers = fields.flatMap(field => [
    field + '_start_seconds', field + '_end_seconds', field + '_rms_dBFS', field + '_sample_peak_dBFS',
    ...bandsHz.map(band => field + '_' + bandColumn(band) + '_dBFS'),
  ]);
  return productionCsv(['type', 'seconds', 'rms_jump_dB', ...headers], profiles.map(profile => [
    profile.type, profile.seconds, profile.rmsJumpDb, ...fields.flatMap(field => {
      const window = profile[field];
      return window ? [window.startSeconds, window.endSeconds, window.rmsDbfs, window.samplePeakDbfs, ...window.levelsDbfs]
        : Array(4 + bandsHz.length).fill(null);
    }),
  ]));
}
$('transition-csv').addEventListener('click', () =>
  download(transitionsCsv(report.transitionProfiles), '-transitions.csv', 'text/csv'));

function punchCsv(timeline) {
  return productionCsv(['start_seconds', 'end_seconds', 'short_term_LUFS_at_end', 'rms_dBFS', 'sample_peak_dBFS', 'crest_dB'],
    timeline.points.map(point => [
      point.startSeconds, point.endSeconds, point.shortTermLufs, point.rmsDbfs, point.samplePeakDbfs, point.crestDb,
    ]));
}
$('punch-csv').addEventListener('click', () => download(punchCsv(report.punchTimeline), '-loudness-punch.csv', 'text/csv'));

function productionBrief(seconds) {
  const lines = ['', '## Production measurements'];
  const timeline = report.punchTimeline;
  if (seconds !== null) {
    const reading = timeline.points.find(row => row.startSeconds <= seconds && row.endSeconds > seconds);
    if (reading) lines.push('- At ' + reading.startSeconds.toFixed(1) + ' s: ' + numeric(reading.shortTermLufs)
      + ' LUFS at window end, ' + reading.rmsDbfs + ' dBFS RMS, ' + reading.samplePeakDbfs + ' dBFS sample peak, '
      + numeric(reading.crestDb) + ' dB crest.');
  }
  const transitions = report.transitionProfiles.profiles.filter(row => seconds === null || Math.abs(row.seconds - seconds) < 7);
  for (const profile of transitions) {
    const deltas = report.transitionProfiles.bandsHz.map((band, i) => ({
      band, after: profile.afterMinusBeforeDb?.[i], held: profile.holdMinusBeforeDb?.[i],
    })).filter(item => item.after != null).sort((a, b) => Math.abs(b.after) - Math.abs(a.after)).slice(0, 2);
    lines.push('- ' + displayTaxonomy(profile) + ' at ' + profile.seconds.toFixed(2) + ' s · fixed-window RMS Δ ' + signed(profile.rmsJumpDb)
      + ' dB' + deltas.map(({band, after, held}) => ' · ' + band.join('–') + ' Hz ' + signed(after) + ' dB'
        + (held == null ? '' : ' (' + signed(held) + ' dB held)')).join('') + '.');
  }
  if (alignment) {
    const relative = seconds === null ? 0 : seconds - alignment.mainAnchorSeconds;
    const point = alignment.points.find(row => row.startSeconds <= relative && row.endSeconds > relative);
    if (point) lines.push('- Aligned against ' + alignment.referenceFileName + ' at ' + relative.toFixed(2)
      + ' s relative to anchors, main minus reference: ' + alignment.bandsHz
        .map((band, i) => band.join('–') + ' Hz ' + signed(point.differenceDb[i]) + ' dB').join(', ') + '.');
  }
  return lines;
}

function pngFile(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob);
    else reject(new Error('A chart could not be rendered.'));
  }, 'image/png'));
}

$('complete-report').addEventListener('click', async () => {
  if (!report) return;
  const status = $('complete-status'), button = $('complete-report');
  if ($('band-files').disabled || $('stem-submit').disabled) {
    status.textContent = 'Wait for the comparison files or stem to finish analyzing, then try again.';
    return;
  }

  const id = loadId;
  const controller = new AbortController();
  completeReportController = controller;
  button.disabled = true;
  status.textContent = 'Preparing report…';
  try {
    const snapshot = exportReport();
    const tracks = bandTracks();
    const manifest = [];
    const files = [];
    function add(path, data, description) {
      files.push({path, data});
      manifest.push({path, description, ...(data instanceof File ? {originalFileName: data.name, bytes: data.size} : {})});
    }
    const fileName = safeFileName(snapshot.fileName, 'track');
    add('START-HERE.md', brief(true), 'Whole-track listening brief for Sammy.');
    add('listening-moment.md', brief(false), 'Listening context at the playhead when the ZIP was requested.');
    add('element-identifier.md', elementsMarkdown(snapshot.elementIdentifier), 'Sound description, candidate elements, timing, and evidence.');
    add('data/analysis.json', JSON.stringify(snapshot, null, 2), 'Full analysis, comparison measurements, applied chart, stem results, and pins.');
    add('data/band-timeline.csv', bandTimelineCsv(tracks), 'Absolute frequency-band levels for the mix and comparison tracks.');
    add('data/loudness-punch.csv', punchCsv(snapshot.punchTimeline), 'Time series for short-term LUFS, RMS, sample peak and crest.');
    add('data/transitions.csv', transitionsCsv(snapshot.transitionProfiles), 'Before, after and held measurements for each profiled transition.');

    if (mainSource) add('audio/main/' + safeFileName(mainSource.name), mainSource, 'Original main audio file.');
    bandReferences.forEach((reference, index) => {
      const file = audioSources.get(reference);
      if (file) add('audio/comparisons/' + (index + 1) + '-' + safeFileName(file.name), file, 'Original comparison audio.');
    });
    stems.forEach((source, index) => {
      const file = audioSources.get(source);
      if (file) add('audio/stems/' + (index + 1) + '-' + source.role + '-' + safeFileName(file.name), file,
        'Original aligned stem, role ' + source.role + '.');
    });
    if (chart.length) {
      add('data/timed-chord-chart.txt', chart.map(row => row.startSeconds + ' ' + (row.chord ?? 'N')).join('\n') + '\n',
        'Applied chord input, in seconds. The supplied key, if any, is recorded in analysis.json.');
    }
    if (snapshot.alignedComparison) {
      add('data/aligned-bands.csv', alignedCsv(snapshot.alignedComparison), 'Signed band differences and source levels after A/B alignment.');
    }

    // Capture every canvas before yielding so editing the session cannot alter this bundle.
    const charts = [
      ['charts/listening-map.png', renderListeningMap(snapshot, mapData), 'Waveform, spectrogram, section markers, and pins.'],
      ['charts/band-timeline.png', $('band-graph'), 'Absolute band levels on shared time and level scales.'],
      ['charts/loudness-punch.png', $('punch-plot'), 'Short-term loudness, sample levels, and crest factor.'],
    ];
    if (snapshot.alignedComparison) charts.push(['charts/aligned-bands.png', $('align-plot'), 'Signed A/B frequency-band differences.']);
    const images = await Promise.all(charts.map(async ([path, canvas, description]) =>
      [path, await pngFile(canvas), description]));
    controller.signal.throwIfAborted();
    for (const image of images) add(...image);

    const index = '# Report for Sammy\n\nStart with START-HERE.md for the listening brief. Use the charts for a visual overview and data/analysis.json for detailed evidence.\n\n'
      + manifest.map(({path, description}) => '- `' + path.replaceAll('`', '') + '` · ' + description).join('\n') + '\n';
    files.unshift({path: 'README.md', data: index}, {
      path: 'manifest.json', data: JSON.stringify({mainTrack: snapshot.fileName, schemaVersion: snapshot.schemaVersion, files: manifest}, null, 2) + '\n',
    });
    let lastPercent = -1;
    const archive = await makeZip(files, fraction => {
      const percent = Math.floor(fraction * 100);
      if (id === loadId && lastPercent !== percent) {
        lastPercent = percent;
        status.textContent = 'Assembling ZIP… ' + percent + '%';
      }
    }, controller.signal);
    if (id !== loadId) return;
    download(archive, '-complete-report-for-sammy.zip', 'application/zip', fileName);
    status.textContent = 'Complete report downloaded.';
  } catch (error) {
    if (id === loadId) status.textContent = 'Could not create the ZIP. ' + error.message;
  } finally {
    if (id === loadId) {
      completeReportController = null;
      button.disabled = false;
    }
  }
});

function renderElements() {
  const data = report.elementIdentifier;
  const grid = data.rhythmReference;
  $('elements-scope').textContent = (elementPlayhead === null ? 'Whole track' : 'Around ' + elementPlayhead.toFixed(2) + ' s')
    + ' · ' + (grid.status === 'estimated' ? grid.bpm.toFixed(1) + ' BPM (' + grid.source + ')'
      : 'Beat grid unresolved. You can set a rhythm reference below.');
  function item(text) {
    const row = document.createElement('li');
    row.textContent = text;
    return row;
  }
  $('elements-coverage').replaceChildren(...coverageLines(data.coverage).map(item), item(gridSanityLine(data.sources[0])));
  const table = $('element-timeline');
  const row = (values, header = false) => {
    const tr = document.createElement('tr');
    values.forEach((value, i) => {
      const cell = document.createElement(header || i === 0 ? 'th' : 'td');
      if (header || i === 0) cell.scope = header ? 'col' : 'row';
      cell.textContent = value;
      tr.append(cell);
    });
    return tr;
  };
  const thead = document.createElement('thead'), tbody = document.createElement('tbody');
  thead.append(row(['Family / confidence', ...data.sections.map(section => 'S' + section.id + ' · ' + stamp(section.startSeconds))], true));
  for (const family of data.elements) tbody.append(row([
    familyLabel(family) + ' · ' + Math.round(family.confidence * 100) + '%',
    ...family.sections.map(section => section.attackCount ? section.densityPerSecond.toFixed(1) : '·'),
  ]));
  table.replaceChildren(thead, tbody);
  const dropList = $('element-drop-phrases');
  const cards = data.dropPhrases.flatMap(drop => {
    if (elementPlayhead !== null && (elementPlayhead < drop.startSeconds - 7 || elementPlayhead > drop.endSeconds + 7)) return [];
    const card = document.createElement('details'), title = document.createElement('summary');
    card.open = Boolean(drop.callAndResponse || drop.strongestWobble);
    title.textContent = 'Drop at ' + drop.startSeconds.toFixed(2) + ' s'
      + (drop.callAndResponse ? ' · A/B/A/B candidate' : '');
    const facts = document.createElement('p');
    facts.textContent = dropPhraseLines({...data, dropPhrases: [drop]}).slice(0, 2).join(' ');
    card.append(title, facts);
    if (drop.callAndResponse) {
      const buttons = document.createElement('div');
      buttons.className = 'actions';
      for (const phrase of drop.callAndResponse.phrases) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = 'Play ' + phrase.label + ' at ' + phrase.startSeconds.toFixed(2) + ' s';
        button.addEventListener('click', () => {
          audio.currentTime = phrase.startSeconds;
          audio.play().catch(() => {});
        });
        buttons.append(button);
      }
      card.append(buttons);
    }
    return [card];
  });
  dropList.replaceChildren(...cards);
  $('element-drop-section').hidden = !cards.length;
  $('element-arrangement').replaceChildren(...arrangementLines(data, elementPlayhead).map(item));
  $('element-comparison').hidden = !data.comparison.length;
  $('element-comparison-lines').replaceChildren(...comparisonLines(data).map(item));
  $('elements-results').replaceChildren(...describeElements(data, elementPlayhead).map(({title, lines}, index) => {
    const group = document.createElement('details'), summary = document.createElement('summary'), list = document.createElement('ul');
    group.open = index === 0 || title === 'Production cues';
    summary.textContent = title;
    list.append(...lines.map(item));
    group.append(summary, list);
    return group;
  }));
  $('elements-methods').replaceChildren(...data.methods.map(item));
}

$('elements-moment').addEventListener('click', () => {
  if (!report) return;
  elementPlayhead = audio.currentTime;
  renderElements();
});
$('elements-track').addEventListener('click', () => {
  if (!report) return;
  elementPlayhead = null;
  renderElements();
});
$('elements-download').addEventListener('click', () => {
  if (report) download(elementsMarkdown(report.elementIdentifier), '-element-identifier.md', 'text/markdown');
});
$('element-grid-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!report) return;
  const bpm = $('element-bpm').valueAsNumber, firstBeatOffsetSeconds = $('element-downbeat').valueAsNumber;
  const beatsPerBar = $('element-meter').valueAsNumber;
  if (!(bpm >= 20 && bpm <= 400) || !(firstBeatOffsetSeconds >= 0 && firstBeatOffsetSeconds < report.durationSeconds)
    || !Number.isInteger(beatsPerBar) || beatsPerBar < 1 || beatsPerBar > 16) {
    $('element-grid-status').textContent = 'Enter a valid tempo, meter, and downbeat within the track.';
    return;
  }
  elementReference = {bpm, firstBeatOffsetSeconds, beatsPerBar, barLengthSeconds: 60 * beatsPerBar / bpm, status: 'estimated'};
  rebuildElementReport();
  $('element-grid-status').textContent = 'Rhythm reference applied to Element Identifier.';
});
$('element-grid-reset').addEventListener('click', () => {
  if (!report) return;
  elementReference = null;
  $('element-grid-form').reset();
  rebuildElementReport();
  $('element-grid-status').textContent = 'Automatic rhythm reference restored.';
});

function displayTaxonomy(profile) {
  return (profile.classification?.type ?? profile.type).replaceAll('_', '-');
}

function rebuildElementReport() {
  const base = {...report, transitionProfiles: baseTransitionProfiles};
  const data = buildElementReport(base, stems, elementReference, chart);
  const bass = stems.find(stem => stem.role === 'bass' && stem.bassMotion);
  data.dropPhrases = analyzeDropPhrases(report.dropBassMotion, bass && {filename: bass.filename, tracks: bass.bassMotion},
    elementReference?.bpm ?? report.musicalTime.bpm);
  data.dropPhraseTiming = elementReference ? 'user-supplied tempo' : report.musicalTime.status === 'estimated'
    ? 'estimated tempo' : 'tentative tempo candidate';
  data.methods.push('Drop bass checks use 25 ms updates of 32–145 Hz and 145–640 Hz energy. A recurring body-to-sub ratio is a wobble candidate; with a mix, other instruments may contribute. A/B/A/B compares recurring bass spectral contours on equal-length phrases using the tempo period. It suggests a call and response without identifying a particular synthesizer or processing chain.');
  const original = baseTransitionProfiles.profiles;
  const originalTimes = new Set(original.map(profile => profile.seconds));
  const extra = data.sectionBoundaries.filter(boundary => boundary.classification.type === 'stop_and_slam'
    && !originalTimes.has(boundary.seconds));
  // Measure supplemental boundaries without changing any original profile or its windows.
  const neighbors = [...original, ...extra.map(row => ({seconds: row.seconds, type: 'stop_and_slam'}))]
    .sort((a, b) => a.seconds - b.seconds);
  const supplemental = extra.length ? profileTransitions(base, neighbors).profiles.filter(row => row.type === 'stop_and_slam') : [];
  report.transitionProfiles = {...baseTransitionProfiles, profiles: [...original, ...supplemental]
    .sort((a, b) => a.seconds - b.seconds)
    .map(profile => profileElementEvidence(profile, data.sectionBoundaries))};
  report.elementIdentifier = data;
  lab.update(chart,chartKey,elementReference);
  refreshElementComparisons();
}

function refreshElementComparisons() {
  const data = report.elementIdentifier;
  data.comparison = bandReferences.flatMap(reference => {
    const timeline = comparisonTimelines.get(reference);
    if (!timeline) return [];
    return [{
      mainTrack: report.fileName, referenceTrack: reference.fileName,
      ...compareElements(data, timeline, reference === alignedReference ? alignment : null, report.durationSeconds, reference.durationSeconds),
    }];
  });
  renderElements();
}
