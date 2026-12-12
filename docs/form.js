const similarity = (a, b) => a.reduce((total, value, i) => total + Math.sqrt(value * b[i]), 0);

export function detectRepeats(sections, windows) {
  const motifs = sections.map(section => Array.from({length: 8}, (_, i) => {
    const seconds = section.startSeconds + section.lengthSeconds * (i + .5) / 8;
    return windows.find(window => window.start <= seconds && window.end > seconds);
  }));
  const matches = [];
  for (let i = 0; i < sections.length; i++) {
    const first = sections[i];
    for (let j = i + 2; j < sections.length; j++) {
      const second = sections[j];
      if (Math.min(first.lengthSeconds, second.lengthSeconds) < 6
        || Math.min(first.lengthSeconds, second.lengthSeconds) / Math.max(first.lengthSeconds, second.lengthSeconds) < .73) continue;
      const scores = motifs[i].map((a, k) => {
        const b = motifs[j][k];
        return a && b ? .7 * similarity(a.chroma, b.chroma) + .3 * similarity(a.bandEnergy, b.bandEnergy) : 0;
      });
      const score = scores.reduce((a, b) => a + b, 0) / scores.length;
      if (score >= .81 && scores.filter(value => value >= .75).length >= 6) {
        matches.push({a: first.id, b: second.id, similarity: Number(score.toFixed(3))});
      }
    }
  }
  matches.sort((a, b) => b.similarity - a.similarity);
  const labels = new Map();
  const groups = [];
  for (const match of matches) {
    if (labels.has(match.a) || labels.has(match.b)) continue;
    const id = groups.length + 1;
    for (const section of [match.a, match.b]) labels.set(section, id);
    groups.push({id, sectionIds: [match.a, match.b], similarity: match.similarity});
  }
  return {groups, labels};
}
