export function describeKeyEstimate(tonal, harmony) {
  const primary = tonal.keyCandidates[0]?.label ?? null;
  const alternate = harmony.keyCandidates[0]?.label ?? null;
  return {
    candidate: primary,
    status: tonal.keyStatus,
    primarySource: 'register-balanced tonal estimator',
    primaryField: 'tonal.keyCandidates',
    primaryCandidates: tonal.keyCandidates,
    comparisonSource: 'legacy power-weighted chroma',
    comparisonField: 'harmony.keyCandidates',
    comparisonCandidates: harmony.keyCandidates,
    comparison: primary === null || alternate === null ? 'unavailable' : primary === alternate ? 'agree' : 'disagree',
    method: 'The listening brief and map use the register-balanced candidate. The power-weighted chroma ranking remains a diagnostic; strong bass and repeated chords can dominate it. Correlations from the two methods are not directly comparable.',
  };
}
