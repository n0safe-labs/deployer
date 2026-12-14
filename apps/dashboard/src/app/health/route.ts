/**
 * The dashboard's own liveness endpoint.
 *
 * This answers 200 whenever the Next process can run a handler, even when the API is
 * down: it is what the recovery page polls and what a container healthcheck should read.
 * API reachability is reported beside that fact, not folded into the status code, because
 * a 503 here would make Compose restart a console that is working exactly as intended.
 *
 * The probe is the BFF's PUBLIC status (`/health/status`): only `status`,
 * `version`, `commit` and `checkedAt` are read from it. Services, ingress,
 * engine and URLs from the authenticated roll-up are never forwarded here.
 */

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/** A probe must never make this endpoint slower than the page that polls it. */
const API_PROBE_TIMEOUT_MS = 2_000

type ApiState = 'up' | 'down' | 'unknown'
type PublicStatus = 'healthy' | 'degraded' | 'unreachable'

interface ProbeResult {
    api: ApiState
    status: PublicStatus | null
    version: string | null
    commit: string | null
    checkedAt: string
}

const PUBLIC_STATUSES: readonly PublicStatus[] = [
    'healthy',
    'degraded',
    'unreachable',
]

function isPublicStatus(value: unknown): value is PublicStatus {
    return (
        typeof value === 'string' &&
        (PUBLIC_STATUSES as readonly string[]).includes(value)
    )
}

/** Whitelisted fields only — a roll-up field on the wire is dropped, not passed through. */
function publicFields(body: unknown): Omit<ProbeResult, 'api'> {
    const fallback = {
        status: null,
        version: null,
        commit: null,
        checkedAt: new Date().toISOString(),
    } as const
    if (typeof body !== 'object' || body === null) return { ...fallback }
    const record = body as Record<string, unknown>
    return {
        status: isPublicStatus(record.status) ? record.status : null,
        version:
            typeof record.version === 'string' && record.version !== ''
                ? record.version
                : null,
        commit:
            typeof record.commit === 'string' && record.commit.trim() !== ''
                ? record.commit
                : null,
        checkedAt:
            typeof record.checkedAt === 'string' && record.checkedAt !== ''
                ? record.checkedAt
                : fallback.checkedAt,
    }
}

async function probeApi(): Promise<ProbeResult> {
    const now = () => new Date().toISOString()
    const apiUrl = process.env.API_URL?.trim()
    if (apiUrl === undefined || apiUrl === '') {
        return {
            api: 'unknown',
            status: null,
            version: null,
            commit: null,
            checkedAt: now(),
        }
    }

    try {
        const response = await fetch(
            `${apiUrl.replace(/\/+$/, '')}/health/status`,
            {
                cache: 'no-store',
                signal: AbortSignal.timeout(API_PROBE_TIMEOUT_MS),
            }
        )
        if (!response.ok) {
            if (response.body !== null) {
                await response.body.cancel().catch(() => undefined)
            }
            return {
                api: 'down',
                status: null,
                version: null,
                commit: null,
                checkedAt: now(),
            }
        }
        const body: unknown = await response.json().catch(() => null)
        return { api: 'up', ...publicFields(body) }
    } catch {
        return {
            api: 'down',
            status: null,
            version: null,
            commit: null,
            checkedAt: now(),
        }
    }
}

export async function GET(): Promise<Response> {
    // Wait one macrotask first: reaching here proves the Node listener accepted and ran
    // this request, which is the liveness fact. Only then is the API worth probing.
    await new Promise<void>((resolve) => setImmediate(resolve))
    const probed = await probeApi()

    return Response.json(
        {
            ok: true,
            api: probed.api,
            status: probed.status,
            version: probed.version,
            commit: probed.commit,
            checkedAt: probed.checkedAt,
        },
        { headers: { 'cache-control': 'no-store' } }
    )
}
