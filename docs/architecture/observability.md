# Observability

The API, the execution controller and the report publisher (`apps/api`) emit
logs always, and traces and metrics only when an operator opts in. Operators
read [Logs, health, traces and metrics](../site/self-host/observability.mdx).
The code is in `apps/api/src/observability`.

## Logs

- All three processes log through pino, one JSON line per event on
  stdout/stderr. `logger.ts` sets `timestamp`, `severity`, `service_name` and
  `service_version` once (and `service_commit` when the image build passes
  `MALM_COMMIT`, as `build-server-images.sh` does, which also tags each image
  `sha-<commit>-<arch>`); call sites pass only `event` and the known IDs
  (`organization_id`, `evaluation_id`, `execution_id`, `trial_id`,
  `request_id`). `trace_id` and `span_id` are added only where a span is
  active, so they appear only when tracing is on.
- The API logs one `http_request` line per request (route template, status,
  outcome, duration, actor). Storage calls log
  `dependency_operation_finished` (`operations.ts`).
- Never log request bodies, prompts, secret values or failure causes. The
  controller writes a cause to its private diagnostic receipt and logs only a
  stable code.

## Health

Each process serves `/health/live` and `/health/ready`. The ports are fixed in
`operations/operations.schema.ts` and the readiness windows are in the operator
page. Compose health checks run
`node dist/operations/readiness.js api|controller|publisher`.

## Traces

`observability/instrument.ts` is a `node --import` loader that starts the
OpenTelemetry Node SDK with HTTP, Fastify and `pg` instrumentation. It does
nothing unless `OTEL_EXPORTER_OTLP_ENDPOINT` or
`OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` is set, or `OTEL_METRICS_EXPORTER` is
`prometheus` or `otlp`. Everything else is a standard `OTEL_*` variable read by
the SDK. The sampler is parent-based always-on, and the service name defaults
per process (`malm-api`, `malm-execution-controller`, `malm-report-publisher`).

Spans: HTTP server, Fastify route, `pg` queries (parameterised SQL, never
values), storage operations and `controller.attempt`. `query-values.ts` takes the
values out of the error texts of every span as it ends. The CLI sends `MALM_TRACEPARENT` as W3C trace context. The API
stores the request's `traceparent` on execution work, and the
controller continues it, so one trace covers the command, the
request and the attempt.

## Metrics

Instruments (`instruments.ts`, `evals/executions/controller/telemetry.ts`) are
no-ops until `OTEL_METRICS_EXPORTER` starts a reader: `prometheus` (scrape
endpoint, default port in the operator page) or `otlp`. There is no `/metrics` route
on the API. HTTP request duration comes from the HTTP instrumentation.

Keep a metric only if someone would act when it changes. Labels are bounded:
route templates, statuses, operations, outcomes, phases. Never put an
organization, evaluation, execution or trial ID in a label.

## Compose

`infra/compose/compose.yaml` passes the `OTEL_*` variables above, except
`OTEL_SERVICE_NAME`, from the environment of `malm server up` to all three
services, empty when unset (the loader treats empty as unset).

Malm ships no dashboards or alert rules.
