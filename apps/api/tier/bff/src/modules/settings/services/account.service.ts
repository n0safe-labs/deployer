import { Context, Effect } from 'effect'

import type {
    SettingAccount,
    SettingAccountExport,
    SettingStepUp,
} from '@deployer/bff-contracts'
import { stepUpContract, userContract } from '@deployer/identity-contracts'

import {
    optional,
    type Section,
} from '../../shared/services/screen-read.service'
import { iso, isoOrNull, toProfile, toStepUp } from '../mappers'
import { SettingsClientsPort } from '../settings.ports'

/**
 * The caller's own account: profile, step-up state, export and deletion.
 *
 * ── WHY IDENTITY'S OWN-RECORD EXPORT IS THE PROFILE SOURCE ──────────────────
 * It is scoped to the session by the service, so there is no id to pass and none to get wrong.
 * The profile is read from it, and the full document is what the person downloads.
 *
 * ── WHY EACH LEG IS OPTIONAL ────────────────────────────────────────────────
 * A step-up read that fails must not blank the profile, and the other way round. A failed leg
 * is NAMED in `notChecked` and its block is null, never a default.
 */
class AccountServiceImpl {
    overview() {
        return Effect.gen(function* () {
            const clients = yield* SettingsClientsPort
            const user = clients.effectFor('identity', userContract)
            const stepUp = clients.effectFor('identity', stepUpContract)
            const sections: Section[] = []

            const [exported, status] = yield* Effect.all(
                [
                    optional(sections, 'profile', user.exportSelf({})),
                    optional(sections, 'stepUp', stepUp.status({})),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const account: SettingAccount = {
                profile: exported === null ? null : toProfile(exported.user),
                stepUp: status === null ? null : toStepUp(status),
                notChecked: sections.flatMap((section) =>
                    section.ok
                        ? []
                        : [section.name as SettingAccount['notChecked'][number]]
                ),
                generatedAt: new Date().toISOString(),
            }
            return account
        })
    }

    stepUp() {
        return Effect.gen(function* () {
            const clients = yield* SettingsClientsPort
            const status = yield* clients
                .effectFor('identity', stepUpContract)
                .status({})
            const result: SettingStepUp = toStepUp(status)
            return result
        })
    }

    exportSelf() {
        return Effect.gen(function* () {
            const clients = yield* SettingsClientsPort
            const exported = yield* clients
                .effectFor('identity', userContract)
                .exportSelf({})
            const document: SettingAccountExport = {
                exportedAt: iso(exported.exportedAt),
                profile: toProfile(exported.user),
                sessions: exported.sessions.map((session) => ({
                    id: session.id,
                    createdAt: iso(session.createdAt),
                    expiresAt: iso(session.expiresAt),
                    ipAddress: session.ipAddress,
                    userAgent: session.userAgent,
                    impersonatedBy: session.impersonatedBy,
                })),
                apiKeys: exported.apiKeys.map((key) => ({
                    id: key.id,
                    name: key.name,
                    createdAt: iso(key.createdAt),
                    expiresAt: isoOrNull(key.expiresAt),
                    lastUsedAt: isoOrNull(key.lastUsedAt),
                    enabled: key.enabled,
                })),
            }
            return document
        })
    }

    /** Identity enforces the passkey proof and refuses the last super admin; its refusal is the answer. */
    deleteSelf() {
        return Effect.gen(function* () {
            const clients = yield* SettingsClientsPort
            yield* clients.effectFor('identity', userContract).deleteSelf({})
            return { deleted: true as const }
        })
    }
}

export type AccountServiceShape = AccountServiceImpl

export class AccountService extends Context.Service<
    AccountService,
    AccountServiceShape
>()('bff/SettingsAccountService') {
    static readonly live = AccountServiceImpl
}
