import { ORPCError } from '@orpc/client'

import { standardDomainErrorPayloadSchema } from '@deployer/orpc-utils'

import type {
    ConfigDrift,
    ConfigPlan,
    ConfigRepoProjectPlan,
} from '@deployer/project-contracts'

/** Deterministic on the server and in the browser (no locale, no time zone). */
export function formatCommitTime(iso: string | null | undefined): string {
    if (!iso) return 'never'
    const parsed = new Date(iso)
    if (Number.isNaN(parsed.getTime())) return iso
    return `${parsed.toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

/**
 * True when the failure says the API does not SERVE `configRepo.*` — as opposed
 * to a served procedure answering with a domain error. The first case is a
 * backend gap the page must name; the second is a real state it must render.
 */
export function isConfigRepoProcedureMissing(error: unknown): boolean {
    if (error instanceof ORPCError) {
        // A SERVED procedure reports a domain failure with the standard payload.
        if (standardDomainErrorPayloadSchema.safeParse(error.data).success) {
            return false
        }
        if (error.code === 'NOT_IMPLEMENTED' || error.code === 'NOT_FOUND') {
            return true
        }
    }

    const message = error instanceof Error ? error.message.toLowerCase() : ''
    return message.includes('not found') || message.includes('not implemented')
}

/** This project's slice of a repo-wide plan. Null when the file omits it. */
export function planForProject(
    plan: ConfigPlan | undefined,
    projectId: string
): ConfigRepoProjectPlan | null {
    return plan?.projects.find((entry) => entry.projectId === projectId) ?? null
}

/** This project's slice of a repo-wide drift report. */
export function driftForProject(
    drift: ConfigDrift | undefined,
    projectId: string
) {
    return (
        drift?.projects.find((entry) => entry.projectId === projectId) ?? null
    )
}

/** One-line summary; zero counts stay visible so "nothing changed" reads as such. */
export function summarizePlan(
    plan: ConfigRepoProjectPlan | null | undefined
): string {
    if (!plan) return 'No plan for this project'
    const { create, update, remove, unchanged } = plan.summary
    return [
        `${String(create)} create`,
        `${String(update)} update`,
        `${String(remove)} remove`,
        `${String(unchanged)} no change`,
    ].join(' · ')
}
