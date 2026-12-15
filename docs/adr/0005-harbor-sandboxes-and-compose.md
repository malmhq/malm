# 5. Harbor runs every sandbox; Compose installs Malm

**Status:** accepted, December 2026. Supersedes [3](0003-kubernetes-only-execution.md).

## Context

Running evaluations on Kubernetes made Malm own a cluster, a registry, an image
builder and pod hardening before anyone could run an eval. Sandboxing is not the
product, and that path was most of the setup and isolation code. At the same
time, a user with no provider account still needs a way to run an eval on the
machine in front of them.

## Decision

- Every sandbox is a Harbor environment that Malm does not implement: a hosted
  provider (E2B, SlashInfra), or Harbor's own local `docker` environment, which
  is the default. Kubernetes and k3d are removed.
- Malm runs every hosted provider through Harbor's environment interface,
  loaded by name from a provider registry. Where Harbor has no environment for
  a provider (SlashInfra, amended 15 Dec 2026), Malm may write one driver file
  on Harbor's `BaseEnvironment` with nothing Malm-specific in its generic part,
  to be replaced by Harbor's own if it ships one.
- Malm's services run as one Docker Compose project. `malm server up` starts it,
  and Docker Compose is the only way to run Malm. There is no Helm chart.
- One setting per organization selects where trials run. Reviews and analysis
  run as controller-local children on the server's Docker daemon.
- Harbor creates every sandbox. The controller records the name and intent
  first, then records the sandbox's opaque `{kind, id, labels}` and finds it
  again by those after a crash.
- There is no model gateway. A provider's proxy holds the model key and adds it
  to model calls; local Docker delivers the key into the sandbox after a warning.

## Consequences

- Installing Malm needs only Docker with 6 GiB of memory.
- The Compose controller mounts the user's Docker socket, so a local Docker
  trial reaches the same daemon as the user's own containers. Untrusted
  evaluations belong on a hosted provider, and Malm says so before a run.
- Every trial starts from one published runtime image and installs its candidate
  again, because nothing builds an image per eval. A source that compiles is
  slower on every trial.
- Evidence lands on the controller's disk before capture seals it into object
  storage; it never passes through a sandbox.
- Reviewers and analysts run in a hardened container on the controller's Docker
  daemon, or in the provider sandbox for provider organizations.
