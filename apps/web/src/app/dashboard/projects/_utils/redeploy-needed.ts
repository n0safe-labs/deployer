/**
 * "Redeploy needed" — is the running deployment older than the service config?
 *
 * The API exposes no config revision or config hash on the service DTO (only
 * `updatedAt`), so this compares the service row's `updatedAt` with the newest
 * successful deployment. That is a proxy: a name/description edit bumps
 * `updatedAt` too, so the badge says so in its tooltip instead of claiming the
 * config changed.
 *
 * ponytail: once a config revision/hash lands on the service + its in-force
 * manifest, compare those here and delete the timestamp proxy.
 */
export interface RedeployServiceInput {
    updatedAt?: string | Date | null
}

export interface RedeployDeploymentInput {
    status?: string | null
    createdAt?: string | Date | null
    deployCompletedAt?: string | Date | null
}

export interface RedeployInput {
    service?: RedeployServiceInput | null
    /** Deployment rows for this service; undefined/null until the request settles. */
    deployments?: readonly RedeployDeploymentInput[] | null
    /** True once the deployment list request has settled. */
    deploymentsLoaded: boolean
}

export type RedeployReport =
    | { needed: false; reason: string }
    | {
          needed: true
          /** When the service row was last edited. */
          editedAt: string
          /** Newest successful deployment's timestamp. */
          lastDeployedAt: string
          reason: string
      }

const SUCCESS = new Set(['success', 'completed', 'deployed', 'active'])
const IN_PROGRESS = new Set([
    'pending',
    'queued',
    'building',
    'deploying',
    'running',
    'cancellation_requested',
    'resumable',
    'resuming',
])

function time(value: string | Date | null | undefined): number | null {
    if (value === null || value === undefined) return null
    const parsed = new Date(value).getTime()
    return Number.isNaN(parsed) ? null : parsed
}

/** Timestamp of a deployment row: when it finished deploying, else when it started. */
function deployedAt(row: RedeployDeploymentInput): number | null {
    return time(row.deployCompletedAt) ?? time(row.createdAt)
}

export const REDEPLOY_NO_REVISION_NOTE =
    'The API exposes no configuration revision, so this compares the service row’s last edit with the last successful deployment — any edit, even the name, counts.'

export function deriveRedeployNeed({
    service,
    deployments,
    deploymentsLoaded,
}: RedeployInput): RedeployReport {
    if (!deploymentsLoaded) {
        return {
            needed: false,
            reason: 'Deployment list has not loaded yet',
        }
    }

    const editedAt = time(service?.updatedAt)
    if (!service || editedAt === null) {
        return {
            needed: false,
            reason: 'Service edit time is not available',
        }
    }

    let lastSuccess: { at: number; raw: string } | null = null
    let inFlightAfterSuccess = false

    for (const row of deployments ?? []) {
        const status = (row.status ?? '').toLowerCase()
        const at = deployedAt(row)
        if (at === null) continue

        if (SUCCESS.has(status)) {
            if (!lastSuccess || at > lastSuccess.at) {
                const raw = row.deployCompletedAt ?? row.createdAt
                lastSuccess = { at, raw: String(raw) }
            }
            continue
        }
        if (IN_PROGRESS.has(status) && at > editedAt) {
            inFlightAfterSuccess = true
        }
    }

    if (!lastSuccess) {
        return {
            needed: false,
            reason: 'No successful deployment yet',
        }
    }
    if (inFlightAfterSuccess) {
        return {
            needed: false,
            reason: 'A deployment is already in progress',
        }
    }
    if (editedAt <= lastSuccess.at) {
        return {
            needed: false,
            reason: 'Configuration is not newer than the last successful deployment',
        }
    }

    return {
        needed: true,
        editedAt: new Date(editedAt).toISOString(),
        lastDeployedAt: new Date(lastSuccess.at).toISOString(),
        reason: `The service was edited after its last successful deployment. ${REDEPLOY_NO_REVISION_NOTE}`,
    }
}
