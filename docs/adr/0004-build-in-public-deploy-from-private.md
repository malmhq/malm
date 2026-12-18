# 4. Build in public, deploy from private

**Status:** accepted, December 2026. This rewrites the November 2026 decision
that kept the deploy tooling public. The move is done.

## Context

Malm is developed in the open, but Malm Cloud's production details (hosts,
networks, secrets and deploy credentials) must not be public. The public
repository's CI also must not reach production, because forks and outside pull
requests run in it.

The first version of this decision kept the deploy tooling public and kept only
the deploy pipeline's configuration and credentials private. That split forced
every cloud-only change to work in the public tree or be hidden again by the
export, and it left the private repository reading build and deploy steps from
the public one. Public CI also carried a self-hosted runner and deploy workflows
that only Malm Cloud uses.

## Decision

- The public repository holds the product: the CLI, published to npm, the API
  and controller images, and everything self-hosting needs, including the
  Docker Compose project that `malm server up` runs.
- Hosted deployment lives in a separate private repository. The public
  repository does not describe it.
- The private repository builds the product from a public Malm commit SHA. A
  merge in the public repository only names its commit.

## Consequences

- The public repository has no deploy workflow and no self-hosted runner. A
  fork cannot reach a hosted environment.
- The public tree shows the product, not how it is hosted.
- Anything self-hosting needs stays public: the API source and migrations, the
  packages it builds from and the Compose project. A hosting-only need cannot
  move a file self-hosting reads into the private repository.
- Self-hosting is `malm server up`; see
  [5](0005-harbor-sandboxes-and-compose.md).
