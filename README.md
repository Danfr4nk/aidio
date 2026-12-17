# Aidio

A browser-based listening studio for sharing music analysis with Sammy. Choose or drop an audio file, play it while analysis runs, then seek through candidate sections. Copy a compact report around the current playhead into Sammy’s chat, download a whole-track Markdown brief, or attach the detailed JSON for questions that need timestamped measurements. Tap the waveform or use **Pin this moment** to capture a listening point and add a comment. Pins stay with the current track until you load another file.

Audio is decoded in the browser and analyzed in a Web Worker. Playback uses a local object URL. The app has no backend, account requirement, API key, or audio upload endpoint. Audio format support follows the browser. WAV and MP3 are good starting points. The app limits input to 150 MB, 20 minutes and 100 million decoded samples across all channels.

## GitHub Pages

Push the project to the repository's `main` branch and select **Settings → Pages → Source → GitHub Actions**. Run **Deploy Aidio to GitHub Pages** from Actions if the initial push occurred before selecting the source. The deployment URL appears in the workflow's `github-pages` environment. The app also works with Pages configured to publish the `/docs` folder from a branch.

## Local preview

Run `python -m http.server 3000 --directory docs` from this directory and visit `http://localhost:3000`.

## Listening exports

The schema v2 JSON preserves the v1 measurements. Section `start` and `end` still report the original boundary detections. Use `startSeconds` and `endSeconds` for the nearest-bar listening ranges, with the beginning and end of the audio retained. Musical positions use a four-beat assumption and are null when a beat grid could not be estimated.

The JSON adds evidence-backed events, phrase changes, predominant-pitch notes and user pins. The 1600 × 900 listening map PNG plots section lines, waveform, log-frequency spectrogram, bars, seconds, events and pins. The worker collects the waveform and spectral map data while analyzing the track, so downloading the PNG uses the stored results.

## What the report contains

- Global sample peak, RMS, crest factor, per-channel signal levels, near-full-scale samples, and stereo correlation.
- Onset timestamps, tempo candidates, and an estimated constant-tempo beat grid.
- Key candidates and chroma, one-second chord candidates, and approximately 20 ms dominant spectral pitch observations.
- Global frequency-band energy, centroid, bandwidth, rolloff, and flatness, with timestamped spectral features.
- Candidate section boundaries and per-section summaries.
- Methods and interpretation limits for each feature family.

Tempo, key, chord and section labels are heuristic. Both dominant spectral pitch and the confidence-filtered predominant-pitch track can reflect a harmonic or accompaniment. The app does not extract lyrics, separate stems, or send audio or playback state into Sammy’s voice session. The handoff is explicit so you can control how much context Sammy receives.

## Listening exports (schema v2)

The JSON keeps the v1 measurement fields. Section `start` and `end` retain their v1 values. Use `startSeconds` and `endSeconds` for the bar-aligned boundaries, which preserve the exact track endpoints. Musical positions are one-based, with fractional beats. The grid assumes four beats per bar and leaves musical positions null when tempo evidence is insufficient.

Share the JSON for the phrase-by-phrase change log, timestamped events and their measurements, predominant-pitch notes, and your pins. A silence marker describes an onset gap or a low-level interval. Onset-only gaps can contain sustained sound. Use the listening map PNG for a visual overview of the waveform, spectrogram, bars, events, and pins. It is rendered from the same analysis run.

Use **Pin this moment** or tap the waveform, then add an optional comment. The pins belong to the loaded track and are included in both exports.

The timed `tonal` track adds bass-weighted major/minor chord candidates and register-balanced key candidates. Its margins are heuristic. The older `harmony` and `windows` fields remain available for compatibility. The brief uses question marks for low-margin chord estimates.

The musical grid reports tempo ambiguity and an assumed downbeat. Ambiguous tempos keep section boundaries in measured seconds. Repeat groups mark acoustically similar regions, with song roles left unresolved. For silence events, the quiet threshold must hold in every channel; a long interval without a detected onset is reported separately.

