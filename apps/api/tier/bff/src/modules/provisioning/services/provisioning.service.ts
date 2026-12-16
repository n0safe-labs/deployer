import { Context, Effect } from 'effect'

import type {
    ProvisioningOptions,
    ProvisioningOverview,
} from '@deployer/bff-contracts'
import type {
    AdoptCloudServerInput,
    CloudAccountValidation,
    CloudAccountValidationRecord,
    CloudAccountView,
    CloudReconcileResult,
    CloudServerView,
    CreateCloudAccountInput,
    CreateCloudServerInput,
    DestroyCloudServerInput,
    UpdateCloudAccountInput,
} from '@deployer/fleet-contracts'
import { cloudContract } from '@deployer/fleet-contracts'

import {
    optional,
    type Section,
} from '../../../shared/screen-read/services/screen-read.service'
import { ProvisioningClientsPort } from '../provisioning.clients.port'

function now(): string {
    return new Date().toISOString()
}

function unread<T extends string>(sections: readonly Section[]): T[] {
    return [
        ...new Set(
            sections.filter((section) => !section.ok).map((s) => s.name)
        ),
    ] as T[]
}

export type ProvisioningServiceShape = {
    readonly overview: () => Effect.Effect<
        ProvisioningOverview,
        never,
        ProvisioningClientsPort
    >
    readonly options: (
        accountId: string,
        region: string | undefined
    ) => Effect.Effect<ProvisioningOptions, never, ProvisioningClientsPort>
    readonly createAccount: (
        input: CreateCloudAccountInput
    ) => Effect.Effect<CloudAccountView, unknown, ProvisioningClientsPort>
    readonly updateAccount: (
        input: UpdateCloudAccountInput & { readonly id: string }
    ) => Effect.Effect<CloudAccountView, unknown, ProvisioningClientsPort>
    readonly deleteAccount: (
        id: string
    ) => Effect.Effect<{ success: boolean }, unknown, ProvisioningClientsPort>
    readonly validateAccount: (
        id: string
    ) => Effect.Effect<CloudAccountValidation, unknown, ProvisioningClientsPort>
    readonly accountValidations: (
        accountId: string,
        limit?: number
    ) => Effect.Effect<
        CloudAccountValidationRecord[],
        unknown,
        ProvisioningClientsPort
    >
    readonly createServer: (
        input: CreateCloudServerInput
    ) => Effect.Effect<CloudServerView, unknown, ProvisioningClientsPort>
    readonly adoptServer: (
        input: AdoptCloudServerInput
    ) => Effect.Effect<CloudServerView, unknown, ProvisioningClientsPort>
    readonly destroyServer: (
        input: DestroyCloudServerInput
    ) => Effect.Effect<
        { readonly serverId: string; readonly destroyed: boolean },
        unknown,
        ProvisioningClientsPort
    >
    readonly reconcile: () => Effect.Effect<
        CloudReconcileResult,
        unknown,
        ProvisioningClientsPort
    >
}

/**
 * The Fleet → Provision screen's data.
 *
 * The fleet service owns every rule: provider validation, ownership labels, the swarm join
 * token and the destroy confirmation. This service only composes the reads the page renders
 * and forwards the writes; a refusal reaches the operator unchanged.
 */
export class ProvisioningService extends Context.Service<
    ProvisioningService,
    ProvisioningServiceShape
