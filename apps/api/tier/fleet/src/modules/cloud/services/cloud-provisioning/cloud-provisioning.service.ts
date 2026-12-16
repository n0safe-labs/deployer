import { randomUUID } from 'node:crypto'

import { Context, Effect, Option } from 'effect'

import { CurrentActor, type RequirementsOf } from '@n0safe-labs/effect-core'

import type {
    AdoptCloudServerInput,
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
    CLOUD_ADOPT_PROOF_LABEL,
    CLOUD_MANAGED_LABEL,
    adoptionProofHash,
    hasAdoptionProof,
    hasStoredAdoptionProof,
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
        adoptedAt: row.adoptedAt?.toISOString() ?? null,
        adoptedBy: row.adoptedBy ?? null,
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
    readonly adoptServer: (
        input: AdoptCloudServerInput
    ) => Effect.Effect<CloudServerView, unknown, CloudProvisioningRequirements>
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
        private actorId(): Effect.Effect<string | null> {
            return Effect.serviceOption(CurrentActor).pipe(
                Effect.map((actor) =>
                    Option.isSome(actor) ? actor.value.id : null
                )
            )
        }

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

        /**
         * Adopt an unowned provider machine after verifying the operator's ownership proof.
         *
         * The provider is never mutated: the local row records the proof hash, and destroy/reconcile
         * re-verify the same provider label/tag before trusting the adoption. No matching proof is
         * a conflict that names the label to write and the manual path.
         */
        adoptServer(
            input: AdoptCloudServerInput
        ): ReturnType<CloudProvisioningServiceShape['adoptServer']> {
            return Effect.gen({ self: this }, function* () {
                const proof = input.proof.trim()
                if (proof.length < 8) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: `Adopting a cloud server requires an ownership proof of at least 8 characters.`,
                        })
                    )
                }
                const providerServerId = input.providerServerId.trim()
                if (providerServerId.length === 0) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: 'Adopting a cloud server requires a provider server id.',
                        })
                    )
                }
                const { account, api } = yield* this.accountAndApi(
                    input.accountId
                )
                const servers = yield* CloudServersStore
                const existing = yield* servers.findByProviderServerId(
                    account.provider,
                    providerServerId
                )
                if (existing !== null) {
                    return yield* Effect.fail(
                        new FleetConflict({
                            reason: `Provider server ${providerServerId} already belongs to cloud server ${existing.id} in account '${account.label}'.`,
                        })
                    )
                }

                const remote = yield* attempt(() =>
                    api.getServer(providerServerId)
                ).pipe(
                    Effect.catch((cause) =>
                        cause instanceof CloudProviderError &&
                        cause.kind === 'not_found'
                            ? Effect.fail(
                                  new FleetNotFound({
                                      reason: `No ${account.provider} server '${providerServerId}' exists in account '${account.label}'. Check the account and provider server id.`,
                                  })
                              )
                            : Effect.fail(
                                  cloudProviderFailure(
                                      cause,
                                      `Could not inspect ${account.provider} server '${providerServerId}' before adopting it`,
                                      account.apiToken
                                  )
                              )
                    )
                )

                if (!hasAdoptionProof(remote, proof)) {
                    const reason = `Refusing to adopt ${account.provider} server '${remote.name}' (${providerServerId}): the provider server is missing the ownership proof label '${CLOUD_ADOPT_PROOF_LABEL}' matching the supplied proof. Add label '${CLOUD_ADOPT_PROOF_LABEL}' = <proof> on Hetzner (or tag '${CLOUD_ADOPT_PROOF_LABEL}:<proof>' on DigitalOcean) in the provider console and retry, or manage this machine manually outside the platform.`
                    return yield* Effect.fail(new FleetConflict({ reason }))
                }

                const actorId = yield* this.actorId()
                const adoptedAt = new Date()
                const serverId = randomUUID()
                const row = yield* servers
                    .create({
                        id: serverId,
                        accountId: account.id,
                        provider: account.provider,
                        providerServerId,
                        name: remote.name.trim() || providerServerId,
                        region: remote.region ?? 'unknown',
                        size: remote.size ?? 'unknown',
                        image: remote.image ?? 'unknown',
                        sshKeyIds: [],
                        // Provider-reported labels only: the platform did not write labels
                        // during adoption; ownership rests on the stored proof hash.
                        labels: { ...remote.ownership },
                        status: localStatusOf(remote.status),
                        lastError: null,
                        ipv4: remote.ipv4,
                        ipv6: remote.ipv6,
                        adoptionProofHash: adoptionProofHash(proof),
                        adoptedAt,
                        adoptedBy: actorId,
                    })
                    .pipe(
                        Effect.catchIf(
                            (error) =>
                                describeFailure(error).includes(
                                    'cloud_servers_provider_server_unique'
                                ),
                            () =>
                                Effect.fail(
                                    new FleetConflict({
                                        reason: `Provider server ${providerServerId} already belongs to another cloud server.`,
                                    })
                                )
                        )
                    )
                return toServerView(row, account.label)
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

                // The ownership check is the safety gate: a machine this platform neither
                // created nor adopted with a still-matching proof is never deleted.
                const ownedByLabels = isOwnedByPlatform(remote, row.id)
                const ownedByAdoption = hasStoredAdoptionProof(
                    remote,
                    row.adoptionProofHash
                )
                if (!ownedByLabels && !ownedByAdoption) {
                    const reason = `Refusing to delete ${account.provider} server '${row.name}' (${remote.providerId}): it does not carry this platform's ownership label for server ${row.id} or a matching stored adoption proof.`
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
                        const local = localByRemote.get(
                            `${account.provider}:${machine.providerId}`
                        )
                        const storedProofHash = local?.adoptionProofHash
                        const proofHash =
                            storedProofHash === null ||
                            storedProofHash === undefined ||
                            storedProofHash === ''
                                ? null
                                : storedProofHash
                        if (proofHash === null) {
                            if (
                                machine.ownership[CLOUD_MANAGED_LABEL] !==
                                'true'
                            ) {
                                continue
                            }
                            checked += 1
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
                        } else {
                            checked += 1
                            if (!hasStoredAdoptionProof(machine, proofHash)) {
                                unowned += 1
                                continue
                            }
                        }
                        if (local === undefined) continue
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
