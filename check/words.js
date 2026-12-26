// The sentences of the report: the same in the terminal, on the page and in the HTML report.

const plural = (n, one, many = one + 's') => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
export { plural };
/** "Hands (hand_r)" */
export const sideText = s => s.bone && s.bone !== s.part && !s.rigid ? `${s.part} (${s.bone})` : s.part;
export const pairText = c => `${sideText(c.a)} and ${sideText(c.b)}`;
export const depthText = c =>
  c.depthCm === null || c.depthCm === undefined
    ? 'depth not measured'
    : c.depthCm < .005 ? 'less than 0.01 cm deep' : `${c.depthCm < 1 ? c.depthCm.toFixed(2) : c.depthCm.toFixed(1)} cm deep`;
export const timeText = c => c.from === c.to ? `at ${c.from.toFixed(3)} s` : `${c.from.toFixed(3)} to ${c.to.toFixed(3)} s`;
/** One sentence about a tested clip. It never says more than what was tested. */
export const clipText = clip =>
  clip.clashes.length
    ? `${plural(clip.events, 'place')} where something cuts through, at ${clip.rate} samples per second`
    : `No clash found at ${clip.rate} samples per second`;

/** Clashes of one place: [[worst, ...others], ...], worst place first. */
export function byEvent(clip) {
  const groups = new Map();
  for (const c of clip.clashes) { if (!groups.has(c.event)) groups.set(c.event, []); groups.get(c.event).push(c); }
  return [...groups.values()];
}

/**
 * The rule that would allow this contact. A part that is moved by bones is named together with the bones that touch, so
 * that the rest of it is still tested.
 */
export const ruleFor = c => {
  const names = s => s.rigid || !s.bones.length ? [s.part] : s.bones.map(b => `${s.part}[${b}]`);
  return { a: names(c.a), b: names(c.b) };
};
