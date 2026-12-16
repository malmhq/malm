# Observability

`apps/api/src/observability` gives every server process the same three signals:

- **Logs**: one JSON line per event on stderr, with `timestamp`, `severity`,
  `service_name`, `service_version`, `event`, `outcome`, `trace_id` and `span_id`.
- **Traces**: OpenTelemetry over OTLP, every request sampled by default.
  `observability/instrument.ts` starts the OpenTelemetry Node SDK with HTTP,
  Fastify and `pg` instrumentation in the API, controller and publisher.
- **Metrics**: Prometheus text from `startMetricsServer`, bound to `127.0.0.1`
  unless configured otherwise.

## What each process emits

| Process | Service name | Signals |
| --- | --- | --- |
| API | `malm-api` | An `http_request` log per request (route template, status, duration, actor, organization and execution IDs). `/metrics` on the private listener: request counts, durations and storage operations. |
| Controller | `malm-execution-controller` | Metrics on `CONTROLLER_METRICS_PORT` (3115): attempts by status, active trials, phase durations (runtime, stop, capture, upload, release), memory and disk headroom. |
| Report publisher | `malm-report-publisher` | Logs and traces. |

Storage calls add spans and `dependency_operation_finished` logs
(`operations.ts`). The CLI sends `MALM_TRACEPARENT` as W3C trace context, so a
CLI command and its API calls share a trace. The API stores the request's
`traceparent`; the controller's attempt work and the publisher continue it as
consumer spans.

## Privacy

Logs and spans carry IDs, route templates and outcomes, never request bodies,
secret values or prompts. A trial holds a model provider key only on local
Docker.

## Configuration

The loader (`node --import`) does nothing unless `OTEL_EXPORTER_OTLP_ENDPOINT`
or `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` is set. Then the SDK reads the standard
`OTEL_*` variables: headers, sampler (`OTEL_TRACES_SAMPLER`,
`OTEL_TRACES_SAMPLER_ARG`), `OTEL_SERVICE_NAME` and `OTEL_RESOURCE_ATTRIBUTES`.
The service name defaults per process and `service.version` is the release
version. `pg` spans carry parameterised SQL text, never parameter values.

Malm Cloud runs this same code; its dashboards and alerts live in a private repo.
