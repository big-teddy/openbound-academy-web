# Lecture Review

A small, dependency-free way to ask **which recordings need a closer look?**
Run it on public metadata before importing a playlist. It does not fetch videos,
call an API, rewrite a catalog or decide whether a lecture is complete.

## Run the example

From the repository root with Node.js 22.12 or later in the 22.x line:

```sh
node packages/lecture-review/cli.mjs packages/lecture-review/example.json
node --test packages/lecture-review/review.test.mjs
```

The two short recordings in the [example](example.json) are both 120 seconds:

| Input | Signals | What a reviewer should look for |
| --- | --- | --- |
| Week 1: Introduction | `orientation-marker`, `short-recording` | Is this a welcome before the actual lesson? |
| Worked example: two vectors | `short-recording` | Is it a required part of the official session? |
| A longer class | None | Does it match this edition and cover the full session? |

Every report returns `reviewState: "pending"` and `publicationEligible: false`.
A two-minute explanation may be essential. A forty-minute video can still
be from the wrong semester. Neither a flag nor a clean result is a verdict.

## Bring your own metadata

Pass a path or `-` for standard input. Input is a single UTF-8 JSON object
of at most 4 MiB. Use [the version 1 schema](recordings.schema.json).

```json
{
  "version": 1,
  "recordings": [
    { "id": "week-01", "title": "Week 1: Introduction", "durationSeconds": 120 },
    { "id": "part-a", "title": "Solving a system of equations", "durationSeconds": null }
  ]
}
```

Use 1–1,000 rows with **unique** case-sensitive IDs within a batch.
The CLI checks uniqueness in addition to the schema. Only supply public
or synthetic identifiers. Do not pass account data, student work or notes.
IDs appear in results in input order; titles do not.

- Exit **0** means the report ran, even when it found flags.
- Exit **2** means invalid arguments, an unreadable input or an invalid batch.
  Correct the input and rerun. No partial report is emitted.

## Reuse the checks

```js
import { lectureReviewSignals } from "./packages/lecture-review/index.mjs";

lectureReviewSignals("Course preview", null);
// ["preview-marker", "unknown-runtime"]
```

The [shared function](index.mjs) normalizes title text and looks for a small
set of English and Korean preview and orientation markers. A known duration
of 180 seconds or less gets `short-recording`. A missing duration gets
`unknown-runtime`. It does not interpret speech, test playback or check rights.

The [importer](../../scripts/source-sync/classify-source-item.mjs) and the
[web catalog](../../apps/web/src/data/course-coverage.ts) use this same function.
The package is part of this workspace, not a published npm dependency. To
reuse it elsewhere, take the source and [types](index.d.mts) at a known
revision and follow the [Apache-2.0 license](../../LICENSE). To propose a rule,
add a positive example and a near miss to [the tests](review.test.mjs).
