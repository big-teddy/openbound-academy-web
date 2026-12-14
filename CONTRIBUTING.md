# Contributing to Openbound Academy

Start with a problem another learner can reproduce. Reports in **English or Korean** are welcome. You do not
need a university account, a production login or a paid service.

[Search existing issues](https://github.com/big-teddy/openbound-academy-web/issues)
before opening a [course correction](https://github.com/big-teddy/openbound-academy-web/issues/new?template=course.yml)
or a [learning experience report](https://github.com/big-teddy/openbound-academy-web/issues/new?template=learner.yml).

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

## Start with one course

You can help without writing code. Pick one course you know and check the
[product tour](docs/explore.md) against its university source. The most useful
report tells us which decision would change for a learner.

**Worked example: Oxford, General Philosophy, 2018.** The [archive](https://podcasts.ox.ac.uk/index.php/series/general-philosophy-2018)
has eight numbered lectures and two documents. A count of ten would look
plausible while overstating the course. Verify the first and last lecture,
keep the documents under Materials and note the year. An earlier edition
may have a similar title.

Use this short format for a new case:

- **Source:** institution, course code or title, term and official URL.
- **What you expected:** lecture number, order, recording or prerequisite.
- **Recording:** public URL or ID, duration, and its role in that edition
  (lecture, one part, introduction, exercise, preview or unknown).
- **What you found:** the exact difference, including anything still unknown.
- **Where you saw it:** sample or hosted catalog, commit if known and steps
  another person can repeat.

For a translation or accessibility report, include the original label,
the action you tried and what the interface announced. Please describe the
effect on the learner, even if you do not know how to fix the code.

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

## Make a rule reusable

Start with [Lecture Review](packages/lecture-review/README.md). Add two invented
titles to the [tests](packages/lecture-review/review.test.mjs): the one your
rule should flag and a similar one it should leave alone. The same function
runs in the importer, web catalog and CLI. A flag invites human review.
It must never publish a recording or discard a real class.

Run `pnpm test:community` to check the shared examples and
[release metadata](docs/releasing.md). Document user-facing changes under
[Unreleased](CHANGELOG.md#unreleased), not in an already released version.

## Send a focused change

Please describe your proposal in an issue first. For a catalog change,
include the university source and one example that should **not** match it.
For example, MIT's [vectors and scalars lesson](https://ocw.mit.edu/courses/8-01sc-classical-mechanics-fall-2016/pages/review-vectors/0-1-vectors-vs--scalars/)
is short and teaches a concept. A weekly welcome might be longer and still
not count as a class. Duration tells us when to look closer, not what to publish.

Keep each pull request about one problem. Add a regression test, run
`pnpm verify` with the dev server stopped and report any checks you could
not run. For interface work, show the changed state at desktop and narrow
widths and describe the keyboard path. Use fictitious notes and local data.

The original software is available under [Apache-2.0](LICENSE). Read the
[rights notice](README.md#rights-and-reuse) and [third-party notices](THIRD_PARTY_NOTICES.md).
Link to source material instead of uploading recordings, thumbnails,
transcripts or university logos. Reporting a source does not publish it.
