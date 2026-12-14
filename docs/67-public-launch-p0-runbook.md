# Release checks

These checks describe an operator's responsibilities. The local catalog is a
fixture. Cloning the repository, passing CI or starting a server does not make
any course public, configure a hosted project or authorize a release.

## Before a release

1. Run `pnpm verify` from a clean checkout. Check the selected revision and all
   migration prerequisites against the intended environment. Never apply a
   development history or a seed file to a shared database by default.
2. Configure an operator identity, support address and canonical HTTPS origin.
   Check authentication redirects, email delivery, data export and deletion
   with authorized test accounts. Do not copy server credentials into the web
   bundle or browser storage.
3. Verify official sources, recording rights, course editions, lesson order and
   embedded playback. State gaps and unavailable recordings explicitly. Publish
   only the revision that was reviewed.
4. Check keyboard navigation, note recovery and progress isolation. Verify that
   a return visit resumes the right lecture without starting playback on its own.

## Preview and rollback

The public source repo does not deploy on push. A separately authorized
preview run in a separately linked environment must not promote traffic.
For a Vercel preview, the explicit command is
`vercel deploy --yes --target=preview --skip-domain`. Confirm the deployment
`target` is `preview`, its source is the intended commit, and there are
**no production aliases** before testing. Do not put preview credentials in
the repository or a pull request.

Check `/api/health` for liveness and `/api/ready` for release readiness.
An unconfigured installation, a review-only catalog, an empty publication
or an unavailable catalog must not count as a successful launch.

Retain the last verified build and verify rollback compatibility before
promotion. If verification fails, stop promotion. Restoring a web build
does not roll back a database or unpublish content. Treat those as separate
decisions and protect existing learner data.
