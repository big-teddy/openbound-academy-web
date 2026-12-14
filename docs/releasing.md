# Releasing Openbound Academy

A version identifies a snapshot of the **software**. It says nothing about
which courses are published, whether a deployment is live or whether a
database migration has run. Those are independent operational decisions.

## Version and notes

Use [the web app version](../apps/web/package.json) as the single source for
the repository tag `vX.Y.Z`. It is a development version until tagged and
released. Keep pending work in [Unreleased](../CHANGELOG.md#unreleased).
Only a tag and its corresponding [GitHub Release](https://github.com/big-teddy/openbound-academy-web/releases)
identify a published software release. The workspace packages stay private.

Follow [semantic versioning](https://semver.org/) for the public interfaces
(the offline review input and output, exported review function and documented
configuration). During 0.x use a patch for compatible fixes and a minor version
for new capabilities or breaking changes. Call out incompatibilities and
migration steps explicitly. Input schema versions evolve separately: never
reinterpret a version 1 document silently.

## Contributor checks

Run `pnpm test:community` or just `node scripts/check-release.mjs` for a
read-only metadata check. CI also runs these checks as part of `pnpm verify`.
With no dated entries, a successful check means the development log is valid,
not that the project has been released.

## Maintainer checklist

1. Review changes since the previous tag, including direct commits. Check
   dependencies, notices, guest access and compatibility with existing records.
   Record removed behavior, known limits and any manual upgrade steps.
2. In a reviewed change, set the intended version and move the pending notes
   to a new `## [X.Y.Z] - YYYY-MM-DD` entry (UTC). Use a bullet per change.
   Leave `## [Unreleased]` above it. Do not predate an upcoming release.
3. On the exact proposed commit, run `pnpm verify` and
   `pnpm release:check --tag vX.Y.Z` with the actual version. Confirm that
   remote CI passed on that SHA and the tag is unused. The local checker
   catches inconsistent versions, dates and notes; it never contacts GitHub.
4. After explicit approval, prepare a draft release for the reviewed SHA.
   Use [generated notes](../.github/release.yml) for PR credits, then reconcile
   them with the human changelog. Check accessibility, privacy and migration
   notes. Verify the tag target, publish and check the visible release as a reader.
5. Fix errors with a superseding version. Never move a published tag.
   For hosting and data readiness see the separate [service runbook](67-public-launch-p0-runbook.md).

No merge, tag, package publication, course import or deployment is triggered
by the checker or release notes configuration.
