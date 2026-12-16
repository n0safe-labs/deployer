/**
 * Access-log query example.
 *
 * Calls the typed `accessLog.query` wrapper (`GET /api/v1/access-log`, feature
 * `access_log`, scope `access_log.read`) for this workload's own service only
 * and prints the aggregate summary plus a redacted event sample.
 *
 * Run on a deployed workload:
 *   bun --bun examples/runtime-sdk/access-log/index.ts
 *
 * Optional environment:
 *   DEPLOYER_ACCESS_LOG_WINDOW=1h|6h|24h|7d
 *   DEPLOYER_ACCESS_LOG_HOSTNAME=api.example.com
 *   DEPLOYER_ACCESS_LOG_LIMIT=50
 *
 * In your own app import from '@deployer/runtime-sdk' instead of the relative
 * source path below.
 */
import {
    PlatformAbsentError,
    RuntimeClient,
    RuntimeHttpError,
    isRuntimeError,
} from '../../../packages/runtime-sdk/src/index.ts'

import type { AccessLogWindow } from '../../../packages/runtime-sdk/src/index.ts'

const rawWindow = process.env.DEPLOYER_ACCESS_LOG_WINDOW ?? '1h'
const windows: readonly AccessLogWindow[] = ['1h', '6h', '24h', '7d']
const window: AccessLogWindow = windows.includes(rawWindow as AccessLogWindow)
    ? (rawWindow as AccessLogWindow)
    : '1h'
const rawLimit = Number(process.env.DEPLOYER_ACCESS_LOG_LIMIT ?? 50)
const limit = Number.isSafeInteger(rawLimit) ? rawLimit : 50
const hostname = process.env.DEPLOYER_ACCESS_LOG_HOSTNAME

const runtime = new RuntimeClient({
    ...(process.env.DEPLOYER_RUNTIME_TOKEN_FILE === undefined
        ? {}
        : { tokenFile: process.env.DEPLOYER_RUNTIME_TOKEN_FILE }),
    timeoutMs: 15_000,
})

try {
    if (!runtime.isAvailable()) {
        throw new PlatformAbsentError('DEPLOYER_RUNTIME_SOCKET')
    }

    const page = await runtime.accessLog.query({
        window,
        limit,
        ...(hostname === undefined || hostname === '' ? {} : { hostname }),
    })
    console.log(
        `access-log service=${page.serviceId} window=${page.window} requests=${String(page.totalRequests)} sample=${String(page.sampleCount)} truncated=${String(page.truncated)}`
    )
    console.log(
        `statusClasses 2xx=${String(page.statusClasses['2xx'])} 4xx=${String(page.statusClasses['4xx'])} 5xx=${String(page.statusClasses['5xx'])}`
    )
    console.log(
        `latency p50=${String(page.latency.p50Ms)} p95=${String(page.latency.p95Ms)} max=${String(page.latency.maxMs)}`
    )
    for (const event of page.events) {
        console.log(
            `${event.occurredAt} ${event.method} ${event.hostname}${event.path} ${String(event.status)} ${String(event.durationMs ?? '-')}ms`
        )
    }
    if (page.nextCursor !== null) {
        console.log(`nextCursor=${page.nextCursor}`)
    }
} catch (error) {
    if (error instanceof PlatformAbsentError) {
        console.error(`UNAVAILABLE [missing-platform] ${error.message}`)
        process.exitCode = 2
    } else if (
        error instanceof RuntimeHttpError &&
        error.code === 'FAILED_PRECONDITION' &&
        reasonOf(error) === 'access_log_source_unconfigured'
    ) {
        console.error(
            'UNAVAILABLE [access-log-source-unconfigured] No ingress host is attributed to this service; configure an ingress route or service domain first.'
        )
        process.exitCode = 2
    } else if (isRuntimeError(error)) {
        console.error(
            `RUNTIME_ERROR [${error.code ?? error.kind}] ${error.message}`
        )
        process.exitCode = 1
    } else {
        console.error(error)
        process.exitCode = 1
    }
} finally {
    await runtime.close()
}

function reasonOf(error: RuntimeHttpError): string | undefined {
    return typeof error.body === 'object' && error.body !== null
        ? ((error.body as { readonly reason?: unknown }).reason as
              string | undefined)
        : undefined
}
