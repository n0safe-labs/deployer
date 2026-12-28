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
} from '../../../shared/screen-read/services/screen-read.service'
import {
    toAccountExport,
    toOwnedResources,
    toProfile,
    toStepUp,
} from '../mappers'
import { SettingsClientsPort } from '../settings.clients.port'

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
            const user = clients.bindEffect('identity', userContract)
            const stepUp = clients.bindEffect('identity', stepUpContract)
            const sections: Section[] = []

            const [exported, status, owned] = yield* Effect.all(
                [
                    optional(sections, 'profile', user.exportSelf({})),
                    optional(sections, 'stepUp', stepUp.status({})),
                    optional(
                        sections,
                        'ownedResources',
                        user.ownedResources({})
                    ),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const account: SettingAccount = {
                profile: exported === null ? null : toProfile(exported.user),
                stepUp: status === null ? null : toStepUp(status),
                ownedResources: owned === null ? null : toOwnedResources(owned),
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
                .bindEffect('identity', stepUpContract)
                .status({})
            const result: SettingStepUp = toStepUp(status)
            return result
        })
    }

    exportSelf() {
        return Effect.gen(function* () {
            const clients = yield* SettingsClientsPort
            const exported = yield* clients
                .bindEffect('identity', userContract)
                .exportSelf({})
            const document: SettingAccountExport = toAccountExport(exported)
            return document
        })
    }

    /**
     * Identity enforces the passkey proof, refuses the last super admin and refuses an
     * unacknowledged owned-resource cascade; its refusal, including the counts, is the answer.
     */
    deleteSelf(input: { acknowledgeOwnedResources?: boolean } = {}) {
        return Effect.gen(function* () {
            const clients = yield* SettingsClientsPort
            yield* clients.bindEffect('identity', userContract).deleteSelf(input)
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
