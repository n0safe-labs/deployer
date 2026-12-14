import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import type {
    CloudImage,
    CloudJoinGap,
    CloudJoinReadiness,
    CloudReconcileResult,
    CloudRegion,
    CloudServerStatus,
    CloudServerView,
    CloudSize,
    CreateCloudServerInput,
} from '@deployer/fleet-contracts'
import type {
    CloudAccountRow,
    CloudServerRow,
} from '@deployer/schema/global/fleet/cloud'

import { attempt, describeFailure } from '@deployer/shared/core/utils/effects'
import { FleetConflict, FleetInvalid, FleetNotFound } from '@/core/fleet.errors'
import {
    RegionLabelService,
    type RegionLabelServiceShape,
} from '@/modules/cluster/services/region-label/region-label.service'

import {
    readCloudNodeConfig,
    type CloudNodeConfig,
} from '../../cloud-node.config'
import { CloudJoinPort } from '../../cloud.ports'
import {
    CLOUD_MANAGED_LABEL,
    isOwnedByPlatform,
    platformLabels,
} from '../../providers/cloud-ownership'
import { CloudProviderApis } from '../../providers/cloud-provider-apis.service'
import { CloudProviderError } from '../../providers/cloud-provider.error'
import {
    cloudProviderFailure,
    redactSecret,
} from '../../providers/cloud-provider.failure'
import {
    CloudAccountsStore,
    type CloudAccountsStoreShape,
} from '../../repositories/cloud-accounts.repository'
import {
    CloudServersStore,
    type CloudServersStoreShape,
} from '../../repositories/cloud-servers.repository'

import { buildCloudInit } from '../cloud-init/cloud-init'

import type {
    CloudProviderApi,
    CloudProviderKind,
} from '../../providers/cloud-provider.types'

/** The account service's fact, mapped to the response shape. Kept out of the service body. */
function toServerView(
    row: CloudServerRow,
    accountLabel: string
): CloudServerView {
    return {
        id: row.id,
        accountId: row.accountId,
        accountLabel,
        provider: row.provider as CloudProviderKind,
        providerServerId: row.providerServerId,
        name: row.name,
        region: row.region,
        size: row.size,
        image: row.image,
        sshKeyIds: row.sshKeyIds,
        labels: row.labels,
        status: row.status as CloudServerStatus,
        lastError: row.lastError,
        ipv4: row.ipv4,
        ipv6: row.ipv6,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        destroyedAt: row.destroyedAt?.toISOString() ?? null,
    }
}

/** The provider's state flattened onto the platform's five provisioning states. */
function localStatusOf(providerStatus: string): CloudServerStatus {
    const status = providerStatus.toLowerCase()
    if (status === 'running' || status === 'active') return 'running'
    if (status === 'failed' || status === 'error' || status === 'off')
        return 'failed'
    return 'creating'
}

type CloudAccountRequirements =
    | CloudAccountsStore
    | RequirementsOf<CloudAccountsStoreShape>
    | CloudProviderApis

type CloudProvisioningRequirements =
    | CloudAccountRequirements
    | CloudServersStore
    | RequirementsOf<CloudServersStoreShape>
    | RegionLabelService
    | RequirementsOf<RegionLabelServiceShape>

export type CloudProvisioningServiceShape = {
    readonly listServers: () => Effect.Effect<
        CloudServerView[],
        unknown,
        CloudProvisioningRequirements
    >
    readonly listRegions: (
        accountId: string
    ) => Effect.Effect<CloudRegion[], unknown, CloudAccountRequirements>
    readonly listSizes: (
        accountId: string,
        region: string | undefined
    ) => Effect.Effect<CloudSize[], unknown, CloudAccountRequirements>
    readonly listImages: (
        accountId: string,
        region: string | undefined
    ) => Effect.Effect<CloudImage[], unknown, CloudAccountRequirements>
    readonly joinReadiness: () => Effect.Effect<
        CloudJoinReadiness,
        unknown,
        CloudJoinPort
    >
    readonly createServer: (
        input: CreateCloudServerInput
    ) => Effect.Effect<
        CloudServerView,
        unknown,
        CloudProvisioningRequirements | CloudJoinPort
    >
    readonly destroyServer: (
        serverId: string,
        confirm: boolean
    ) => Effect.Effect<
        { readonly serverId: string; readonly destroyed: boolean },
        unknown,
        CloudProvisioningRequirements
    >
    readonly reconcile: () => Effect.Effect<
        CloudReconcileResult,
        unknown,
        CloudProvisioningRequirements
    >
}

