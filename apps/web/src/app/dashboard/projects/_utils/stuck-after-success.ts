/**
 * WEB-044: "the run succeeded but the route does not answer".
 *
 * A `success` deployment only says the orchestrator finished. Nothing in the API
 * probes the route afterwards (`deployment.healthCheckUrl` is stored, never
 * called back), so this helper never claims the app answers or 502s. It reports
 * the contradiction the console CAN see — no route, or no serving container —
 * and lists the facts it cannot see, so the panel stays honest.
 *
 * `stuck: true` therefore reads as "this console can see nothing that would
 * serve this route", not "the route returned an error".
 */

const SUCCESS = new Set(['success', 'deployed', 'completed'])

/** Statuses that mean "there is a process to send traffic to". */
const RUNNING = new Set(['running'])

/** Health values that still count as serving: `none` = no healthcheck configured. */
const NOT_SERVING_HEALTH = new Set(['unhealthy', 'starting'])

export interface ServingReplica {
    status: string
    health: string
}

export interface StuckAfterSuccessInput {
    /** `deployment.status` of the selected run. */
    status: string
    /** `deployment.domainUrl` — set only when a domain binding produced it. */
    domainUrl?: string | null
    /** The lane-derived service URL, when the ingress read model was loaded. */
    laneUrl?: string | null
    /** `deployment.healthCheckUrl`, when the run recorded a probe. */
    healthCheckUrl?: string | null
    /** Containers the page listed for this run's environment. */
    replicas: readonly ServingReplica[]
    /** True while the container list is loading or failed: absence proves nothing. */
    replicasUnknown?: boolean
    /** True while the service/project/ingress reads are loading or failed: a lane URL may just be missing. */
    routeDataMissing?: boolean
}

export type StuckReason =
    | 'not-success'
    | 'serving'
    | 'no-route'
    | 'no-route-data'
    | 'no-replica'
    | 'no-serving-replica'
    | 'no-replica-data'

export interface StuckAfterSuccessState {
    stuck: boolean
    reason: StuckReason
    /** The route the console believes should answer, when one is known. */
    route: string | null
    /** What this console can see, one fact per sentence. */
    evidence: string[]
    /** What the page cannot see, so the panel never implies a probe it did not run. */
    notReported: string[]
}

function usable(value: string | null | undefined): string | null {
    const trimmed = value?.trim()
    if (!trimmed) return null
    return trimmed
}

function isServing(replica: ServingReplica): boolean {
    return (
        RUNNING.has(replica.status.toLowerCase()) &&
        !NOT_SERVING_HEALTH.has(replica.health.toLowerCase())
    )
}

function describeReplicas(replicas: readonly ServingReplica[]): string {
    const counts = new Map<string, number>()
    for (const replica of replicas) {
        const key = `${replica.status}/${replica.health}`
        counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return [...counts.entries()]
        .map(([state, count]) => `${String(count)} × ${state}`)
        .join(', ')
}

export function selectStuckAfterSuccess(
    input: StuckAfterSuccessInput
): StuckAfterSuccessState {
    const route = usable(input.domainUrl) ?? usable(input.laneUrl)
    const notReported = [
        'The HTTP response of the route: no post-deploy route probe is recorded.',
        'Ingress upstream health: the ingress read model lists lanes, not upstreams.',
        input.healthCheckUrl
            ? `The recorded health probe (${input.healthCheckUrl}) result: the API stores the URL, not its last result, and the UI has no re-run hook yet.`
            : 'A health check: this run recorded no health check URL, and the UI has no re-run hook yet.',
        'Containers on other nodes: the container list is read from the node serving this console.',
    ]

    if (!SUCCESS.has(input.status.toLowerCase())) {
        return {
            stuck: false,
            reason: 'not-success',
            route,
            evidence: [`Run status is "${input.status}".`],
            notReported,
        }
    }

    const evidence = ['Run status is "success".']

    if (input.replicasUnknown === true) {
        return {
            stuck: false,
            reason: 'no-replica-data',
            route,
            evidence: [
                ...evidence,
                'The container list for this environment is not available, so it cannot show a missing replica.',
            ],
            notReported,
        }
    }

    if (route === null) {
        if (input.routeDataMissing === true) {
            return {
                stuck: false,
                reason: 'no-route-data',
                route,
                evidence: [
                    ...evidence,
                    'The service, project or ingress data this page needs to derive a lane URL is not available yet.',
                ],
                notReported,
            }
        }
        return {
            stuck: true,
            reason: 'no-route',
            route,
            evidence: [
                ...evidence,
                'No domain was recorded on this run and no lane URL could be derived for the service.',
            ],
            notReported,
        }
    }

    evidence.push(`Route: ${route}.`)

    if (input.replicas.length === 0) {
        return {
            stuck: true,
            reason: 'no-replica',
            route,
            evidence: [
                ...evidence,
                'No container of this service is listed in this environment.',
            ],
            notReported,
        }
    }

    const serving = input.replicas.filter(isServing).length
    if (serving === 0) {
        return {
            stuck: true,
            reason: 'no-serving-replica',
            route,
            evidence: [
                ...evidence,
                `${String(input.replicas.length)} container(s) listed, none serving (${describeReplicas(input.replicas)}).`,
            ],
            notReported,
        }
    }

    return {
        stuck: false,
        reason: 'serving',
        route,
        evidence: [
            ...evidence,
            `${String(serving)} of ${String(input.replicas.length)} container(s) serving.`,
        ],
        notReported,
    }
}

/** Panel copy for a stuck state; one sentence naming why the route has no upstream. */
export const STUCK_COPY: Record<
    Extract<StuckReason, 'no-route' | 'no-replica' | 'no-serving-replica'>,
    string
> = {
    'no-route':
        'The run succeeded but nothing routes to it: no domain was recorded and no lane URL could be derived. Requests cannot reach this run at all.',
    'no-replica':
        'The run succeeded and a route exists, but no container of this service is listed in this environment. The ingress has no upstream to forward requests to.',
    'no-serving-replica':
        'The run succeeded and a route exists, but no listed container is running and healthy. Requests reach the ingress and cannot be forwarded.',
}
