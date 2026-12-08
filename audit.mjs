import {readFileSync, statSync} from 'node:fs';

const kinds = new Set(['string', 'boolean', 'number', 'integer', 'array', 'object']);
const states = ['missing', 'null', 'wrongKind', 'present'];
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const require = (valid, message) => { if (!valid) throw new Error(message); };

function observe(document, path, kind) {
  let at = document;
  for (const key of path) {
    if (at === null) return 'null';
    if (!object(at)) return 'wrongKind';
    if (!Object.hasOwn(at, key)) return 'missing';
    at = at[key];
  }
  if (at === null) return 'null';
  const valid = kind === 'array' ? Array.isArray(at)
    : kind === 'object' ? object(at)
    : kind === 'integer' ? Number.isSafeInteger(at)
    : kind === 'number' ? typeof at === 'number' && Number.isFinite(at)
    : typeof at === kind;
  return valid ? 'present' : 'wrongKind';
}

function audit(input) {
  require(object(input) && object(input.cohorts) && Array.isArray(input.fields)
    && input.fields.length > 0 && input.fields.length <= 100, 'Expected a cohorts object and 1–100 fields');
  const {baseline, candidate, minSamples} = input;
  require(typeof baseline === 'string' && typeof candidate === 'string' && baseline !== candidate, 'Baseline and candidate must be distinct cohort names');
  require(Number.isSafeInteger(minSamples) && minSamples >= 1, 'minSamples must be a positive integer');
  const readCohort = key => {
    require(Object.hasOwn(input.cohorts, key), 'Missing cohort: ' + key);
    const docs = input.cohorts[key];
    require(Array.isArray(docs) && docs.length <= 100000 && docs.every(object), 'Cohort must contain up to 100,000 JSON objects: ' + key);
    return docs;
  };
  const before = readCohort(baseline), after = readCohort(candidate);
  const enough = before.length >= minSamples && after.length >= minSamples;
  const seen = new Set();
  const fields = input.fields.map((f, index) => {
    const row = 'Field ' + (index + 1);
    require(object(f) && Array.isArray(f.path) && f.path.length >= 1 && f.path.length <= 40
      && f.path.every(k => typeof k === 'string' && k.length > 0 && k.length <= 250)
      && kinds.has(f.kind), row + ': invalid path or kind');
    const id = JSON.stringify(f.path);
    require(!seen.has(id), row + ': duplicate path');
    seen.add(id);
    const limits = f.maxIncreaseBps;
    require(object(limits) && Object.keys(limits).length === 3
      && states.slice(0,3).every(k => Object.hasOwn(limits, k)
        && Number.isInteger(limits[k]) && limits[k] >= 0 && limits[k] <= 10000),
      row + ': supply missing, null, and wrongKind thresholds in basis points');
    const count = rows => {
      const out = {missing:0, null:0, wrongKind:0, present:0};
      for (const doc of rows) out[observe(doc, f.path, f.kind)]++;
      return out;
    };
    const counts = {baseline: count(before), candidate: count(after)};
    const metrics = {};
    const violations = [];
    for (const state of states) {
      const a = counts.baseline[state], b = counts.candidate[state];
      const denom = before.length * after.length;
      const diff = (b * before.length - a * after.length) * 10000;
      metrics[state] = {
        baselineBps: before.length ? Math.round(a * 10000 / before.length) : null,
        candidateBps: after.length ? Math.round(b * 10000 / after.length) : null,
        deltaBps: denom ? Math.round(diff / denom) : null,
      };
      if (state !== 'present' && enough && diff > limits[state] * denom) {
        violations.push({state, maxIncreaseBps: limits[state]});
      }
    }
    return {path: f.path, kind: f.kind, counts, metrics, violations};
  });
  const status = !enough ? 'insufficient_evidence' : fields.some(f => f.violations.length) ? 'drift' : 'pass';
  return {status, baseline, candidate, minSamples, samples:{baseline:before.length,candidate:after.length}, fields};
}
try {
  if (process.argv.length !== 3) throw new Error('Usage: node audit.mjs <snapshot.json>');
  const path = process.argv[2], info = statSync(path);
  require(info.isFile() && info.size <= 16 * 1024 * 1024, 'Expected a file at most 16 MiB');
  const output = audit(JSON.parse(readFileSync(path, 'utf8')));
  console.log(JSON.stringify(output, null, 2));
  process.exitCode = ({pass:0, drift:1, insufficient_evidence:3})[output.status];
} catch (error) {
  console.error('schema-null-observer: ' + error.message);
  process.exitCode = 2;
}
