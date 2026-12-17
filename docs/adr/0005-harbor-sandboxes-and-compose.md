# 5. Harbor runs every sandbox; Compose installs Malm

**Status:** accepted, December 2026. Supersedes [3](0003-kubernetes-only-execution.md).

## Context

Running evaluations on Kubernetes made Malm own a cluster, a registry, an image
builder and pod hardening before anyone could run an eval. Sandboxing is not the
product, and that path was most of the setup and isolation code. At the same
time, a user with no provider account still needs a way to run an eval on the
machine in front of them.

## Decision

- Every sandbox runs through Harbor's environment interface: a hosted provider,
  or Harbor's own local `docker` environment, which is the default. Kubernetes
  and k3d are removed.
- A provider is one entry in the provider profile table in `packages/contracts`:
  its Harbor environment, the variables it needs, its options and its facts
  (keeps the key out, caps a lifetime, can be found and deleted, runs live).
  The API, the CLI and the generated docs pages read that table, and the core
  reads its facts, never a provider's name. Adding a provider is one entry.
- One generic Harbor module loads any provider's environment class by name.
  Where Harbor has no environment for
  a provider (SlashInfra, amended 15 Dec 2026), Malm may write one driver file
  on Harbor's `BaseEnvironment` with nothing Malm-specific in its generic part,
  to be replaced by Harbor's own if it ships one.
- Malm's services run as one Docker Compose project. `malm server up` starts it,
  and Docker Compose is the only way to run Malm. There is no Helm chart.
- One setting per organization selects where a run happens. Setup,
  trials, reviews and analysis all run on the selected provider, so a hosted
  provider needs no local Docker daemon for the run. Reviews and analysis are
  controller-local children that drive a sandbox of that provider; only local
  Docker runs them on the server's Docker daemon.
- Harbor creates every sandbox. The controller records the name and intent
  first, then records the sandbox's opaque `{kind, id, labels}` and finds it
  again by those after a crash.
- A sandbox secret holds every variable its provider's profile names, as one
  JSON object when there are several. Each is passed to Harbor and never written
  to evidence. An eval's `env` names exist only inside the sandbox: outside it,
  each value travels under a `MALM_TRIAL_ENV_<NAME>` variable, so an eval may
  use a name a provider uses for its own credential. Only names that change how
  the sandbox runs (for example `PATH` and `MALM_*`) are refused; the full list is in the eval.json reference.
- When a provider's facts say Malm cannot find and delete a leftover sandbox,
  the controller releases it through Harbor and records "released, unverified".
  Trials, reviews and analysis still finish and say so.
- There is no model gateway. A provider's proxy holds the model key and adds it
  to model calls; local Docker delivers the key into the sandbox after a warning.

## Consequences

- Installing Malm needs only Docker with 6 GiB of memory.
- The Compose controller mounts the user's Docker socket, so a local Docker
  trial reaches the same daemon as the user's own containers. Untrusted
  evaluations belong on E2B or SlashInfra, which keep the model key out, and
  Malm says so before a run.
- Every trial starts from one published runtime image and installs its candidate
  again, because nothing builds an image per eval. A source that compiles is
  slower on every trial.
- Evidence lands on the controller's disk before capture seals it into object
  storage; it never passes through a sandbox.
- Reviewers and analysts run in a hardened container on the controller's Docker
  daemon, or in the provider sandbox when a hosted provider is selected.
