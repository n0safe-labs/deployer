import { Context, Effect } from 'effect'

import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    ComplianceRepository,
    type DsarSubjectRead,
} from '../repositories/compliance.repository'

/**
 * Reads a data subject's rows for an export (`B07`).
 *
 * ── WHY AN INTERFACE, NOT A DIRECT QUERY IN THE SERVICE ─────────────────────
 * Some sources are readable by the BFF (memberships, authz grants, the audit
 * trails, access reviews). Others are identity-owned (`account`, sessions, API
 * keys, notifications) and must be read by the identity service so its rules
 * (sealing, redaction, pagination) are applied once. The port is the seam
 * between those two worlds; Phase B binds an identity-backed implementation.
 *
 * ── WHY THE DEFAULT IMPLEMENTATION ADMITS WHAT IT CANNOT READ ───────────────
 * The repository-backed default answers only the sources the BFF may read and
 * marks the identity-owned ones `unavailable` with a reason. Returning an empty
 * array for those sources would look like "the person has no sessions", which
 * is a materially different claim.
 */
export type DsarSubjectReadPortShape = {
    /**
     * The Phase A implementation needs the repository and its database
     * connection. The requirement is part of the port's TYPE so a Phase B
     * identity-backed implementation (requiring nothing) remains assignable:
     * an effect with fewer requirements fits where more are allowed.
     */
    readonly read: (subject: {
        readonly userId: string | null
        readonly email: string
    }) => Effect.Effect<
        DsarSubjectRead,
        unknown,
        ComplianceRepository | DatabasePort
    >
}

export class DsarSubjectReadPort extends Context.Service<
    DsarSubjectReadPort,
    DsarSubjectReadPortShape
>()('bff/DsarSubjectReadPort') {
    /**
     * The Phase A default: the repository's BFF-readable rows plus explicit
     * unavailability for everything identity owns. A failure is passed through
     * so the service records a `failed` DSAR row instead of a partial success.
     */
    static readonly live = class DsarSubjectReadPortImpl implements DsarSubjectReadPortShape {
        read(subject: {
            readonly userId: string | null
            readonly email: string
        }): ReturnType<DsarSubjectReadPortShape['read']> {
            return Effect.gen(function* () {
                const repository = yield* ComplianceRepository
                return yield* repository.readDsarSubject(subject)
            })
        }
    }
}
