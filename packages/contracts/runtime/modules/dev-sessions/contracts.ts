import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    getDevSessionHistoryRequestSchema,
    getDevSessionHistoryResponseSchema,
    getDevSessionRequestSchema,
    getDevSessionResponseSchema,
    getServiceEnvironmentCapabilityRequestSchema,
    getServiceEnvironmentCapabilityResponseSchema,
    heartbeatDevSessionRequestSchema,
    heartbeatDevSessionResponseSchema,
    probeDevSessionCapabilityRequestSchema,
    probeDevSessionCapabilityResponseSchema,
    reapDevSessionsRequestSchema,
    reapDevSessionsResponseSchema,
    setServiceEnvironmentCapabilityRequestSchema,
    setServiceEnvironmentCapabilityResponseSchema,
    startDevSessionRequestSchema,
    startDevSessionResponseSchema,
    stopDevSessionRequestSchema,
    stopDevSessionResponseSchema,
} from './schemas'

/**
 * Development-session procedures, served by the runtime (D04).
 *
 * Router keys are the logical names the runtime tier implements against:
 * `startDevSession`, `stopDevSession`, `heartbeatDevSession`,
 * `getDevSession`, `reapDevSessions`, `getServiceEnvironmentCapability`,
 * `setServiceEnvironmentCapability`, `probeDevSessionCapability` — each also
 * exported below under its `…Contract` const name.
 *
 * Refusals (unsupported node, development not enabled, expired/revoked token)
 * are typed answers in the service, declared here through the standard domain
 * error contracts like every other runtime procedure.
 */

const startOps = standard.zod(startDevSessionResponseSchema, 'startDevSession')
const stopOps = standard.zod(stopDevSessionResponseSchema, 'stopDevSession')
const heartbeatOps = standard.zod(
    heartbeatDevSessionResponseSchema,
    'heartbeatDevSession'
)
const getOps = standard.zod(getDevSessionResponseSchema, 'getDevSession')
const historyOps = standard.zod(
    getDevSessionHistoryResponseSchema,
    'getDevSessionHistory'
)
const reapOps = standard.zod(reapDevSessionsResponseSchema, 'reapDevSessions')
const getCapabilityOps = standard.zod(
    getServiceEnvironmentCapabilityResponseSchema,
    'getServiceEnvironmentCapability'
)
const setCapabilityOps = standard.zod(
    setServiceEnvironmentCapabilityResponseSchema,
    'setServiceEnvironmentCapability'
)
const probeOps = standard.zod(
    probeDevSessionCapabilityResponseSchema,
    'probeDevSessionCapability'
)

/** POST /dev-sessions — start (or return the live) session for one service. */
export const startDevSessionContract = startOps
    .create()
    .path('/dev-sessions')
    .summary('Start a development session (token shown once)')
    .input((b) => b.body(startDevSessionRequestSchema))
    .output(startDevSessionResponseSchema)
    .tags('Dev sessions')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /dev-sessions/stop — deterministic teardown of a live session. */
export const stopDevSessionContract = stopOps
    .create()
    .path('/dev-sessions/stop')
    .summary('Stop a development session')
    .input((b) => b.body(stopDevSessionRequestSchema))
    .output(stopDevSessionResponseSchema)
    .tags('Dev sessions')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /dev-sessions/heartbeat — caller presents the token it was issued. */
export const heartbeatDevSessionContract = heartbeatOps
    .create()
    .path('/dev-sessions/heartbeat')
    .summary('Heartbeat a development session')
    .input((b) => b.body(heartbeatDevSessionRequestSchema))
    .output(heartbeatDevSessionResponseSchema)
    .tags('Dev sessions')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * GET /dev-sessions/current — the service's live session, if any.
 *
 * `list()`, not `read()`: `read()` always contributes an `{ id }` params part
 * this query-only read does not carry; `list()` starts with no input, so the
 * declared query alone defines `{ query }`.
 */
export const getDevSessionContract = getOps
    .list()
    .path('/dev-sessions/current')
    .summary('Read the current development session of a service')
    .input((b) => b.query(getDevSessionRequestSchema))
    .output(getDevSessionResponseSchema)
    .tags('Dev sessions')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /dev-sessions/history — one session's bounded, redacted timeline. */
export const getDevSessionHistoryContract = historyOps
    .list()
    .path('/dev-sessions/history')
    .summary('Read one development session history timeline')
    .input((b) => b.query(getDevSessionHistoryRequestSchema))
    .output(getDevSessionHistoryResponseSchema)
    .tags('Dev sessions')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /dev-sessions/reap — expire/revoke sessions past TTL or heartbeat. */
export const reapDevSessionsContract = reapOps
    .create()
    .path('/dev-sessions/reap')
    .summary('Reap expired and heartbeat-stale development sessions')
    .input((b) => b.body(reapDevSessionsRequestSchema))
    .output(reapDevSessionsResponseSchema)
    .tags('Dev sessions')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * GET /dev-sessions/capability — one service/environment row, or deny.
 * `list()` for the same reason as `getDevSession` above: no phantom params.
 */
export const getServiceEnvironmentCapabilityContract = getCapabilityOps
    .list()
    .path('/dev-sessions/capability')
    .summary('Read one service environment capability row')
    .input((b) => b.query(getServiceEnvironmentCapabilityRequestSchema))
    .output(getServiceEnvironmentCapabilityResponseSchema)
    .tags('Dev sessions')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * POST /dev-sessions/capability — upsert the row. The actor is taken from the
 * authenticated context by the implementer, never from this body.
 */
export const setServiceEnvironmentCapabilityContract = setCapabilityOps
    .create()
    .path('/dev-sessions/capability')
    .summary('Set one service environment capability row')
    .input((b) => b.body(setServiceEnvironmentCapabilityRequestSchema))
    .output(setServiceEnvironmentCapabilityResponseSchema)
    .tags('Dev sessions')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /dev-sessions/capability/probe — what this node can actually run. */
export const probeDevSessionCapabilityContract = probeOps
    .create()
    .path('/dev-sessions/capability/probe')
    .summary('Probe this node for development-session support')
    .input((b) => b.body(probeDevSessionCapabilityRequestSchema))
    .output(probeDevSessionCapabilityResponseSchema)
    .tags('Dev sessions')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const devSessionsContract = oc
    .meta(openapi({ tags: ['Dev sessions'] }))
    .router({
        startDevSession: startDevSessionContract,
        stopDevSession: stopDevSessionContract,
        heartbeatDevSession: heartbeatDevSessionContract,
        getDevSession: getDevSessionContract,
        getDevSessionHistory: getDevSessionHistoryContract,
        reapDevSessions: reapDevSessionsContract,
        getServiceEnvironmentCapability:
            getServiceEnvironmentCapabilityContract,
        setServiceEnvironmentCapability:
            setServiceEnvironmentCapabilityContract,
        probeDevSessionCapability: probeDevSessionCapabilityContract,
    })

export type DevSessionsContract = typeof devSessionsContract

// Logical-name aliases: the router keys above are the implementation targets.
export {
    startDevSessionContract as startDevSession,
    stopDevSessionContract as stopDevSession,
    heartbeatDevSessionContract as heartbeatDevSession,
    getDevSessionContract as getDevSession,
    getDevSessionHistoryContract as getDevSessionHistory,
    reapDevSessionsContract as reapDevSessions,
    getServiceEnvironmentCapabilityContract as getServiceEnvironmentCapability,
    setServiceEnvironmentCapabilityContract as setServiceEnvironmentCapability,
    probeDevSessionCapabilityContract as probeDevSessionCapability,
}
