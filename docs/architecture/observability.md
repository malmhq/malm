# Observability

The API, the execution controller and the report publisher (`apps/api`) emit
logs always, and traces and metrics only when an operator opts in. Operators
read [Logs, health, traces and metrics](../site/self-host/observability.mdx).

## Logs

- All three processes log through pino, one JSON line per event on
  stdout/stderr. The logger configuration sets `timestamp`, `severity`,
  `service_name` and `service_version` once; call sites pass only `event` and
  the known IDs (`organization_id`, `evaluation_id`, `execution_id`,
  `trial_id`, `request_id`; `trace_id` and `span_id` come from the active span).
- Never log request bodies, prompts, secret values or failure causes. The
  controller writes a cause to its private diagnostic receipt and logs only a
  stable code.

## Health

Each process serves `/health/live` and `/health/ready`: the API on its private
listener, the controller and publisher on `127.0.0.1`. Compose health checks run
`node dist/operations/readiness.js api|controller|publisher`. Readiness fails
when a process cannot do its work, such as a controller loop that stopped
making progress.

## Traces

OpenTelemetry, configured only by standard variables
(`OTEL_EXPORTER_OTLP_ENDPOINT` or `_TRACES_ENDPOINT`, `_HEADERS`,
`OTEL_SERVICE_NAME`, `OTEL_RESOURCE_ATTRIBUTES`, `OTEL_TRACES_SAMPLER`,
`OTEL_TRACES_SAMPLER_ARG`). With no endpoint, no tracer provider or exporter
starts. The default sampler is parent-based always-on.

The CLI sends `MALM_TRACEPARENT` as W3C trace context. The API stores it on
execution and publication work requests, and the controller and publisher
continue it, so one trace covers the command, the request, the attempt and the
publication.

## Metrics

Recorded through the OpenTelemetry metrics API. `OTEL_METRICS_EXPORTER`
chooses `prometheus` (a scrape endpoint on a private address) or `otlp`. With it
unset, no metrics listener starts.

Keep a metric only if someone would act when it changes. Labels are bounded:
route templates, statuses, operations, outcomes and phases. Never put an
organization, evaluation, execution or trial ID in a label.

## Compose

`infra/compose/compose.yaml` passes the `OTEL_*` variables above, except
`OTEL_SERVICE_NAME`, from the environment of `malm server up` to all three
services, empty when unset. Each process sets its own default service name.

Malm ships no dashboards or alert rules.
