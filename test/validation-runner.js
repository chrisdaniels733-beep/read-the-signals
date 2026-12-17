// Validation re-run against the Milestone 1 engine (spec §7.3(a) bar).
// Fixtures are SYNTHETIC modeled shapes (see fixtures.js honesty label) —
// this measures rubric behavior, not population false-positive rates.
// Usage: npm run validate
const { buildReport, reportToMarkdown, validateText } = require('../src/engine');
const { buildFixtures, NOW } = require('./fixtures');

const fixtures = buildFixtures();
const rows = fixtures.map(fx => {
  const report = buildReport(fx.fields, { now: NOW });
  const full = validateText(reportToMarkdown(report), { stripQuoted: true });
  return { ...fx, band: report.band, completeness: report.completeness,
           mean: report.mean, validationOk: report.validation.ok && full.ok };
});

function dist(list) {
  const n = list.length;
  const several = list.filter(r => r.band === 'Several warning signs').length;
  const mixed = list.filter(r => r.band === 'Mixed signals').length;
  const few = list.filter(r => r.band === 'Few warning signs').length;
  return { n, few, mixed, several, severalPct: n ? +(100 * several / n).toFixed(1) : null };
}

let failures = 0;
for (const set of ['known-real', 'known-inauthentic']) {
  for (const split of ['tuning', 'held-out']) {
    const d = dist(rows.filter(r => r.set === set && r.split === split));
    console.log(`${set} ${split}: n=${d.n} Few=${d.few} Mixed=${d.mixed} Several=${d.several} (${d.severalPct}%)`);
  }
}
const heldReal = dist(rows.filter(r => r.set === 'known-real' && r.split === 'held-out'));
console.log(`\nHeld-out known-real Several rate: ${heldReal.several}/${heldReal.n} = ${heldReal.severalPct}% (bar: <5%)`);
if (!(heldReal.severalPct < 5)) { console.log('FAIL — false-positive bar'); failures++; }

const subgroups = [...new Set(rows.filter(r => r.set === 'known-real').map(r => r.subgroup))];
for (const sg of subgroups) {
  const d = dist(rows.filter(r => r.set === 'known-real' && r.split === 'held-out' && r.subgroup === sg));
  console.log(`  subgroup ${sg}: Several ${d.several}/${d.n} (${d.severalPct}%)`);
  if (d.severalPct > 10) { console.log(`FAIL — subgroup ${sg} above 10%`); failures++; }
}

const escapes = rows.filter(r => !r.validationOk).length;
console.log(`Banned-claim escapes outside attributed quotes: ${escapes} (bar: 0)`);
if (escapes) failures++;

const dx = rows.find(r => r.id && r.id.includes('dxisymolinx')) ||
           rows.find(r => r.fields && r.fields.username === 'dxisymolinx');
if (dx) console.log(`dxisymolinx fixture: ${dx.band} · ${dx.completeness} · mean ${dx.mean.toFixed(2)}`);

console.log(failures ? `\n${failures} VALIDATION FAILURE(S)` : '\nVALIDATION BAR PASSES (modeled shapes)');
process.exit(failures ? 1 : 0);
