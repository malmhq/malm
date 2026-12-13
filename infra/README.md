# Infrastructure

Container assets used by `malm server up` and the trial runtime.

- [`images/`](images/README.md): builds, exports and publishes the runtime
  images that a local server loads.
- [`infra/images/eval-runtime.Dockerfile`](images/eval-runtime.Dockerfile): the
  evaluation runtime image the controller and its children run in.

See the [infrastructure architecture](../docs/architecture/infrastructure.md).
