/**
 * The side-effect bootstrap every tier imports FIRST in `main.ts`.
 *
 * ESM evaluates this module before the imports that follow it, so the SDK
 * instruments express/pg/Nest before they load. The service name comes from
 * OTEL_SERVICE_NAME (compose sets it per tier); the package name is a useful
 * fallback under `bun run start`, and 'unknown-service' is the honest last
 * resort (a trace attributed to the wrong tier is worse than an unattributed
 * one).
 */
import { startTracing } from './tracing'

startTracing({
    serviceName:
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime service name, not a build variable
        process.env.OTEL_SERVICE_NAME ??
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- Bun sets this when a tier starts via `bun run start`
        process.env.npm_package_name ??
        'unknown-service',
})
