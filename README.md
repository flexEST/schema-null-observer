# Schema Null Observer

Catch JSON API contract regressions that a simple field-presence check misses. A canary producer can keep the same field names while returning null, accidentally omitting nested keys, or changing a string into an object. This offline tool compares separate rates for each of these cases against the stable cohort before rollout.

## Run

Requires Node.js 20+. No dependencies, telemetry, or network calls.

```sh
node audit.mjs examples/dispatch.json
npm test
```

The synthetic dispatch snapshot has four responses per cohort. In the canary, one parent is null, a second object is missing the pickup window, and a third window has changed from a string to an object. Each of the three failure rates rises from zero to 25%; the `items` array stays stable. The example intentionally exits 1.

## Input

Use a single JSON object (at most 16 MiB) with:

- `baseline` and `candidate`: distinct names in `cohorts`.
- `cohorts`: named arrays of sanitized JSON objects, up to 100,000 per inspected cohort. One object equals one observation; remove duplicate deliveries upstream if they should not count twice.
- `minSamples`: required observations **in each cohort** before any field can pass or fail the rollout gate.
- `fields`: 1–100 field specifications. `path` is an array of literal object keys, so `["a.b"]` and `["a","b"]` are different. Supported `kind` values are `string`, `boolean`, `number` (finite), `integer` (JavaScript safe integer), `array`, and `object`. Every field supplies `maxIncreaseBps` with three independently configurable keys: `missing`, `null`, `wrongKind`. Values are integers from 0 to 10,000. 100 basis points = one percentage point.

The first obstruction along a path decides the state: an absent key is **missing**, an explicit null at the field or any parent is **null**, and a non-object parent or unexpected field type is **wrongKind**. Traversal does not index arrays. A matching leaf is **present**, including empty strings, zero, false, and empty arrays of the expected kind. This checks observed shape, not domain validity.

The report prints counts, rounded rates and changes in basis points, and gate violations. Thresholds use exact fractions and trigger only on a strictly greater **increase**, so an exact boundary passes; a rounded display can hide a sub-basis-point excess. Empty cohorts have null rates, not zero.

| Exit | Meaning |
|---|---|
| 0 | Sufficient evidence; no measured increase exceeds its threshold. |
| 1 | At least one field exceeds its threshold. |
| 2 | Invalid snapshot or file error; no report. |
| 3 | Too few samples in one or both cohorts; counts are still printed. |

Treat the result as an observed-rollout check, not proof of statistical significance. Compare cohorts captured under similar traffic and filtering, and redact private values before using an export. Reports omit original response objects.

MIT licensed.
