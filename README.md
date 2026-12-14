<p align="center">
  <img src="apps/web/src/app/icon.svg" width="56" height="56" alt="">
</p>

<h1 align="center">Openbound Academy</h1>

<p align="center">
  Study official university lectures. Keep your notes tied to the recording.
</p>

<p align="center">
  <a href="#try-it-locally">Run locally</a> ·
  <a href="#how-a-course-gets-listed">Course sources</a> ·
  <a href="#inside-the-repository">Code guide</a> ·
  <a href="#rights-and-reuse">Rights and reuse</a>
</p>

Openbound Academy is a free, independent learning platform with a Korean-language interface.
It brings a university’s course outline, the original lecture player, and your study notes
into one workspace. You can start without an account.

![A note at 12:40 in Lecture 1 and a separate resume point at 00:43 in Lecture 2.](docs/study-positions.svg)

Imagine you are two lectures into a course. You remember a question you wrote down,
but not which lecture it came from. Search your notes across the course, open the
matching timestamp, then return to the lecture you were studying. Reviewing an
earlier lesson should not cost you your place.

## What you can do

- **Choose a course.** Browse by subject or university, or search by course number.
  Compare two saved courses by prerequisites, recording coverage, language, captions,
  and estimated viewing time. Unknown information stays distinct from “none.”
- **Study in context.** Follow the original sequence, play a lecture on the site,
  and write notes at specific moments. Playback waits for you to press play.
- **Come back later.** Find saved courses, completion progress, and notes in
  *My Learning* (내 학습). Guest records stay in the current browser.
  Clearing site data removes local-only records.

## Try it locally

Use **Node.js 22.12.0** and **pnpm 10.30.0**. A fresh checkout can run the sample
catalog without a Supabase project, a YouTube API key, or a learner account.

```sh
git clone https://github.com/big-teddy/openbound-academy-web.git
cd openbound-academy-web
pnpm install --frozen-lockfile
OPENBOUND_LOCAL_CATALOG_PILOT=1 pnpm --dir apps/web dev --hostname 127.0.0.1 --port 39261
```

Open [localhost:39261](http://127.0.0.1:39261). Select **강의 살펴보기** (View course)
to see the outline. The sample catalog is for local development only. It is not a
list of courses approved for publication. Media playback and provider thumbnails
require internet access.

For PowerShell, replace the last command with:

```powershell
$env:OPENBOUND_LOCAL_CATALOG_PILOT = "1"
pnpm --dir apps/web dev --hostname 127.0.0.1 --port 39261
```

The interface is in Korean. Lecture audio and caption languages depend on the
original provider. The sample does not configure sign-in or cross-device sync.

## How a course gets listed

A new upload is a **candidate**, not a published lesson. The importer identifies
a YouTube video by its video ID and records playlist membership separately.
If a university later adds that video to a course playlist, the catalog can
associate it with the course without creating a second copy.

Reviewers check the source, edition, sequence, and availability before publication.
An incomplete series stays labeled as partial. A missing recording is not quietly
replaced with a different lecture.

## Inside the repository

| Area | Start here |
| :--- | :--- |
| Next.js, React, and TypeScript | [Routes](apps/web/src/app) · [Components](apps/web/src/components) |
| Course discovery and coverage | [Catalog data](apps/web/src/data) |
| Progress, resume points, and notes | [Learning logic](apps/web/src/lib/learning) |
| Source intake and review | [Import pipeline](scripts/source-sync) |
| Supabase schema and access rules | [Migrations](supabase/migrations) · [Database tests](supabase/tests/database) |

Stop the development server before running **`pnpm verify`**. It runs lint,
type checks, regression tests, schema and source checks, and a production build.
It does not publish a catalog or certify that a hosted instance is ready.

For a configured installation, review the [environment template](apps/web/.env.example)
and [release checks](docs/67-public-launch-p0-runbook.md). Keep local credentials
out of Git. No hosted database is required for the walkthrough above.

## Rights and reuse

This repository is public for inspection. **No project-wide open-source license
has been granted.** Third-party components and assets retain their own terms;
see [third-party notices](THIRD_PARTY_NOTICES.md) and the
[sign-in asset credits](apps/web/public/images/google-auth-assets.md).

Lectures, captions, thumbnails, and university marks belong to their respective
rights holders. This repository does not distribute the lecture recordings.
Openbound Academy is independent of the universities and does not award academic credit.
