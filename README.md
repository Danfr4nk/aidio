# Aidio

A browser-based listening studio for sharing music analysis with Sammy. Choose or drop an audio file, play it while analysis runs, then seek through candidate sections. Copy a compact report around the current playhead into Sammy’s chat, download a whole-track Markdown brief, or attach the detailed JSON for questions that need timestamped measurements.

Audio is decoded in the browser and analyzed in a Web Worker. Playback uses a local object URL. The app has no backend, account requirement, API key, or audio upload endpoint. Audio format support follows the browser. WAV and MP3 are good starting points. The app limits input to 150 MB, 20 minutes and 100 million decoded samples across all channels.

## GitHub Pages

Push the project to the repository's `main` branch and select **Settings → Pages → Source → GitHub Actions**. Run **Deploy Aidio to GitHub Pages** from Actions if the initial push occurred before selecting the source. The deployment URL appears in the workflow's `github-pages` environment. The app also works with Pages configured to publish the `/docs` folder from a branch.

## Local preview

Run `python -m http.server 3000 --directory docs` from this directory and visit `http://localhost:3000`.

## What the report contains

- Global sample peak, RMS, crest factor, per-channel signal levels, near-full-scale samples, and stereo correlation.
- Onset timestamps, tempo candidates, and an estimated constant-tempo beat grid.
- Key candidates and chroma, one-second chord candidates, and approximately 20 ms dominant spectral pitch observations.
- Global frequency-band energy, centroid, bandwidth, rolloff, and flatness, with timestamped spectral features.
- Candidate section boundaries and per-section summaries.
- Methods and interpretation limits for each feature family.

Tempo, key, chord and section labels are heuristic. Dominant spectral pitch can reflect a harmonic or accompaniment and is not a lead-melody transcription. The app does not extract lyrics, separate stems, or send audio or playback state into Sammy’s voice session. The handoff is explicit so you can control how much context Sammy receives.
