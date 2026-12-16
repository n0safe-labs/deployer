import { Context, Effect } from 'effect'

import { CurrentActor, type Ambient } from '@n0safe-labs/effect-core'

import { roleHasPermission } from '@deployer/shared/core/authz/role-catalog/role-catalog'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { actorFromCurrent } from '@deployer/shared/core/utils/actor.utils'

import { AuditService } from '@identity/modules/audit/audit.service'

import {
    ScimTokenRepository,
    hashScimToken,
    mintScimToken,
    type ScimTokenRecord,
} from './scim-token.repository'
import {
    ScimForbidden,
    ScimInvalid,
    ScimNotFound,
    type ScimFailure,
} from './scim.errors'

export type IssuedScimToken = {
    readonly item: ScimTokenRecord
    readonly token: string
}

export type ScimTokenServiceShape = {
    readonly list: () => Effect.Effect<
        ScimTokenRecord[],
        ScimFailure,
        Ambient | DatabasePort | ScimTokenRepository
    >
    readonly create: (
        name: string,
        organizationId?: string | null
    ) => Effect.Effect<
        IssuedScimToken,
        ScimFailure,
        Ambient | DatabasePort | ScimTokenRepository | AuditService
    >
    readonly revoke: (
        id: string
    ) => Effect.Effect<
        void,
        ScimFailure,
        Ambient | DatabasePort | ScimTokenRepository | AuditService
    >
}

/**
 * SCIM bearer tokens (`SEC-081`).
 *
 * A token is a machine credential; minting one is a privilege escalation surface (the holder can provision accounts), so
 * it needs `settings:manage`. The raw value is returned exactly once, the row stores only its SHA-256, and revocation is a
 * timestamp so the audit trail keeps the row.
 */
export class ScimTokenService extends Context.Service<
    ScimTokenService,
    ScimTokenServiceShape
>()('identity/ScimTokenService') {
    static readonly live = class ScimTokenServiceImpl implements ScimTokenServiceShape {
        private readonly repository: ScimTokenRepository['Service']

        constructor(repository: ScimTokenRepository['Service']) {
            this.repository = repository
        }

        list(): ReturnType<ScimTokenServiceShape['list']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!roleHasPermission(actor.role, 'settings:manage')) {
                    return yield* new ScimForbidden({
                        reason: 'actor lacks settings:manage',
                    })
                }
                return yield* repository.list()
            })
        }

        create(
            name: string,
            organizationId?: string | null
        ): ReturnType<ScimTokenServiceShape['create']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!roleHasPermission(actor.role, 'settings:manage')) {
                    return yield* new ScimForbidden({
                        reason: 'actor lacks settings:manage',
                    })
                }
                const trimmed = name.trim()
                if (trimmed === '') {
                    return yield* new ScimInvalid({
                        reason: 'a SCIM token needs a name so it can be revoked later',
                    })
                }
                const token = mintScimToken()
                const item = yield* repository.create({
                    name: trimmed,
                    tokenHash: hashScimToken(token),
                    createdBy: actor.userId,
                    organizationId: organizationId ?? null,
                })
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'scim-token-created',
                    actorId: actor.userId,
                    targetId: item.id,
                    detail: {
                        name: trimmed,
                        organizationId: organizationId ?? null,
                    },
                })
                return { item, token }
            })
        }

        revoke(id: string): ReturnType<ScimTokenServiceShape['revoke']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!roleHasPermission(actor.role, 'settings:manage')) {
                    return yield* new ScimForbidden({
                        reason: 'actor lacks settings:manage',
                    })
                }
                const revoked = yield* repository.revoke(id)
                if (!revoked) return yield* new ScimNotFound({ id })
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'scim-token-revoked',
                    actorId: actor.userId,
                    targetId: id,
                })
            })
        }
    }
}
