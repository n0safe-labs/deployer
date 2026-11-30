import { Effect } from 'effect'

import type { AccessSource } from '@deployer/bff-contracts'

import { IdentityReadsPort } from '@/clients/service-clients.ports'

import type { Section } from '../shared/services/screen-read.service'

/**
 * The platform role catalogue, as every Access screen reads it.
 *
 * Platform scope only: invitations, API keys and people are all about platform roles. Needs the
 * caller to hold `role:read`; a caller without it gets a failure, which the screens fold under
 * `optional` into "roles not checked" and fall back to the slug.
 */
export function readRoleCatalogue() {
    return Effect.gen(function* () {
        const identity = yield* IdentityReadsPort
        const page = yield* identity.effect.role.list({
            query: { scope: 'platform' },
        })
        return page.data
    })
}

/** The distinct sources that failed, in the contract's vocabulary. */
export function unreadSources(sections: readonly Section[]): AccessSource[] {
    const names = new Set<AccessSource>()
    for (const section of sections) {
        if (!section.ok) names.add(section.name as AccessSource)
    }
    return [...names]
}
