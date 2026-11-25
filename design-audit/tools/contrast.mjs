// WCAG 2.x contrast for the proposed palettes. node design-audit/tools/contrast.mjs
const lum = (hex) => {
  const c = hex.match(/\w\w/g).map((h) => parseInt(h, 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
const themes = {
  light: { bg: '#F3EFE6', surface: '#EAE4D8', sunken: '#E0D9CA', paper: '#FBF8F2', ink: '#17150F', ink2: '#4A453B', ash: '#655F53', rule: '#D3CBBA', signal: '#B3401C', mineral: '#46645E', success: '#3B6B35', warning: '#7A520A', error: '#A1281B', marker: '#F1DFAE' },
  dark: { bg: '#121110', surface: '#1A1917', sunken: '#232220', paper: '#1C1B18', ink: '#EEEAE1', ink2: '#B7B1A5', ash: '#8C8679', rule: '#2F2D29', signal: '#E07246', mineral: '#8FB2A9', success: '#7FBA76', warning: '#DCA545', error: '#E8765F', marker: '#4A3E1C' },
}
for (const [name, t] of Object.entries(themes)) {
  console.log(`\n${name}`)
  for (const fg of ['ink', 'ink2', 'ash', 'signal', 'mineral', 'success', 'warning', 'error'])
    for (const bg of ['bg', 'surface', 'paper', 'sunken']) {
      const r = ratio(t[fg], t[bg])
      console.log(`  ${fg.padEnd(8)} on ${bg.padEnd(8)} ${r.toFixed(2)}${r < 4.5 ? (r < 3 ? '  FAIL' : '  (large/UI only)') : ''}`)
    }
  console.log(`  ink on marker ${ratio(t.ink, t.marker).toFixed(2)} · rule vs bg ${ratio(t.rule, t.bg).toFixed(2)} · signal-ink on signal ${ratio(name === 'light' ? '#FBF8F2' : '#121110', t.signal).toFixed(2)}`)
}