/**
 * Creates, reads, reconciles and destroys cloud machines.
 *
 * ── NO TOKEN IN A READ MODEL ───────────────────────────────────────────────
 * `toServerView` never includes the account's API token. The only place a token is used is
 * inside the provider adapter, and the only secret a create carries is a swarm worker token
 * inside the cloud-init `user_data`, which is not persisted.
 *
 * ── OWNERSHIP IS A LABEL, NOT A GUESS ─────────────────────────────────────
 * A destroy first reads the provider's machine and requires the exact platform ownership label
 * for this local row. A machine created by hand in the provider console is refused, never
 * assumed to be ours.
 */
export class CloudProvisioningService extends Context.Service<
    CloudProvisioningService,
    CloudProvisioningServiceShape
>()('fleet/CloudProvisioningService') {
    static readonly live = class CloudProvisioningServiceImpl implements CloudProvisioningServiceShape {
        /** Resolve an account and its adapter; refuse a disabled account before any provider call. */
        private accountAndApi(accountId: string): Effect.Effect<
            {
                readonly account: CloudAccountRow
                readonly api: CloudProviderApi
            },
            unknown,
            CloudAccountRequirements
        > {
            return Effect.gen(function* () {
                const accounts = yield* CloudAccountsStore
                const apis = yield* CloudProviderApis
                const account = yield* accounts.findById(accountId)
                if (account === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({
                            reason: `No cloud account ${accountId}`,
                        })
                    )
                }
                if (!account.isActive) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: `Cloud account '${account.label}' is disabled. Enable it before using it.`,
                        })
                    )
                }
                if (account.apiToken.length === 0) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: `Cloud account '${account.label}' has no API token. Set a new credential.`,
                        })
                    )
                }
                return {
                    account,
                    api: apis.forToken(
                        account.provider as CloudProviderKind,
                        account.apiToken
                    ),
                }
            })
        }

        /**
         * The manager facts plus the environment block, and every gap that stops a cloud-init.
         *
         * The token is returned for the create path only; `joinReadiness` discards it. A blank
         * token is a gap, so a document can never be emitted with `DEPLOYER_SWARM_WORKER_TOKEN=''`.
         */
        private joinInputs(): Effect.Effect<
            {
                readonly workerToken: string | null
                readonly config: CloudNodeConfig
                readonly gaps: readonly CloudJoinGap[]
            },
            unknown,
            CloudJoinPort
        > {
            return Effect.gen(function* () {
                const join = yield* CloudJoinPort
                const { config, gaps } = readCloudNodeConfig()
                const answer = yield* join.workerJoin().pipe(
                    Effect.match({
                        onFailure: (cause) => ({
                            token: '',
                            detail: describeFailure(cause),
                        }),
                        onSuccess: (found) => ({
                            token: found?.workerToken ?? '',
                            detail: null,
                        }),
                    })
                )
                const token = answer.token.trim()
                const gapsWithToken: CloudJoinGap[] = [...gaps]
                if (token.length === 0) {
                    gapsWithToken.push({
                        key: 'swarm-worker-token',
                        env: 'swarm manager',
                        message:
                            answer.detail === null
                                ? 'No swarm worker join token was reported. Run fleet on an active swarm manager, and make sure `docker swarm inspect` answers with JoinTokens.'
                                : `The manager did not report a worker join token: ${answer.detail}`,
                    })
                }
                return {
                    workerToken: token.length === 0 ? null : token,
                    config,
                    gaps: gapsWithToken,
                }
            })
        }

        joinReadiness(): ReturnType<
            CloudProvisioningServiceShape['joinReadiness']
        > {
            return Effect.gen({ self: this }, function* () {
                const inputs = yield* this.joinInputs()
                return {
                    ready: inputs.gaps.length === 0,
                    gaps: [...inputs.gaps],
                    workerTokenAvailable: inputs.workerToken !== null,
                    checkedAt: new Date().toISOString(),
                } satisfies CloudJoinReadiness
            })
        }

        listServers(): ReturnType<
            CloudProvisioningServiceShape['listServers']
        > {
            return Effect.gen(function* () {
                const servers = yield* CloudServersStore
                const accounts = yield* CloudAccountsStore
                const [rows, accountRows] = yield* Effect.all([
                    servers.list(),
                    accounts.list(),
                ])
                const labels = new Map(
                    accountRows.map((account) => [account.id, account.label])
                )
                return rows.map((row) =>
                    toServerView(row, labels.get(row.accountId) ?? 'unknown')
                )
            })
        }

        listRegions(
            accountId: string
        ): ReturnType<CloudProvisioningServiceShape['listRegions']> {
            return Effect.gen({ self: this }, function* () {
                const { account, api } = yield* this.accountAndApi(accountId)
                return yield* attempt(() => api.listRegions()).pipe(
                    Effect.mapError((cause) =>
                        cloudProviderFailure(
                            cause,
                            `Could not list ${account.provider} regions`,
                            account.apiToken
                        )
                    )
                )
            })
        }

        listSizes(
            accountId: string,
            region: string | undefined
        ): ReturnType<CloudProvisioningServiceShape['listSizes']> {
            return Effect.gen({ self: this }, function* () {
                const { account, api } = yield* this.accountAndApi(accountId)
                return yield* attempt(() => api.listSizes(region)).pipe(
                    Effect.mapError((cause) =>
                        cloudProviderFailure(
                            cause,
                            `Could not list ${account.provider} sizes`,
                            account.apiToken
                        )
                    )
                )
            })
        }

        listImages(
            accountId: string,
            region: string | undefined
        ): ReturnType<CloudProvisioningServiceShape['listImages']> {
            return Effect.gen({ self: this }, function* () {
                const { account, api } = yield* this.accountAndApi(accountId)
                return yield* attempt(() => api.listImages(region)).pipe(
                    Effect.mapError((cause) =>
                        cloudProviderFailure(
                            cause,
                            `Could not list ${account.provider} images`,
                            account.apiToken
                        )
                    )
                )
            })
        }

        createServer(
            input: CreateCloudServerInput
        ): ReturnType<CloudProvisioningServiceShape['createServer']> {
            return Effect.gen({ self: this }, function* () {
                const inputs = yield* this.joinInputs()
                if (
                    inputs.gaps.length > 0 ||
                    inputs.workerToken === null ||
                    inputs.config.agentImage === null
                ) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: `The cloud-init join path is incomplete: ${inputs.gaps
                                .map((gap) => `${gap.env} (${gap.message})`)
                                .join('; ')}`,
                        })
                    )
                }

                const { account, api } = yield* this.accountAndApi(
                    input.accountId
                )
                const servers = yield* CloudServersStore
                const serverId = randomUUID()
                const labels = platformLabels({
                    serverId,
                    accountId: account.id,
                    extra: input.labels,
                })
                const sshKeyIds = [...(input.sshKeys ?? [])]

                // The row exists before the provider call, so a crash still leaves a record.
                const requested = yield* servers.create({
                    id: serverId,
                    accountId: account.id,
                    provider: account.provider,
                    name: input.name,
                    region: input.region,
                    size: input.size,
                    image: input.image,
                    sshKeyIds,
                    labels,
                    status: 'requested',
                })
                yield* servers.updateById(serverId, { status: 'creating' })

                const userData = buildCloudInit({
                    provider: account.provider as CloudProviderKind,
                    workerToken: inputs.workerToken,
                    controlPlaneAddresses: inputs.config.controlPlaneAddresses,
                    agentImage: inputs.config.agentImage,
                    meshSeeds: inputs.config.meshSeeds,
                    agentPort: inputs.config.agentPort,
                    meshAdvertiseUrl: inputs.config.meshAdvertiseUrl,
                })

                const created = yield* Effect.matchEffect(
                    attempt(() =>
                        api.createServer({
                            name: input.name,
                            region: input.region,
                            size: input.size,
                            image: input.image,
                            sshKeyIds,
                            labels,
                            userData,
                        })
                    ),
                    {
                        onFailure: (cause) =>
                            Effect.gen(function* () {
                                const detail = redactSecret(
                                    describeFailure(cause),
                                    account.apiToken
                                )
                                yield* servers.updateById(serverId, {
                                    status: 'failed',
                                    lastError: detail,
                                })
                                return yield* Effect.fail(
                                    cloudProviderFailure(
                                        cause,
                                        `Could not create ${account.provider} server '${input.name}'`,
                                        account.apiToken
                                    )
                                )
                            }),
                        onSuccess: (server) => Effect.succeed(server),
                    }
                )

                const updated = yield* servers.updateById(serverId, {
                    providerServerId: created.providerId,
                    status: localStatusOf(created.status),
                    lastError: null,
                    ipv4: created.ipv4,
                    ipv6: created.ipv6,
                })
                return toServerView(updated ?? requested, account.label)
            })
        }

        destroyServer(
            serverId: string,
            confirm: boolean
        ): ReturnType<CloudProvisioningServiceShape['destroyServer']> {
            return Effect.gen({ self: this }, function* () {
                if (!confirm) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: 'Destroying a cloud server requires explicit confirmation (confirm: true).',
                        })
                    )
                }
                const servers = yield* CloudServersStore
                const row = yield* servers.findById(serverId)
                if (row === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({
                            reason: `No cloud server ${serverId}`,
                        })
                    )
                }
                if (row.status === 'destroyed') {
                    return { serverId, destroyed: true }
                }
                const { account, api } = yield* this.accountAndApi(
                    row.accountId
                )
                if (row.providerServerId === null) {
                    // The provider never acknowledged a create: there is no remote machine to
                    // remove, so the local record is the whole thing to settle.
                    yield* servers.updateById(serverId, {
                        status: 'destroyed',
                        destroyedAt: new Date(),
                        lastError: null,
                    })
                    return { serverId, destroyed: true }
                }
                const providerServerId = row.providerServerId

                const remote = yield* attempt(() =>
                    api.getServer(providerServerId)
                ).pipe(
                    Effect.catch((cause) =>
                        cause instanceof CloudProviderError &&
                        cause.kind === 'not_found'
                            ? Effect.succeed(null)
                            : Effect.fail(
                                  cloudProviderFailure(
                                      cause,
                                      `Could not inspect ${account.provider} server '${row.name}' before destroying it`,
                                      account.apiToken
                                  )
                              )
                    )
                )
                if (remote === null) {
                    yield* servers.updateById(serverId, {
                        status: 'destroyed',
                        destroyedAt: new Date(),
                        lastError: null,
                    })
                    return { serverId, destroyed: true }
                }

                // The ownership check is the safety gate: a machine this platform did not
                // create is never deleted, even when its name matches a local row.
                if (!isOwnedByPlatform(remote, row.id)) {
                    const reason = `Refusing to delete ${account.provider} server '${row.name}' (${remote.providerId}): it does not carry this platform's ownership label for server ${row.id}.`
                    yield* servers.updateById(serverId, { lastError: reason })
                    return yield* Effect.fail(new FleetConflict({ reason }))
                }

                yield* attempt(() => api.deleteServer(providerServerId)).pipe(
                    Effect.catch((cause) =>
                        cause instanceof CloudProviderError &&
                        cause.kind === 'not_found'
                            ? Effect.succeed(undefined)
                            : Effect.fail(
                                  cloudProviderFailure(
                                      cause,
                                      `Could not destroy ${account.provider} server '${row.name}'`,
                                      account.apiToken
                                  )
                              )
                    ),
                    Effect.tapError((failure) =>
                        servers.updateById(serverId, {
                            lastError: redactSecret(
                                failure instanceof Error
                                    ? failure.message
                                    : String(failure),
                                account.apiToken
                            ),
                        })
                    )
                )

                yield* servers.updateById(serverId, {
                    status: 'destroyed',
                    destroyedAt: new Date(),
                    lastError: null,
                })
                return { serverId, destroyed: true }
            })
        }

        reconcile(): ReturnType<CloudProvisioningServiceShape['reconcile']> {
            return Effect.gen(function* () {
                const accounts = yield* CloudAccountsStore
                const servers = yield* CloudServersStore
                const apis = yield* CloudProviderApis
                const accountRows = yield* accounts.list()
                const localRows = yield* servers.list()
                const accountById = new Map(
                    accountRows.map((account) => [account.id, account])
                )
                const localByRemote = new Map(
                    localRows.flatMap((row) =>
                        row.providerServerId === null
                            ? []
                            : [
                                  [
                                      `${row.provider}:${row.providerServerId}`,
                                      row,
                                  ] as const,
                              ]
                    )
                )

                let checked = 0
                let updated = 0
                let unowned = 0
                const failures: {
                    accountId: string
                    accountLabel: string
                    detail: string
                }[] = []

                for (const account of accountRows) {
                    if (!account.isActive) continue
                    const api = apis.forToken(
                        account.provider as CloudProviderKind,
                        account.apiToken
                    )
                    const remote = yield* attempt(() => api.listServers()).pipe(
                        Effect.match({
                            onFailure: (cause) => {
                                failures.push({
                                    accountId: account.id,
                                    accountLabel: account.label,
                                    detail: redactSecret(
                                        describeFailure(cause),
                                        account.apiToken
                                    ),
                                })
                                return null
                            },
                            onSuccess: (answer) => answer,
                        })
                    )
                    if (remote === null) continue
                    for (const machine of remote) {
                        if (machine.ownership[CLOUD_MANAGED_LABEL] !== 'true') {
                            continue
                        }
                        checked += 1
                        const local = localByRemote.get(
                            `${account.provider}:${machine.providerId}`
                        )
                        if (local === undefined) {
                            // A managed label with no row is not adoption evidence: count it
                            // and leave it alone.
                            unowned += 1
                            continue
                        }
                        if (!isOwnedByPlatform(machine, local.id)) {
                            unowned += 1
                            continue
                        }
                        // A destroyed row is historical. A provider that still lists the
                        // machine must not resurrect the row; destroying is the explicit path.
                        if (local.status === 'destroyed') continue
                        const status = localStatusOf(machine.status)
                        const changed =
                            local.status !== status ||
                            local.ipv4 !== machine.ipv4 ||
                            local.ipv6 !== machine.ipv6
                        if (!changed) continue
                        yield* servers.updateById(local.id, {
                            status,
                            ipv4: machine.ipv4,
                            ipv6: machine.ipv6,
                            lastError: null,
                        })
                        updated += 1
                    }
                }

                const labels = yield* RegionLabelService
                const labelResult = yield* labels.apply()
                const current = yield* servers.list()
                return {
                    checked,
                    updated,
                    unowned,
                    failures,
                    regionLabels: {
                        applied: labelResult.applied.length,
                        conflicts: labelResult.conflicts.length,
                        failed: labelResult.failed.length,
                    },
                    servers: current.map((row) =>
                        toServerView(
                            row,
                            accountById.get(row.accountId)?.label ?? 'unknown'
                        )
                    ),
                } satisfies CloudReconcileResult
            })
        }
    }
}
