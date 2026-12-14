import { Effect } from 'effect'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import type { WorkloadKeyMinter } from '../workload-identity.port'

/**
 * The real mint: delegate to the identity service's api-key creation — the
 * same path the BFF Access module's `mintKey` uses.
 *
 * ── WHY DELEGATE INSTEAD OF WRITING `apikey` ROWS HERE ───────────────────────
 * Scoped tokens reuse the live Better Auth `apikey` table and its service:
 * role ceiling (strictly below the caller's rank, enforced identity-side),
 * scope labelling, prefix, rotation lineage and revocation all already exist
 * there. A BFF-side insert would fork key handling into a second store to
 * revoke, rate-limit and audit. This adapter therefore forwards name, role
 * and scope unchanged and adds nothing identity did not already decide.
 *
 * The created-by caller here is the workload exchange itself, which has no
 * user session; identity mints as the platform's api-key authority. The TTL
 * floor (identity `expiresInDays ≥ 1`) is documented on `WorkloadMintPort`.
 */
class WorkloadMintServiceImpl implements WorkloadKeyMinter {
    mint(
        input: Parameters<WorkloadKeyMinter['mint']>[0]
    ): ReturnType<WorkloadKeyMinter['mint']> {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const minted = yield* identity.effect.apiKey.create({
                name: input.name.slice(0, 80),
                role: input.role,
                // Identity floors lifetimes at one day; see the port doc.
                expiresInDays: Math.max(
                    1,
                    Math.ceil(input.ttlSeconds / 86_400)
                ),
                scope: input.scope,
            })
            return {
                key: minted.key,
                apiKeyId: minted.apiKey.id,
                role: minted.apiKey.role,
            }
        })
    }
}

export class WorkloadMintService {
    static readonly live = WorkloadMintServiceImpl
}