## Analysis layers

Aidio adds recurrent chord sequences and alternate endings, key-relative Roman progressions, theoretical common tones and minimum triadic pitch-class movement (including loop closure), pitch-interval and timing motifs, matched-passage production measurements, and groove statistics when a beat grid is usable. The detailed JSON includes these under `musicLayers`. Listening briefs include a compact selection.

Apply an optional timed chord chart as lines such as `0 Em` and `2.8 Bm/D`. It takes precedence in the added harmony layer, and the estimated track remains available in the original fields. Use `N` to mark regions without a chord. An optional key overrides the analysis-layer reference key.

Select aligned bass, drum, lead, backing, or other audio in **Analyze aligned stems**. Stem duration must match the mix within a quarter second. The user supplies alignment. Aidio measures stem pitch and energy directly, estimates bass/drum onset offsets, and compares stem levels across repeated passages. Pitch and onsets are estimates, and pitch-class voice-leading calculations describe theoretical triad movements. Two optional pin ratings record your judgments of how good and how catchy a moment sounds. The app does not infer a personal taste score. Audio and charts are handled on-device.

The export's `keyEstimate` identifies the register-balanced key ranking used in the listening studio, brief, and map. It also exposes agreement or disagreement with the legacy power-weighted chroma ranking. The original `tonal` and `harmony` fields remain available. A breakdown needs both a track-relative level deficit and a measured local fall in RMS or low-frequency share.

## Frequency-band comparison

The **Frequency bands over time** panel plots absolute dBFS for 23–65, 65–150, 150–350, 350–2,000, 2,000–4,500, and 4,500–11,000 Hz. Add up to five local comparison files for stacked traces on a common elapsed-time and level scale. Each starts at its own 0:00, with no gain normalization or beat alignment. Select a point to read its levels; selecting the main track seeks playback.

CSV and PNG downloads include all displayed files. Detailed JSON includes the half-second time series under `bandTimeline` and `bandComparisons`, and the brief includes band-level summaries. The chart clips its display at −70 dBFS while data exports retain levels down to −120 dBFS. Levels average channel powers, so opposing stereo channels do not cancel.

## Production comparison

**Section-aligned A/B** sets a time anchor on the main track and a reference from the frequency-band comparisons. The signed curve shows main minus reference over their common audio, with zero seconds at the chosen anchors. Enter seconds manually or pick a location in each absolute-frequency graph. Alignment is a fixed time offset, with no tempo warping or gain normalization. PNG and CSV exports are available.

**Transition profiles** compare measured band levels and RMS before, after, and later in each detected drop or breakdown. The nominal windows are −2 to 0 seconds, 0 to 2 seconds, and 2 to 6 seconds. Windows are clipped at neighboring profiled transitions and file endpoints. A CSV has the underlying window bounds and measurements.

**Loudness and punch** plots three-second short-term LUFS and half-second RMS, sample peak, and crest factor. The loudness computation is ungated and uses BS.1770 K-weighting for mono, stereo, quad, and 5.1 layouts. Sample peak excludes intersample overs. PNG and CSV exports are available.

The detailed JSON includes `alignedComparison`, `transitionProfiles`, and `punchTimeline`. The listening brief includes nearby or whole-track production measurements where applicable. All processing stays in the browser.

**Download complete report for Sammy (ZIP)**, at the bottom of the studio, bundles the listening brief and playhead notes, all available analysis JSON, CSV and charts, the applied timed chart, and the original mix, comparison tracks and stems. Start with `START-HERE.md`. The manifest describes each included file and the source audio names. If an A/B alignment has been applied, its CSV and PNG are included. The ZIP is assembled entirely on-device and contains the audio itself.

## Element Identifier

Use **Element Identifier** for a whole-track description or **Inspect playhead** for evidence near the current position. The report describes measured harmonic shape, note timing and register, periodic pitch/level/brightness movement, drum-like transients, relative accents, patterns, sectional changes, and production cues. A manual BPM, downbeat and meter can supply the rhythm reference when automatic timing is ambiguous.

