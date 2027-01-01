# Storage

Files live in S3-compatible object storage. The Compose project defaults to
SeaweedFS; any S3 API works. `packages/object-storage` wraps the AWS SDK v3
client.

## Client rules

- Writes happen once and are checked by SHA-256 and length. An existing object
  is verified, never overwritten.
- Uploads land under a `staging` key; `seal` copies them server-side to the
  final key and confirms the size.
- JSON reads are capped (256 KiB by default). Streams check bytes and hashes and
  can time out or be cancelled. One object is capped at 5 GiB.
- SDK retries are off. The caller decides what to do after an uncertain result.

## Buckets and keys

Two buckets, which must differ (the report publisher refuses the same name):

- **Private** (`S3_BUCKET`, default `malm-local-evidence`). Organization
  logos sit under `organization-logos/{org}/`, everything else under
  `orgs/{org}/evaluations/{evaluation}/`:
  - `inputs/{upload}/…`: uploaded inputs, sealed after upload completes.
  - `executions/{execution}/objects/{sha256}`: content-addressed trial evidence.
  - `executions/{execution}/controller-results/…`: rendered reports, `results.json` and one
    `traces/{trial}.json` per trial, listed in the run manifest.
  - `executions/{execution}/controller-saved/…`: saved-action checkpoints.
  - `executions/{execution}/analyses/{analysis}/manifests/{hash}`: analysis manifests.
- **Publication** (`S3_PUBLICATION_BUCKET`, default `malm-publications`):
  `orgs/{org}/executions/{execution}/results.json` and
  `traces/{trial}.json`.

Other settings: `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`,
`S3_SECRET_ACCESS_KEY`. Only the API, controller and report publisher hold them.

## Uploads and downloads

Input uploads accept only `application/octet-stream`, get a reserved
three-minute transfer window, and abort if the client disconnects
(`apps/api/src/evals/transfer.ts`). Downloads (`apps/api/src/evals/attachments.ts`) are
always sent as attachments with `nosniff`, a sandboxing CSP, `no-store` and an
`X-Content-SHA256` header.

## Public runs

An organization admin switches a run with
`PUT /v1/orgs/:orgId/executions/:executionId/visibility`. `public` is refused
unless the run is marked cleaned (`redaction_checked`). Otherwise the report
publisher (`apps/api/src/evals/publication/runtime`) copies the run's stored
`results.json` and traces into the publication bucket, and the run becomes
public when the copy finishes. `private` takes effect at once and deletes
nothing. The last request wins. There is no second secret check: publishing
relies on the cleanup done when a trial is captured.

`GET /v1/orgs/:orgId/executions/:executionId/results` and
`.../traces/:trialId` answer members from the private bucket. Without sign-in
they answer only for a public run, from the copy; a private or missing run
gives `404`. A regrade or rerun leaves the copy as published until the run is
published again.

## Controller and trial disk

The controller keeps per-attempt state files in `CONTROLLER_STATE_DIRECTORY`
(under `~/.malm/server/controller/` on the Compose install). Harbor writes a
trial's evidence into that directory on the controller's disk; on local Docker
the bind sources resolve on the daemon's host, which is why `MALM_HOME` is
mounted at the same absolute path. Capture seals the evidence into object
storage, and the staging objects are removed only after a capture is
acknowledged in Postgres.

## Runtime artifact

`apps/evals/build.ts` builds a sealed runtime artifact with a manifest and its
SHA-256. The controller pins it with `CONTROLLER_RUNTIME_SHA256`, and attempts
keep the runtime they started with, so an upgrade never changes the code behind
existing evidence (`controller/release.ts`). A report pins the runtime that
claims it, because it runs no trial code.
