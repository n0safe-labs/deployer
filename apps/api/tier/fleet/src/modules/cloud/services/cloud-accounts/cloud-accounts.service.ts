import { Context, Effect, Option } from 'effect'

import { CurrentActor, type RequirementsOf } from '@n0safe-labs/effect-core'

import type {
    CloudAccountValidation,
    CloudAccountValidationRecord,
    CloudAccountView,
    CloudProvider,
    CreateCloudAccountInput,
    UpdateCloudAccountInput,
} from '@deployer/fleet-contracts'
import type {
    CloudAccountRow,
    CloudAccountValidationRow,
} from '@deployer/schema/global/fleet/cloud'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { attempt, describeFailure } from '@deployer/shared/core/utils/effects'

import { FleetDb } from '@/core/database/fleet-db'
import { FleetConflict, FleetNotFound } from '@/core/fleet.errors'

import { CloudProviderApis } from '../../providers/cloud-provider-apis.service'
import {
    cloudProviderFailure,
    redactSecret,
} from '../../providers/cloud-provider.failure'
import {
    CloudAccountsStore,
    type CloudAccountsStoreShape,
} from '../../repositories/cloud-accounts.repository'
import { CloudServersStore } from '../../repositories/cloud-servers.repository'

/**
 * The account's credential-bearing fields. `toView` is the ONLY way a row leaves this service,
 * so the decrypted `apiToken` cannot reach a response.
 */
