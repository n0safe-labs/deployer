import type { InboxSource } from '@deployer/bff-contracts'

/**
 * Every read the inbox composes, including the store itself.
 *
 * ── WHY `services` AND `attention` ARE IN THE LIST ─────────────────────────
 * `services` is read only to name a deployment's service, so it can fail even
 * though it produces no row. `attention` is the persisted store: when a sync
 * cannot write or the table cannot be read, that is a source that did not answer,
 * and the payload must say so rather than render an empty queue as "nothing needs
 * you". The contract names both for the same reason.
 */
export const ATTENTION_SOURCES = [
    'approvals',
    'admissions',
    'services',
    'deployments',
    'nodes',
    'ingress',
    'incidents',
    'access_reviews',
    'deliveries',
    'attention',
] as const satisfies readonly InboxSource[]

const KNOWN_SOURCES: ReadonlySet<string> = new Set(ATTENTION_SOURCES)

/**
 * The failed sections the contract can name.
 *
 * Filtering by an allow-list (instead of casting) means a source the screen has no
 * word for can never leak a name into a typed enum.
 */
export function failedAttentionSources(
    sections: readonly {
        readonly name: string
        readonly ok: boolean
    }[]
): InboxSource[] {
    const failed = new Set<string>()
    for (const section of sections) {
        if (!section.ok && KNOWN_SOURCES.has(section.name)) {
            failed.add(section.name)
        }
    }
    return ATTENTION_SOURCES.filter((source) => failed.has(source))
}
