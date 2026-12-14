<h1 align="center">Openbound Academy</h1>

<p align="center"><strong>The lectures are already open. The&nbsp;path&nbsp;is&nbsp;not.</strong></p>

<p align="center">
  A free learning platform that turns official university lectures into courses you can follow.
</p>

<p align="center">
  <a href="docs/explore.md">Tour</a> ·
  <a href="#quickstart">Quickstart</a> ·
  <a href="#inside-the-catalog">Code</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

[![Openbound’s Korean home screen showing General Philosophy, an eight-lecture Oxford series, beside its level, prerequisites and caption information.](docs/openbound-home.png)](docs/explore.md)

*Sample catalog · [Oxford’s eight lectures in study order](docs/explore.md#start-with-lecture-one)*

## Why we built it

Open [Oxford’s *General Philosophy* archive](https://podcasts.ox.ac.uk/index.php/series/general-philosophy-2018). The first two items are handouts
and slides. The first recording is **Lecture 8**. If you came to study the
subject for the first time, you want **Lecture 1**.

That difference between an archive and a course is why we built Openbound.
Universities have opened their classrooms to the world. Independent learners
still have to work out where to begin, what background they need and whether
they can follow a course all the way through.

We organize the courses in Korean and link each one to its source. The
university keeps its recordings. You can study without enrolling, signing
up or paying for access.

## From a subject to a course

- **Find a starting point.** Browse by subject or university. Explore undergraduate
  and graduate courses separately from one-off talks and seminars.
- **Know what you’re committing to.** Compare prerequisites, language, captions,
  viewing time and [how many recordings are linked](docs/explore.md#compare-two-courses).
  A missing prerequisite statement is different from “no prerequisites.”
- **Follow the course in teaching order.** Open the original player alongside
  the outline. Keep notes and progress as you work through the lectures.
  Guest records stay in your browser.

## Inside the catalog

**The catalog can grow without rewriting someone’s course.** A university
channel might publish a seminar, a trailer and a replacement for Lecture 4
on the same day. The reviewer’s job is to check the course and term before replacing
a lesson.

1. **One video, two playlists.** Track [the recording and its playlist links](scripts/source-sync/youtube-upload-candidates.mjs)
   separately. [Replay a duplicate upload](scripts/source-sync/youtube-upload-candidates.test.mjs).
2. **A gap in the sequence.** Count [linked lectures](apps/web/src/data/course-coverage.ts)
   against the official outline. [Check how incomplete courses compare](apps/web/scripts/saved-course-comparison.test.mjs).
3. **A course still in progress.** [Extend a reviewed outline](apps/web/src/data/rolling-course-syllabus.ts)
   without erasing progress. [See what changes for a learner who finished the first 17](apps/web/scripts/rolling-learner-arrival.test.mjs).

Other open education projects face these decisions, too. We publish the
code and test cases so maintainers can check our assumptions, bring examples
from other archives and compare approaches.

## Quickstart

Use **Node.js 22.12.0**. Clone this repository and run the examples from its root:

```sh
git clone https://github.com/big-teddy/openbound-academy-web.git
cd openbound-academy-web
```

### Run a catalog test

A university uploads a lecture on Tuesday and adds it to a playlist on Friday.
What should a second scan add? What about a third?

```sh
node --test scripts/source-sync/youtube-upload-candidates.test.mjs
```

**One candidate, one playlist link, zero automatic publications.** The
[importer](scripts/source-sync/youtube-upload-candidates.mjs) adds a link on
the second scan and nothing on the third. The [test](scripts/source-sync/youtube-upload-candidates.test.mjs)
uses [simulated responses](scripts/source-sync/youtube-upload-fixture.mjs),
so it runs offline without a package install, API key or database.

### Try the web app

Use **pnpm 10.30.0**. Install dependencies and start the sample catalog
from the repository root (macOS or Linux):

```sh
pnpm install --frozen-lockfile
OPENBOUND_LOCAL_CATALOG_PILOT=1 \
  pnpm dev -H 127.0.0.1 -p 39261
```

<details>
<summary>PowerShell startup command</summary>

```powershell
pnpm install --frozen-lockfile
$env:OPENBOUND_LOCAL_CATALOG_PILOT = "1"
pnpm dev -H 127.0.0.1 -p 39261
```

</details>

Open the local address printed by Next.js on the same computer. Follow the
[guided tour](docs/explore.md) to check the course outline or compare two courses.

The sample needs no sign-in or hosted database. Guest progress and notes stay
in that browser; clearing site data removes them. Video and thumbnail requests
go to the original provider and need internet access.

## Open-source foundations

- [Next.js](https://github.com/vercel/next.js), [React](https://github.com/react/react)
  and [TypeScript](https://github.com/microsoft/TypeScript) power the [web application](apps/web/src/app).
- [Supabase](https://github.com/supabase/supabase-js) connects configured installations
  to account services and [PostgreSQL access rules](supabase/migrations).
- [Phosphor](https://github.com/phosphor-icons/react) supplies interface icons.
  [Magic UI and Motion Primitives](THIRD_PARTY_NOTICES.md) informed two small interaction patterns.
- [Playwright](https://github.com/microsoft/playwright) drives the [browser checks](apps/web/e2e).
  The [continuity scenario](apps/web/e2e/learning-continuity.mjs) uses a simulated player.

### Verification

[![CI status on main](https://github.com/big-teddy/openbound-academy-web/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/big-teddy/openbound-academy-web/actions/workflows/ci.yml)

Stop the dev server before running `pnpm verify`. It runs lint, type checks,
regression tests, schema checks and a production build. Browser scenarios run
separately. See [release checks](docs/67-public-launch-p0-runbook.md) and the
[configuration example](apps/web/.env.example) for hosted installations.

## Help improve Openbound

Can you spot a missing lecture, tell us where a caption label is misleading
or reproduce a keyboard barrier? [Send a report in English or Korean](CONTRIBUTING.md).
A public source link and the expected result are often more useful than a
screenshot. Never post personal notes or account details.

### Rights and reuse

This is a public source snapshot. **No project-wide open-source license has
been granted.** Third-party components retain their own terms. See the
[notices](THIRD_PARTY_NOTICES.md) and [sign-in asset credits](apps/web/public/images/google-auth-assets.md).

Recordings, captions, thumbnails and university marks belong to their respective
rights holders. Openbound Academy does not redistribute the videos, represent
the universities or award academic credit.
