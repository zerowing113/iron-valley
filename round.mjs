export function roundResult({ yugo, long, maximum, timedOut, acted }) {
  if (yugo > 0 && long > 0 && !timedOut) return null;
  const outcome = yugo === long ? 'Tie' : yugo > long ? 'Win' : 'Loss';
  const reason = yugo === 0 || long === 0 ? 'Knockout' : 'Time';
  let reward = 0;
  if (acted && outcome === 'Win') reward = 1;
  if (acted && outcome === 'Loss') reward = (maximum - long) / maximum;
  return { outcome, reason, reward };
}
