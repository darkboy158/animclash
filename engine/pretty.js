// readable files: one key per line
export function pretty(m) {
  const j = JSON.stringify, { props, tracks, events, ...r } = m, L = a => '[' + a.map(x => j(x)).join(',\n   ') + ']';
  return j(r).slice(0, -1)
    + `,\n "props":${j(props || {})},\n "tracks":{\n `
    + Object.entries(tracks || {}).map(([k, v]) => `${j(k)}:${L(v)}`).join(',\n ')
    + `},\n "events":${L(events || [])}}\n`;
}
