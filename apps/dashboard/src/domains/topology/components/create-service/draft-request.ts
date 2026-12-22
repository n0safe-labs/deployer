import type { Intent } from '@/domains/tree/overview/readiness'

/** H07 pure helper for the create-service draft flow decisions. */
export function draftSetupFor(
    unmet: readonly string[],
    intent: Intent
): { unmet: string[]; intent: Intent } | undefined {
    return unmet.length === 0 ? undefined : { unmet: [...unmet], intent }
}

/** Project-backed groups persist drafts on the server; project-less groups stay browser-only. */
export function usesServerDrafts(projectId: string | null): boolean {
    return projectId !== null
}

/** Only a blocked create in a project-less group writes the legacy localStorage entry. */
export function shouldMarkLegacyLocalDraft(
    projectId: string | null,
    unmetCount: number
): boolean {
    return projectId === null && unmetCount > 0
}
