<h1 align="center">Openbound Academy</h1>

<p align="center">
  A free, Korean-language study space for official university lectures.
</p>

<p align="center">
  <a href="#quickstart">Quickstart</a> ·
  <a href="#code-tour">Code tour</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

![Review a note at 12:40 in Lecture 1, then resume Lecture 2 at 00:43.](docs/lecture-map.svg)

**You remember the question, but which lecture was it in?** Search your notes
across the course. A match takes you back to **12:40 in Lecture 1**, while
your resume button still points to **00:43 in Lecture 2**.

Openbound pairs the university’s course outline with the original recordings.
Study in your browser without signing up. Opening a note cues the video without
starting playback.

## Compare before you start

Save two courses to see prerequisites, recording coverage, language, captions
and viewing time side by side. In the sample below, one course has **6 of 35**
lectures linked. The other has **all 26**. The interface distinguishes
**미확인** (not verified) from **없음** (none).

![The Korean course comparison view. The local sample links 6 of 35 lectures for MIT 18.06 and all 26 for MIT 6.100L.](docs/course-comparison.png)

*Local sample, not a live course listing. The counts show what this copy of
Openbound links to, not everything the university offers.*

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

Open `http://127.0.0.1:39261` **on the machine running the server**. This is a
local demo, not a public website. To reproduce the comparison above:

1. Bookmark **MIT 6.100L** and **MIT 18.06** on the home page.
2. Open **내 학습** (My Learning) → **저장됨** (Saved) → **두 과정 비교** (Compare).
3. Choose **학습 시작** (Start learning) under either course.

The sample needs no sign-in or hosted database. Guest progress and notes stay
in that browser; clearing site data removes them. Video and thumbnail requests
go to the original provider and need internet access.

## Code tour

Building a course catalog or a lecture player? Start with these three cases.
Each links to the implementation and a test you can run.

- **Two browser tabs disagree.** The [device checkpoint guard](apps/web/src/lib/learning/local-progress.ts)
  rejects a stale save but accepts an intentional rewind.
  [See both cases](apps/web/scripts/device-video-checkpoint-guard.test.mjs).
- **A course grows.** The [syllabus reconciler](apps/web/src/data/rolling-course-syllabus.ts)
  adds a new lecture without resetting completed lessons.
  [See what changes when Lecture 18 arrives](apps/web/scripts/local-rolling-catalog.test.mjs).
- **A learner remembers a phrase, not a lecture number.** [Course note search](apps/web/src/lib/learning/course-note-search.ts)
  normalizes Korean text and keeps results scoped to the learner and course edition.
  [Test matching and isolation](apps/web/scripts/course-note-search.test.mjs).

### Open-source foundations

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

Found a missing lecture, a confusing Korean label or a way to lose your place?
[Share a reproducible example](CONTRIBUTING.md). Please use sample data, never
personal notes or account details.

### Rights and reuse

This is a public source snapshot. **No project-wide open-source license has been granted.** Third-party components retain their own terms. See the
[notices](THIRD_PARTY_NOTICES.md) and [sign-in asset credits](apps/web/public/images/google-auth-assets.md).

Recordings, captions, thumbnails and university marks belong to their respective
rights holders. Openbound Academy does not redistribute the videos, represent
the universities or award academic credit.
