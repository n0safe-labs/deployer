import { Context, Effect } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import type {
    CloudAccountValidation,
    CloudAccountView,
    CloudProvider,
    CreateCloudAccountInput,
    UpdateCloudAccountInput,
} from '@deployer/fleet-contracts'
import type { CloudAccountRow } from '@deployer/schema/global/fleet/cloud'
import { attempt, describeFailure } from '@deployer/shared/core/utils/effects'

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
            return Effect.gen(function* () {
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
                return toView(row)
            })
        }

        update(
            id: string,
            input: UpdateCloudAccountInput
        ): ReturnType<CloudAccountsServiceShape['update']> {
            return Effect.gen(function* () {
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
                if (token !== undefined) {
                    yield* attempt(() =>
                        apis
                            .forToken(current.provider as CloudProvider, token)
                            .validateToken()
                    ).pipe(
                        Effect.mapError((cause) =>
                            cloudProviderFailure(
                                cause,
                                `Could not validate the ${current.provider} API token`,
                                token
                            )
                        )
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
            return Effect.gen(function* () {
                const store = yield* CloudAccountsStore
                const apis = yield* CloudProviderApis
                const row = yield* store.findById(id)
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({ reason: `No cloud account ${id}` })
                    )
                }
                if (row.apiToken.length === 0) {
                    return {
                        valid: false,
                        detail: 'The account has no API token. Set a new credential.',
                        checkedAt: new Date().toISOString(),
                    }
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
                return {
                    ...result,
                    checkedAt: new Date().toISOString(),
                } satisfies CloudAccountValidation
            })
        }
    }
}
