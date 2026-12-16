# Observability

`apps/api/src/observability` gives every server process the same three signals:

- **Logs**: one JSON line per event on stderr, with `timestamp`, `severity`,
  `service_name`, `service_version`, `event`, `outcome`, `trace_id` and `span_id`.
- **Traces**: OpenTelemetry over OTLP/HTTP, ratio-sampled (10% by default).
  Spans are capped at 32 attributes of 256 characters, with no events or links.
- **Metrics**: recorded through the OpenTelemetry metrics API, so they cost
  nothing unless the SDK is started with `OTEL_METRICS_EXPORTER` set to
  `prometheus` (scrape endpoint) or `otlp` (push). There is no `/metrics` route.

## What each process emits

| Process | Service name | Signals |
| --- | --- | --- |
| API | `malm-api` | An `http_request` log per request (route template, status, duration, actor, organization and execution IDs). Metrics: HTTP request durations by method, route template and status, and storage operation durations. |
| Controller | `malm-execution-controller` | Metrics: attempts by status, active trials, oldest waiting analysis, phase durations, storage operation durations. |
| Report publisher | `malm-report-publisher` | Logs, traces and storage operation durations. |

Storage calls add spans and `dependency_operation_finished` logs
(`operations.ts`). The CLI sends `MALM_TRACEPARENT` as W3C trace context, so a
CLI command and its API calls share a trace.

## Privacy

Logs and spans carry IDs, route templates and outcomes, never request bodies,
secret values or prompts. Attribute values are length-capped. A trial holds
a model provider key only on local Docker.

## Configuration

`OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`, `OTEL_SERVICE_VERSION`,
`OTEL_DEPLOYMENT_ENVIRONMENT` and `OTEL_TRACES_SAMPLER_ARG`
(`telemetry.schema.ts`). The Compose project sets them from its environment.
With no endpoint, traces are not exported.

Malm Cloud runs this same code; its dashboards and alerts live in a private repo.