Use **Analyze aligned stems** to add isolated synth, bass, lead or drums. A drum stem supports attack and decay measurements. A drum stem plus a pitched stem enables a kick-aligned ducking check. Mix and stem results are labeled by source. Waveform families describe spectral resemblance; oscillator models, wavetables, exact samples and effect chains cannot be determined uniquely from a rendered mix.

**Download element report** saves Markdown. Full per-note and per-hit measurements appear under `elementIdentifier` in the JSON. The listening brief summarizes the evidence and the one-click ZIP includes the standalone report. All processing runs on-device.

### Element timeline and comparisons

In Element Identifier, the timeline shows measured attacks per second across every detected section. Family confidence is the fraction of attacks whose existing rules were exceeded by at least 0.08 of band share. Values below 50% are marked weak. The listening brief starts with classified and unclassified coverage. The drum-pattern grid tests four sixteenth-note offsets and reports the offset and kick alignment. Sparse or ambiguous grids are labeled uncertain.

Transition profiles add element evidence and a classification while retaining their original measurement fields and event types. A stop-and-slam annotation needs a local low-band collapse and a simultaneous drop in a drum-family density. Original measurement windows stay intact. Boundary changes also appear in the timeline and brief.

When a comparison track is loaded, the brief and JSON show per-family presence, density and centroid shifts. Applied A/B anchors are used for the selected reference. Otherwise section overlap is approximate and based on fractional track duration. The one-click ZIP retains the same layout and includes these updates in the existing report files.

Under Element Identifier, **What the bass does in the drops** highlights recurring movement between sub and bass-body energy and contrasting phrases that recur A/B/A/B. Use the timestamped phrase buttons to audition each match. This is an additive analysis of already detected drop sections. It favors a supplied aligned bass stem where available and labels full-mix estimates separately. The drawn pattern is a candidate based on the measured spectral contours, so the original sound source or effect can still be uncertain.

## Drop Lab

Choose an audio file or try Night Shift, a locally synthesized 132 BPM example with a known F♯ minor chart and switchable drum score. Choose a bass return or anchor the local 4/4 grid at the playhead. Select any beat in the eight-bar display. The selected bar starts the two-bar loop. Use the range control to hear filtered versions of the mix. The Breakdown view compares the lead-in and entry at the same playback gain. It also shows a sixteenth-note drum estimate, attack timings, and bar changes. Theory plays root-position examples and a changed third. A supplied timed chart takes precedence.

Sound design maps residual band movement to a generated 16-frame wavetable. Each two-bar passage is sampled 32 times per beat. The mean two-beat pulse is removed, then each dB of deviation maps to eight CC74 steps around 64. The kit includes a 2,048-sample-per-frame PCM table, MIDI, rendered example, recipe and measurements. All examples are hypotheses. The transfer does not identify the original device or recover its automation. Filters are not stem separation. The mono analysis can lose out-of-phase material. Hit labels can confuse pitched bass and drums. Local beat refinement tests eighth-note alignment near the original tempo and does not solve half-time ambiguity.

Run the offline regression checks with Node 24 using `node test/drop-lab.mjs`.

## 3D visualizer

Use **Fly through the demo** or select **Open visualizer** in Drop Lab after processing a file. The canvas projects 3D geometry built from 96 logarithmic spectrum bands sampled at the same 20 ms hop as the analyzer. Rift and Tunnel look ahead along the song timeline. Orbit places the current spectrum at the equator with earlier and later frames on either side. Camera movement, colors and particle effects are artistic mappings. Pink marks in the scrubber show candidate bass entries.

Auto switches to Tunnel at a bass entrance, Orbit after four bars, then Rift after eight bars. Choose a scene manually to hold it. Drag to steer, pinch or scroll to zoom, tap the image to hide or restore controls, and use Inspect beat to open the corresponding local passage. Previous and next drop include a three-beat lead-in. The four-bar viewer loop follows the media player and is approximate. Use Drop Lab for audio-buffer loops.