>()('bff/ProvisioningService') {
    static readonly live = class ProvisioningServiceImpl implements ProvisioningServiceShape {
        overview(): ReturnType<ProvisioningServiceShape['overview']> {
            return Effect.gen(function* () {
                const clients = yield* ProvisioningClientsPort
                const cloud = clients.effectFor('fleet', cloudContract)
                const sections: Section[] = []
                const [accounts, servers, joinReadiness] = yield* Effect.all(
                    [
                        optional(sections, 'accounts', cloud.accounts.list({})),
                        optional(sections, 'servers', cloud.servers.list({})),
                        optional(
                            sections,
                            'joinReadiness',
                            cloud.joinReadiness({})
                        ),
                    ] as const,
                    { concurrency: 'unbounded' }
                )
                return {
                    accounts: accounts?.accounts ?? [],
                    servers: servers?.servers ?? [],
                    joinReadiness,
                    notChecked:
                        unread<ProvisioningOverview['notChecked'][number]>(
                            sections
                        ),
                    generatedAt: now(),
                }
            })
        }

        options(
            accountId: string,
            region: string | undefined
        ): ReturnType<ProvisioningServiceShape['options']> {
            return Effect.gen(function* () {
                const clients = yield* ProvisioningClientsPort
                const cloud = clients.effectFor('fleet', cloudContract)
                const sections: Section[] = []
                const query = {
                    accountId,
                    ...(region === undefined ? {} : { region }),
                }
                const [regions, sizes, images] = yield* Effect.all(
                    [
                        optional(
                            sections,
                            'regions',
                            cloud.regions({ query: { accountId } })
                        ),
                        optional(sections, 'sizes', cloud.sizes({ query })),
                        optional(sections, 'images', cloud.images({ query })),
                    ] as const,
                    { concurrency: 'unbounded' }
                )
                return {
                    accountId,
                    regions: regions?.regions ?? [],
                    sizes: sizes?.sizes ?? [],
                    images: images?.images ?? [],
                    notChecked:
                        unread<ProvisioningOptions['notChecked'][number]>(
                            sections
                        ),
                    generatedAt: now(),
                }
            })
        }

        createAccount(
            input: CreateCloudAccountInput
        ): ReturnType<ProvisioningServiceShape['createAccount']> {
            return Effect.gen(function* () {
                const clients = yield* ProvisioningClientsPort
                return yield* clients
                    .effectFor('fleet', cloudContract)
                    .accounts.create(input)
            })
        }

        updateAccount(
            input: UpdateCloudAccountInput & { readonly id: string }
        ): ReturnType<ProvisioningServiceShape['updateAccount']> {
            return Effect.gen(function* () {
                const clients = yield* ProvisioningClientsPort
                const { id, ...body } = input
                return yield* clients
                    .effectFor('fleet', cloudContract)
                    .accounts.update({ params: { id }, body })
            })
        }

        deleteAccount(
            id: string
        ): ReturnType<ProvisioningServiceShape['deleteAccount']> {
            return Effect.gen(function* () {
                const clients = yield* ProvisioningClientsPort
                return yield* clients
                    .effectFor('fleet', cloudContract)
                    .accounts.delete({ params: { id } })
            })
        }

        validateAccount(
            id: string
        ): ReturnType<ProvisioningServiceShape['validateAccount']> {
            return Effect.gen(function* () {
                const clients = yield* ProvisioningClientsPort
                return yield* clients
                    .effectFor('fleet', cloudContract)
                    .accounts.validate({ params: { id } })
            })
        }

        accountValidations(
            accountId: string,
            limit?: number
        ): ReturnType<ProvisioningServiceShape['accountValidations']> {
            return Effect.gen(function* () {
                const clients = yield* ProvisioningClientsPort
                const answer = yield* clients
                    .effectFor('fleet', cloudContract)
                    .accounts.validations({
                        params: { id: accountId },
                        query: {
                            ...(limit === undefined ? {} : { limit }),
                        },
                    })
                return answer.validations
            })
        }

        adoptServer(
            input: AdoptCloudServerInput
        ): ReturnType<ProvisioningServiceShape['adoptServer']> {
            return Effect.gen(function* () {
                const clients = yield* ProvisioningClientsPort
                return yield* clients
                    .effectFor('fleet', cloudContract)
                    .servers.adopt(input)
            })
        }

        createServer(
            input: CreateCloudServerInput
        ): ReturnType<ProvisioningServiceShape['createServer']> {
            return Effect.gen(function* () {
                const clients = yield* ProvisioningClientsPort
                return yield* clients
                    .effectFor('fleet', cloudContract)
                    .servers.create(input)
            })
        }

        destroyServer(
            input: DestroyCloudServerInput
        ): ReturnType<ProvisioningServiceShape['destroyServer']> {
            return Effect.gen(function* () {
                const clients = yield* ProvisioningClientsPort
                return yield* clients
                    .effectFor('fleet', cloudContract)
                    .servers.destroy(input)
            })
        }

        reconcile(): ReturnType<ProvisioningServiceShape['reconcile']> {
            return Effect.gen(function* () {
                const clients = yield* ProvisioningClientsPort
                return yield* clients
                    .effectFor('fleet', cloudContract)
                    .servers.reconcile({})
            })
        }
    }
}
