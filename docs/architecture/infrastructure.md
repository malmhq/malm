# Infrastructure

Malm ships as one Helm chart, `charts/malm` (Kubernetes 1.27 or later).
`malm server up` installs the same chart into a local k3d cluster. Malm Cloud
runs this same code; its hosts and deploy pipeline live in a private repo.

## Helm chart

| Templates | Installs |
| --- | --- |
| `product/` | API (public and private Services), report publisher |
| `stateful/` | Postgres and SeaweedFS object storage, each replaceable through `external.*` |
| `controller/` | Execution controller Deployment, state volume, RBAC, NetworkPolicy (off by default) |
| `trials/` | The trials namespace: restricted pod security, default-deny network, `malm-trial-disk` StorageClass |
| `preparation/` | Builder namespace, admission policies, BuildKit service account, NetworkPolicies |
| `jobs/` | The pre-upgrade migration Job |
| `validate.yaml` | Install-time checks: distinct buckets, a separate trials namespace, a pinned runtime and compute image when the controller is on |

## Images

- `apps/api/Dockerfile`: API, report publisher and migrations.
- `apps/api/controller.Dockerfile`: the execution controller.
- `infra/kubernetes/trials/runtime/Dockerfile`: the compute image trials run in.
- `infra/kubernetes/preparation/Dockerfile`: the preparation builder.

## `malm server up`

Code: `apps/cli/src/server/`. It needs only Docker with at least 6 GiB of
memory; k3d, k3s, Helm, kubectl and skopeo run as pinned containers.

1. Check Docker, the checkout and ports.
2. Create the k3d cluster `malm` (one server, two agents, one for preparation).
3. Build the four images and push them to a local registry on port 5001.
4. Install the chart with `controller.localInstall` and serve the API on
   `127.0.0.1:3100`.
5. Create the first admin and save a CLI profile.

The controller starts only when the trial runtime is installed. Model keys are
organization `model` secrets, not server environment variables. Related
commands: `malm server down|status|logs|reset`.

## Execution boundaries

The controller starts a child pod per attempt. The child starts the trial pod
in the trials namespace through Harbor
(`apps/evals/src/execution/harbor/harbor-kubernetes-environment.py`). The trial
pod runs as non-root on a read-only root filesystem with all capabilities
dropped and no service account token. Its NetworkPolicy allows only DNS, the
model provider and the interface's allowed endpoints. A child pod gets a
Kubernetes token only when its profile needs one, and then only for an hour.

Offline children (report, grading, analysis preparation, and recovering review
and analysis) and the Linear inspector run in pods that the same Harbor
environment builds with its `child` profile. The controller drives it through
`kubernetes-control.py` (`controller/sandbox/kubernetes-child.ts`). Each pod is
tokenless, runs on the child node pool and gets a deny-all NetworkPolicy; the
inspector may reach only its pinned IPv4 on TCP 443. The invocation reaches the
helper on stdin and the pod as an uploaded file. The environment publishes an
output only after its byte count and declared SHA-256 match. The controller
still checks the node's pid limit and the greeting, and stops the pod by UID.

### Provider sandboxes

When the organization selected a Harbor provider instead of Kubernetes, the
controller runs one attempt per Harbor job in its own container (Compose, or
the controller pod) and creates no pods. It records the attempt's sandbox name
and labels before Harbor starts anything, then records the identity Harbor
reports on the trial start. A crash finds that sandbox by its id or labels and
adopts or removes it through `harbor-sandbox-control.py`, which calls the
provider environment's own classmethods and confirms every kill. The provider
key is read from the organization's `sandbox` secret, written root-only for the
helper and never stored in a record or evidence. Harbor writes the trial
evidence straight onto the controller's disk, and capture seals it there.
A provider run's admission is the per-organization sandbox cap
(`CONTROLLER_SANDBOXES_PER_ORG`) instead of the host memory check.

### Reviews and analysis without Kubernetes

A review or an analysis needs a reviewer sandbox only on Kubernetes. With a
Docker or provider sandbox, the controller runs the same `controller-judge.js` /
`controller-analysis.js` entries as children of its own container and never
plans, places, grants or releases a reviewer through the Kubernetes adapter.

- **Docker** starts the reviewer or analyst in a hardened container on the
  controller's Docker daemon. This needs the daemon and `MALM_HOME` mounted at
  the same path, which the Compose controller has.
- **A provider** builds the reviewer sandbox from the pinned review recipe and
  starts it through Harbor, like a trial. The model key is pushed to the
  provider's secret store and the proxy adds it at the model host, so the sandbox
  only holds a placeholder. Provider reviews are refused for a provider that
  cannot hide the key, and the controller touches the Docker daemon only for
  Docker.

A saved action records a controller-local stop proof (`controller_local_child_v1`)
instead of a pod proof: the child cannot outlive the controller's container, and
a crashed review is closed failed rather than replayed. Preparation still runs on
Kubernetes until it moves to the sandbox.

## Cancellation and recovery

`POST /v1/orgs/:orgId/executions/:id/cancel` records the request on the
execution; the controller reads it and stops that execution's work. After a restart,
`recoverControllerAttempt` (`controller/recovery.ts`) recovers only the recorded
resource and never restarts the agent's work. A trial's resources are released
only after its capture is verified and acknowledged in Postgres.

## Other folders

`infra/kubernetes` holds the trial runtime and builder images. `infra/images`
builds the runtime image bundle that `malm server up` loads.
