<h1 align="center">Openbound Academy</h1>

<p align="center"><strong>Study a university course, from the first lecture to the last.</strong></p>
<p align="center">Free and open source. No enrollment, subscription or sign-in required.</p>

<p align="center">
  <a href="docs/explore.md">Take the product tour</a> ·
  <a href="#quickstart">Run locally</a> ·
  <a href="packages/lecture-review/README.md">Try Lecture Review</a> ·
  <a href="CONTRIBUTING.md">Contribute</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

[![Openbound Academy’s Korean home screen showing a sample course, prerequisites, lecture coverage and caption information.](docs/openbound-home.png)](docs/explore.md)

*Local sample in Korean · [Explore the screens with an English guide →](docs/explore.md)*

## Why we built it

You should be able to study a subject in depth even if you never set foot on a
university campus. Universities have opened their classrooms to the world.
For someone learning alone, there is still a lot of work between finding a
great lecture and finishing the course.

Which class comes first? Do I know enough to start? Is lecture seven missing,
or split across three videos? When I come back next week, where do I begin?

We built Openbound Academy to make that work **shared and inspectable**.
We follow the university’s teaching order, keep the original lectures with
their publishers and show where the sequence has gaps. A learner who spots
a missing class can help everyone who takes the course after them. Another
project can reuse the [same review tools](packages/lecture-review/README.md)
without adopting our website or operating a server.

## The learning experience

| When you want to… | What you can do |
| :--- | :--- |
| **Find a course you can finish** | Browse undergraduate courses, graduate courses and seminars. [Compare two saved courses](docs/explore.md#compare-two-courses) by prerequisites, linked lectures, study time, language and captions. |
| **Study at your own pace** | Open the original player alongside the course outline and your notebook. Save a thought at a specific moment, mark a lecture complete and continue to the next one. |
| **Return to an idea** | Search your notes across an entire course. Jump back to the explanation without giving up your place in a later lecture. |

**Start as a guest.** Your notes and progress stay in the current browser.
Clearing site data removes them. Where account sync is configured, signing
in lets you continue across devices. The interface is in Korean; audio and
captions come from each provider.

## Inside the catalog

A university channel may publish a trailer, a seminar and a replacement
recording on the same day. Counting uploads would tell you very little about
what you can study. Here are three decisions you can inspect in the code:

| Question | Implementation | Check the behavior |
| :--- | :--- | :--- |
| Has this recording appeared before? | [Separate video identity from playlist membership](scripts/source-sync/youtube-upload-candidates.mjs) | [Retry a scan](scripts/source-sync/youtube-upload-candidates.test.mjs) |
| Is a short video actually a lesson? | [Flag it for review](packages/lecture-review/index.mjs), then compare with the [course outline](apps/web/src/data/course-coverage.ts) | [Two videos, same duration, different roles](packages/lecture-review/review.test.mjs) |
| What if a course adds another lecture? | [Extend the reviewed sequence](apps/web/src/data/rolling-course-syllabus.ts) | [Keep earlier completions](apps/web/scripts/rolling-learner-arrival.test.mjs) |

**A link is not proof of playback.** A complete outline, a linked recording
and an embedded player working in a particular browser are different things.
Report a [missing or misclassified lecture](https://github.com/big-teddy/openbound-academy-web/issues/new?template=course.yml)
with the official source and term. A report never publishes a course.

## Quickstart

Use **Node.js 22.12.0**. Clone this repository and run the examples from its root:

```sh
git clone https://github.com/big-teddy/openbound-academy-web.git
cd openbound-academy-web
```

### Run a catalog test

No package install, database, network call or API key is needed after cloning:

```sh
node packages/lecture-review/cli.mjs packages/lecture-review/example.json
node --test packages/lecture-review/review.test.mjs scripts/source-sync/youtube-upload-candidates.test.mjs
```

The example checks two recordings of the same length. A weekly welcome
gets an orientation flag; a worked example does not. Both get a short
recording flag. Neither is automatically accepted or discarded.
[Bring your own metadata](packages/lecture-review/README.md) or try the
[synthetic upload and playlist example](scripts/source-sync/youtube-upload-fixture.mjs).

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

## Learning together

**Today**, you can help by [checking an outline](CONTRIBUTING.md#start-with-one-course),
[reporting a keyboard barrier](https://github.com/big-teddy/openbound-academy-web/issues/new?template=learner.yml)
or improving a review rule. You can contribute in English or Korean.
Use public sources and fictional learner records.

**Planned:** an English interface and opt-in discussions tied to a specific
lecture and moment. Imagine pausing at a proof and asking, *“Where did we
use the fact that these vectors are independent?”* One person might link
the definition. Another might show what breaks without it. Their answers
could help the next learner at that exact step.

Your notebook would stay private. You would choose which question or
excerpt of your own writing to share. These discussions are not live yet.

## Building on Openbound

[![CI on main](https://github.com/big-teddy/openbound-academy-web/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/big-teddy/openbound-academy-web/actions/workflows/ci.yml)

- [Web app](apps/web): Next.js, React, strict TypeScript, CSS and Phosphor icons.
- [Lecture Review](packages/lecture-review/README.md): plain JavaScript, TypeScript
  declarations and a [versioned JSON input](packages/lecture-review/recordings.schema.json).
- [Source tools](scripts/source-sync): Node.js, with fixtures for offline tests.
- [Optional accounts and sync](supabase/migrations): Supabase and PostgreSQL.
- [Browser checks](apps/web/e2e): Playwright. The [continuity scenario](apps/web/e2e/learning-continuity.mjs)
  uses a simulated player.

Stop the dev server before running `pnpm verify`. It checks the community
tools, lint, types, regressions, schema contracts and a production build.
Browser scenarios run separately. [Software versioning](docs/releasing.md)
is independent of [service readiness](docs/67-public-launch-p0-runbook.md)
and course publication.

### Rights and reuse

Openbound Academy’s original software is licensed under the
[Apache License, Version 2.0](LICENSE). Third-party components retain their
own terms. See the [notices](THIRD_PARTY_NOTICES.md) and
[sign-in asset credits](apps/web/public/images/google-auth-assets.md).

The software license does not grant rights to lecture recordings, captions,
thumbnails, course materials or university marks. Those remain with their
respective rights holders. Openbound is independent, does not redistribute
the lectures and does not award academic credit.