function toView(row: CloudAccountRow): CloudAccountView {
    return {
        id: row.id,
        provider: row.provider as CloudProvider,
        label: row.label,
        isActive: row.isActive,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

function toValidationRecord(
    row: CloudAccountValidationRow
): CloudAccountValidationRecord {
    return {
        id: row.id,
        accountId: row.accountId,
        valid: row.valid,
        detail: row.detail,
        checkedAt: row.checkedAt.toISOString(),
        actorId: row.actorId,
        createdAt: row.createdAt.toISOString(),
    }
}

type CloudAccountRequirements =
    | CloudAccountsStore
    | RequirementsOf<CloudAccountsStoreShape>
    | CloudServersStore
    | CloudProviderApis

export type CloudAccountsServiceShape = {
    readonly list: () => Effect.Effect<
        CloudAccountView[],
        unknown,
        CloudAccountRequirements
    >
    readonly create: (
        input: CreateCloudAccountInput
    ) => Effect.Effect<CloudAccountView, unknown, CloudAccountRequirements>
    readonly update: (
        id: string,
        input: UpdateCloudAccountInput
    ) => Effect.Effect<CloudAccountView, unknown, CloudAccountRequirements>
    readonly remove: (
        id: string
    ) => Effect.Effect<{ success: boolean }, unknown, CloudAccountRequirements>
    /** Live probe with the stored token; reports an invalid credential instead of raising it. */
    readonly validate: (
        id: string
    ) => Effect.Effect<
        CloudAccountValidation,
        unknown,
        CloudAccountRequirements
    >
    readonly listValidations: (
        id: string,
        limit?: number
    ) => Effect.Effect<
        CloudAccountValidationRecord[],
        unknown,
        CloudAccountRequirements
    >
}

/**
 * Cloud accounts: CRUD over an encrypted provider token.
 *
 * A token is validated against the provider BEFORE it is persisted, so a mistyped credential
 * never becomes a stored account. A probe afterwards reports the provider's answer; only a
 * stored row that does not exist is a failure.
 */
export class CloudAccountsService extends Context.Service<
    CloudAccountsService,
    CloudAccountsServiceShape
>()('fleet/CloudAccountsService') {
    static readonly live = class CloudAccountsServiceImpl implements CloudAccountsServiceShape {
        private actorId(): Effect.Effect<string | null> {
            return Effect.serviceOption(CurrentActor).pipe(
                Effect.map((actor) =>
                    Option.isSome(actor) ? actor.value.id : null
                )
            )
        }

        private recordValidation(
            store: CloudAccountsStoreShape,
            input: {
                readonly accountId: string
                readonly valid: boolean
                readonly detail: string | null
                readonly checkedAt: Date
                readonly actorId: string | null
            }
        ): Effect.Effect<
            CloudAccountValidationRow,
            unknown,
            FleetDb | DatabasePort
        > {
            return store.recordValidation({
                accountId: input.accountId,
                valid: input.valid,
                detail: input.detail,
                checkedAt: input.checkedAt,
                actorId: input.actorId,
            })
        }

        list(): ReturnType<CloudAccountsServiceShape['list']> {
            return Effect.gen(function* () {
                const store = yield* CloudAccountsStore
                const rows = yield* store.list()
                return rows.map(toView)
            })
        }

        create(
            input: CreateCloudAccountInput
        ): ReturnType<CloudAccountsServiceShape['create']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* CloudAccountsStore
                const apis = yield* CloudProviderApis

                const existing = yield* store.findByProviderLabel(
                    input.provider,
                    input.label
                )
                if (existing !== null) {
                    return yield* Effect.fail(
                        new FleetConflict({
                            reason: `A ${input.provider} account labelled '${input.label}' already exists`,
                        })
                    )
                }

                // The token is proven against the provider before a row is written.
                yield* attempt(() =>
                    apis
                        .forToken(input.provider, input.apiToken)
                        .validateToken()
                ).pipe(
                    Effect.mapError((cause) =>
                        cloudProviderFailure(
                            cause,
                            `Could not validate the ${input.provider} API token`,
                            input.apiToken
                        )
                    )
                )

                const row = yield* store
                    .create({
                        provider: input.provider,
                        label: input.label,
                        apiToken: input.apiToken,
                        isActive: input.isActive ?? true,
                    })
                    .pipe(
                        Effect.catchIf(
                            (error) =>
                                describeFailure(error).includes(
                                    'cloud_accounts_provider_label_unique'
                                ),
                            () =>
                                Effect.fail(
                                    new FleetConflict({
                                        reason: `A ${input.provider} account labelled '${input.label}' already exists`,
                                    })
                                )
                        )
                    )
                const actorId = yield* this.actorId()
                yield* this.recordValidation(store, {
                    accountId: row.id,
                    valid: true,
                    detail: null,
                    checkedAt: new Date(),
                    actorId,
                })
                return toView(row)
            })
        }

        update(
            id: string,
            input: UpdateCloudAccountInput
        ): ReturnType<CloudAccountsServiceShape['update']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* CloudAccountsStore
                const apis = yield* CloudProviderApis
                const current = yield* store.findById(id)
                if (current === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No cloud account ${id}` })
                    )
                }

                if (input.label !== undefined) {
                    const clash = yield* store.findByProviderLabel(
                        current.provider,
                        input.label
                    )
                    if (clash !== null && clash.id !== id) {
                        return yield* Effect.fail(
                            new FleetConflict({
                                reason: `A ${current.provider} account labelled '${input.label}' already exists`,
                            })
                        )
                    }
                }

                const token = input.apiToken
                const actorId = yield* this.actorId()
                if (token !== undefined) {
                    const checkedAt = new Date()
                    yield* attempt(() =>
                        apis
                            .forToken(current.provider as CloudProvider, token)
                            .validateToken()
                    ).pipe(
                        Effect.matchEffect({
                            onFailure: (cause) =>
                                Effect.gen({ self: this }, function* () {
                                    const detail = redactSecret(
                                        describeFailure(cause),
                                        token
                                    )
                                    yield* this.recordValidation(store, {
                                        accountId: id,
                                        valid: false,
                                        detail,
                                        checkedAt,
                                        actorId,
                                    })
                                    return yield* Effect.fail(
                                        cloudProviderFailure(
                                            cause,
                                            `Could not validate the ${current.provider} API token`,
                                            token
                                        )
                                    )
                                }),
                            onSuccess: () =>
                                this.recordValidation(store, {
                                    accountId: id,
                                    valid: true,
                                    detail: null,
                                    checkedAt,
                                    actorId,
                                }).pipe(Effect.asVoid),
                        })
                    )
                }

                const row = yield* store.updateById(id, {
                    label: input.label,
                    apiToken: input.apiToken,
                    isActive: input.isActive,
                })
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No cloud account ${id}` })
                    )
                }
                return toView(row)
            })
        }

        remove(id: string): ReturnType<CloudAccountsServiceShape['remove']> {
            return Effect.gen(function* () {
                const store = yield* CloudAccountsStore
                const servers = yield* CloudServersStore
                const current = yield* store.findById(id)
                if (current === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No cloud account ${id}` })
                    )
                }
                // The server rows are the only record of what the platform owns. An account
                // with history is refused rather than silently orphaning it.
                const owned = yield* servers.listByAccount(id)
                if (owned.length > 0) {
                    return yield* Effect.fail(
                        new FleetConflict({
                            reason: `Cloud account '${current.label}' still has ${String(owned.length)} server ${owned.length === 1 ? 'record' : 'records'}; the account cannot be deleted`,
                        })
                    )
                }
                const deleted = yield* store.deleteById(id)
                if (deleted === 0) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No cloud account ${id}` })
                    )
                }
                return { success: true }
            })
        }

        validate(
            id: string
        ): ReturnType<CloudAccountsServiceShape['validate']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* CloudAccountsStore
                const apis = yield* CloudProviderApis
                const row = yield* store.findById(id)
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No cloud account ${id}` })
                    )
                }
                const actorId = yield* this.actorId()
                const checkedAt = new Date()
                if (row.apiToken.length === 0) {
                    const detail =
                        'The account has no API token. Set a new credential.'
                    yield* this.recordValidation(store, {
                        accountId: row.id,
                        valid: false,
                        detail,
                        checkedAt,
                        actorId,
                    })
                    return {
                        valid: false,
                        detail,
                        checkedAt: checkedAt.toISOString(),
                    } satisfies CloudAccountValidation
                }
                const result = yield* attempt(() =>
                    apis
                        .forToken(row.provider as CloudProvider, row.apiToken)
                        .validateToken()
                ).pipe(
                    Effect.match({
                        onFailure: (cause) => ({
                            valid: false,
                            detail: redactSecret(
                                describeFailure(cause),
                                row.apiToken
                            ),
                        }),
                        onSuccess: () => ({ valid: true, detail: null }),
                    })
                )
                yield* this.recordValidation(store, {
                    accountId: row.id,
                    valid: result.valid,
                    detail: result.detail,
                    checkedAt,
                    actorId,
                })
                return {
                    ...result,
                    checkedAt: checkedAt.toISOString(),
                } satisfies CloudAccountValidation
            })
        }

        listValidations(
            id: string,
            limit?: number
        ): ReturnType<CloudAccountsServiceShape['listValidations']> {
            return Effect.gen(function* () {
                const store = yield* CloudAccountsStore
                const row = yield* store.findById(id)
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No cloud account ${id}` })
                    )
                }
                const rows = yield* store.listValidations(id, limit ?? 50)
                return rows.map(toValidationRecord)
            })
        }
    }
}
