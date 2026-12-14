<h1 align="center">Openbound Academy</h1>

<p align="center"><strong>Open lectures are everywhere. A course you can follow is harder to find.</strong></p>

<p align="center">
  Free, open-source software for studying university courses in the order they were taught.
</p>

<p align="center">
  <a href="docs/explore.md">Take the tour</a> ·
  <a href="#quickstart">Run locally</a> ·
  <a href="#inside-the-catalog">Explore the code</a> ·
  <a href="#learning-together">Roadmap</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

[![Openbound’s Korean home screen showing General Philosophy, an eight-lecture Oxford series, beside its level, prerequisites and caption information.](docs/openbound-home.png)](docs/explore.md)

*Sample catalog · [Oxford’s eight lectures in study order](docs/explore.md#start-with-lecture-one)*

## Why we built it

Open [Oxford’s *General Philosophy* archive](https://podcasts.ox.ac.uk/index.php/series/general-philosophy-2018).
You’ll find handouts and slides, then **Lecture 8**. If you’re here to learn
philosophy for the first time, you probably want **Lecture 1**.

Universities have made extraordinary teaching public. But when you study on
your own, you also do the work of a course coordinator: find the right term,
sort recordings into teaching order, spot gaps and work out what to study next.

We started Openbound to do that work once, in the open, so the next learner
can start with the subject. The university hosts the lectures. Anyone can
inspect the catalog logic, question an entry and help correct it.

## Studying with Openbound

- **Choose a course.** Explore undergraduate and graduate courses separately
  from seminars. [Compare two saved courses](docs/explore.md#compare-two-courses)
  by prerequisites, coverage, viewing time, lecture language and captions.
  “Not specified” and “none required” mean different things.
- **See what’s actually there.** Check the official outline before starting.
  A complete set of links is different from a partial collection. Some
  universities publish a class in parts. A two-minute weekly welcome and
  a two-minute worked example can play very different roles.
- **Study in one place.** Watch in the embedded player with the outline and
  your notebook beside it. Mark lectures complete, search notes across the
  course and jump back to the moment you wrote one. You can review an earlier
  lecture without losing your place in the next one.

You can start without an account. Guest notes and progress stay in your browser.
The interface is currently in Korean. Audio and captions come from the source.

## Learning together

**Planned, not available yet:** an English interface and course discussions.

Imagine studying linear algebra and asking, *“Where did we use the assumption
that these vectors are independent?”* You could share that question at the
exact step in the lecture. A classmate could point to an earlier definition,
another could offer a counterexample, and together you could write a better
explanation for the next person.

The design starts with a private notebook. You would choose which question
or excerpt of your own writing to share. The discussion would point to the
course edition, lecture and timestamp, leaving the rest of your notes private
and the original recording with its publisher.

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

Use **pnpm 10.30.0**. From the repository root, start the **outline review**
example (macOS or Linux):

```sh
pnpm install --frozen-lockfile
OPENBOUND_LOCAL_CATALOG_PILOT=1 OPENBOUND_LOCAL_OUTLINE_REVIEW=1 \
  pnpm dev -H 127.0.0.1 -p 39261
```

<details>
<summary>PowerShell startup command</summary>

```powershell
pnpm install --frozen-lockfile
$env:OPENBOUND_LOCAL_CATALOG_PILOT = "1"
$env:OPENBOUND_LOCAL_OUTLINE_REVIEW = "1"
pnpm dev -H 127.0.0.1 -p 39261
```

</details>

Open the address printed by Next.js. Search for **18.06** to see 35 recordings
from MIT Linear Algebra. Compare that with **8.01SC**: MIT divides the
[physics course](https://ocw.mit.edu/courses/8-01sc-classical-mechanics-fall-2016/pages/syllabus/)
into short sections. The example includes 168 study videos plus six optional
weekly introductions. The two numbers describe different kinds of material.

For the [guided comparison](docs/explore.md), stop the server and run the
command again in a fresh shell with only `OPENBOUND_LOCAL_CATALOG_PILOT=1`.
That smaller example deliberately includes gaps. These are local fixtures,
not a list of courses published by the universities on Openbound.

The sample needs no sign-in or hosted database. Guest progress and notes stay
in that browser; clearing site data removes them. Video and thumbnail requests
go to the original provider and need internet access.

## Open-source foundations

- [Next.js](https://github.com/vercel/next.js), [React](https://github.com/react/react)
  and [TypeScript](https://github.com/microsoft/TypeScript) power the [web application](apps/web/src/app).
  The app uses [strict TypeScript](apps/web/tsconfig.json), with CSS for both themes.
  The [catalog tools and tests](scripts/source-sync) use native Node.js modules.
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

Openbound Academy’s original software is licensed under the
[Apache License, Version 2.0](LICENSE). Third-party components retain their
own terms. See the [notices](THIRD_PARTY_NOTICES.md) and
[sign-in asset credits](apps/web/public/images/google-auth-assets.md).

The software license does not grant rights to lecture recordings, captions,
thumbnails, course materials or university marks. Those remain with their
respective rights holders. Openbound is independent, does not redistribute
the lectures and does not award academic credit.
