import { Effect } from 'effect'

import type { AccessSource } from '@deployer/bff-contracts'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import type { Section } from '../../shared/screen-read/services/screen-read.service'

/**
 * The whole role catalogue, as every Access screen reads it.
 *
 * All scopes, because a custom project/environment role is also a label and a set of grants. The
 * platform-only screens filter it themselves (`platformRoles`). Needs the caller to hold
 * `role:read`; a caller without it gets a failure, which the screens fold under `optional` into
 * "roles not checked" and fall back to the slug.
 */
export function readRoleCatalogue() {
    return Effect.gen(function* () {
        const identity = yield* IdentityReadsPort
        const page = yield* identity.effect.role.list({ query: {} })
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
