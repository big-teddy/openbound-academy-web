# Contributing to Openbound Academy

Start with a problem another learner can reproduce. Reports in **English or Korean** are welcome. You do not
need a university account, a production login or a paid service.

[Search existing issues](https://github.com/big-teddy/openbound-academy-web/issues)
before [opening a report](https://github.com/big-teddy/openbound-academy-web/issues/new).

## Pick a question

- **Is the course sequence right?** Link to the university’s public outline
  and name the term, lecture number and mismatch. Distinguish a missing video
  from a recording that exists but cannot be embedded. An upload alone is
  not evidence that a video belongs in a course.
- **Can you find a note and get back?** Use a made-up note in the
  [local sample](README.md#try-the-web-app). Record the lecture and time
  before review, the result you opened, and where you landed on return.
- **Can you use the interface by keyboard?** Tell us which control had focus,
  which key you pressed, and where focus moved. Include browser, viewport,
  language and theme for layout or translation problems.

Do not post credentials, authentication URLs, private student records, real
notes, full lecture materials or security-sensitive details in a public issue.

## A useful reproduction

> **Example only:** Two tabs open at 00:37. In the first tab, pause at 00:43.
> Close the second tab with an unsaved 00:38. Check the resume time in My
> Learning. A stale tab must not undo 00:43. A deliberate rewind to 00:21 in
> the current tab must still save.

Saving the largest timestamp would fail the second half of this example.
The [device checkpoint test](apps/web/scripts/device-video-checkpoint-guard.test.mjs)
checks both outcomes. When reporting a problem, give the expected and actual
outcomes, the commit you tested, and whether the problem survives a reload.

## Follow the evidence

For a test with **no install**, start with the
[synthetic upload example](README.md#run-a-catalog-test). The importer separates
a video’s identity from the playlists that contain it:

| Scan | Added videos | Added links | Published |
| :--- | ---: | ---: | ---: |
| Duplicate upload | 1 | 0 | 0 |
| Course link confirmed | 0 | 1 | 0 |
| Retry | 0 | 0 | 0 |

For learner-state checks, install the [pinned dependencies](README.md#try-the-web-app)
first. Run from the root in a POSIX shell without starting the server:

```sh
node --experimental-strip-types --test \
  apps/web/scripts/device-video-checkpoint-guard.test.mjs \
  apps/web/scripts/course-note-search.test.mjs \
  apps/web/scripts/local-rolling-catalog.test.mjs
```

These checks use fixtures. They do not contact a live class, test production
accounts or verify actual YouTube playback. The browser scenario uses an
[offline player](apps/web/e2e/offline-youtube.mjs). Label real-browser
observations separately from simulated results.

## Scope of this snapshot

Please discuss proposed changes in an issue before sending code. This
repository has no project-wide open-source license. The [rights notice](README.md#rights-and-reuse)
and [third-party notices](THIRD_PARTY_NOTICES.md) explain the current boundaries.
Please link to source material instead of uploading recordings, thumbnails,
transcripts or university logos. Reporting a source does not publish it.
