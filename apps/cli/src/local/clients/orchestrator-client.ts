import { createORPCClient } from '@orpc/client'
import { createEffectClient, type EffectClient } from '@orpc/effect'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { Context, Effect } from 'effect'

import {
    orchestratorContract,
    orchestratorServicesSchema,
    orchestratorStatusSchema,
    orchestratorUpgradeStatusSchema,
} from '@deployer/orchestrator-contracts'
import type {
    OrchestratorLifecycleResult,
    OrchestratorPlatformLogEvent,
} from '@deployer/orchestrator-contracts'

import { CliError, exitCodeFor } from '../../runtime/output-errors/errors'

import type { StreamSource } from '../../client/streams'
import type { ContractRouterClient } from '@orpc/contract'
import type { z } from 'zod/v4'

export type OrchestratorStatus = z.output<typeof orchestratorStatusSchema>
export type OrchestratorServices = z.output<typeof orchestratorServicesSchema>
export type { OrchestratorLifecycleResult }

export type OrchestratorUpgradeStatus = z.output<
    typeof orchestratorUpgradeStatusSchema
>

export type OrchestratorUpgradePlan = {
    readonly planId: string
    readonly currentVersion: string | null
    readonly targetVersion: string
    readonly imageSource: 'registry' | 'local-build'
    readonly images: readonly {
        key: string
        ref: string
        version?: string
    }[]
}

export type OrchestratorClientShape = {
    readonly status: () => Effect.Effect<OrchestratorStatus | null>
    readonly services: () => Effect.Effect<OrchestratorServices | null>
    readonly boot: () => Effect.Effect<OrchestratorStatus, CliError>
    readonly quiesce: (input: {
        readonly drain?: boolean
        readonly timeoutMs?: number
    }) => Effect.Effect<OrchestratorLifecycleResult, CliError>
    readonly resume: (input?: {
        readonly activateNode?: boolean
    }) => Effect.Effect<OrchestratorStatus, CliError>
    readonly upgradePlan: (input: {
        readonly targetVersion?: string
        readonly imageSource?: 'registry' | 'local-build'
        readonly images?: readonly {
            readonly key: string
            readonly ref: string
            readonly version?: string
        }[]
        readonly currentVersion?: string | null
    }) => Effect.Effect<OrchestratorUpgradePlan, CliError>
    readonly upgradeBegin: (input: {
        readonly planId: string
        readonly backupVerified?: boolean
    }) => Effect.Effect<OrchestratorUpgradeStatus, CliError>
    readonly upgradeApply: (input: {
        readonly operationId: string
    }) => Effect.Effect<OrchestratorUpgradeStatus, CliError>
    readonly upgradeStatus: () => Effect.Effect<
        OrchestratorUpgradeStatus,
        CliError
    >
    readonly upgradeRollback: (input: {
        readonly operationId: string
    }) => Effect.Effect<OrchestratorUpgradeStatus, CliError>
    readonly restartPlatformService: (input: {
        readonly service: string
    }) => Effect.Effect<OrchestratorLifecycleResult, CliError>
    readonly platformLogs: (input: {
        readonly service: string
        readonly follow?: boolean
        readonly tail?: number
        readonly since?: string
    }) => Effect.Effect<StreamSource<OrchestratorPlatformLogEvent>, CliError>
}

export type OrchestratorClientOptions = {
    readonly origin: string
    readonly controlToken?: string
    readonly timeoutMs?: number
}

type OrchestratorEffectClient = EffectClient<
    ContractRouterClient<typeof orchestratorContract>
>

const DEFAULT_TIMEOUT_MS = 15_000

class OrchestratorClientImpl implements OrchestratorClientShape {
    private readonly client: OrchestratorEffectClient
    private readonly controlClient: OrchestratorEffectClient
    private readonly controlToken: string | undefined
    private readonly timeoutMs: number

    constructor(options: string | OrchestratorClientOptions) {
        const resolved =
            typeof options === 'string' ? { origin: options } : options
        const origin = resolved.origin.replace(/\/+$/, '')
        this.controlToken = resolved.controlToken
        this.timeoutMs = resolved.timeoutMs ?? DEFAULT_TIMEOUT_MS

        this.client = createEffectClient(
            createORPCClient<ContractRouterClient<typeof orchestratorContract>>(
                new OpenAPILink(orchestratorContract, { origin })
            )
        )
        this.controlClient = createEffectClient(
            createORPCClient<ContractRouterClient<typeof orchestratorContract>>(
                new OpenAPILink(orchestratorContract, {
                    origin,
                    headers: () =>
                        this.controlToken === undefined
                            ? {}
                            : { 'x-deployer-control': this.controlToken },
                })
            )
        )
    }

    status(): ReturnType<OrchestratorClientShape['status']> {
        return this.client.status({}).pipe(
            Effect.timeout(this.timeoutMs),
            Effect.catchCause(() => Effect.succeed(null))
        )
    }

    services(): ReturnType<OrchestratorClientShape['services']> {
        return this.client.services({}).pipe(
            Effect.timeout(this.timeoutMs),
            Effect.catchCause(() => Effect.succeed(null))
        )
    }

    boot(): ReturnType<OrchestratorClientShape['boot']> {
        return this.client
            .boot({})
            .pipe(Effect.mapError((cause) => orchestratorError(cause)))
    }

    quiesce(input: {
        readonly drain?: boolean
        readonly timeoutMs?: number
    }): ReturnType<OrchestratorClientShape['quiesce']> {
        return this.control('quiesce', this.controlClient.quiesce({ ...input }))
    }

    resume(
        input: { readonly activateNode?: boolean } = {}
    ): ReturnType<OrchestratorClientShape['resume']> {
        return this.control('resume', this.controlClient.resume({ ...input }))
    }

    upgradePlan(input: {
        readonly targetVersion?: string
        readonly imageSource?: 'registry' | 'local-build'
        readonly images?: readonly {
            readonly key: string
            readonly ref: string
            readonly version?: string
        }[]
        readonly currentVersion?: string | null
    }): ReturnType<OrchestratorClientShape['upgradePlan']> {
        const { images, ...rest } = input
        return this.control(
            'upgrade.plan',
            this.controlClient.upgradePlan({
                ...rest,
                ...(images === undefined
                    ? {}
                    : {
                          images: images.map((image) => ({
                              key: image.key,
                              ref: image.ref,
                              ...(image.version === undefined
                                  ? {}
                                  : { version: image.version }),
                          })),
                      }),
            })
        )
    }

    upgradeBegin(input: {
        readonly planId: string
        readonly backupVerified?: boolean
    }): ReturnType<OrchestratorClientShape['upgradeBegin']> {
        return this.control(
            'upgrade.begin',
            this.controlClient.upgradeBegin(input)
        )
    }

    upgradeApply(input: {
        readonly operationId: string
    }): ReturnType<OrchestratorClientShape['upgradeApply']> {
        return this.control(
            'upgrade.apply',
            this.controlClient.upgradeApply(input)
        )
    }

    upgradeStatus(): ReturnType<OrchestratorClientShape['upgradeStatus']> {
        return this.control(
            'upgrade.status',
            this.controlClient.upgradeStatus({})
        )
    }

    upgradeRollback(input: {
        readonly operationId: string
    }): ReturnType<OrchestratorClientShape['upgradeRollback']> {
        return this.control(
            'upgrade.rollback',
            this.controlClient.upgradeRollback(input)
        )
    }

    restartPlatformService(input: {
        readonly service: string
    }): ReturnType<OrchestratorClientShape['restartPlatformService']> {
        return this.control(
            'services.restart',
            this.controlClient.restartPlatformService(input)
        )
    }

    platformLogs(input: {
        readonly service: string
        readonly follow?: boolean
        readonly tail?: number
        readonly since?: string
    }): ReturnType<OrchestratorClientShape['platformLogs']> {
        return this.client.platformLogs({ query: { ...input } }).pipe(
            Effect.timeout(this.timeoutMs * 60),
            Effect.mapError((cause) =>
                orchestratorError(cause, 'platform.logs')
            )
        ) as ReturnType<OrchestratorClientShape['platformLogs']>
    }

    private control<A>(
        procedure: string,
        effect: Effect.Effect<A, unknown>
    ): Effect.Effect<A, CliError> {
        const token = this.controlToken
        if (token === undefined) {
            return Effect.fail(controlTokenMissing(procedure))
        }
        return effect.pipe(
            Effect.timeout(this.timeoutMs * 20),
            Effect.mapError((cause) => orchestratorError(cause, procedure))
        )
    }
}

function controlTokenMissing(procedure: string): CliError {
    return new CliError({
        code: 'DEPLOYER_CONTROL_TOKEN_MISSING',
        exitCode: 5,
        reason: `The local control token is missing; '${procedure}' is refused.`,
        hint: 'Create the token at <DEPLOYER_CONTROL_TOKEN_FILE or state-dir>/control-token (0600) or set DEPLOYER_CONTROL_TOKEN. status/services remain available without it.',
    })
}

function orchestratorError(cause: unknown, procedure?: string): CliError {
    if (cause instanceof CliError) return cause
    if (isOrpcError(cause)) {
        return new CliError({
            code: cause.code,
            exitCode: exitCodeFor(cause) === 1 ? 4 : exitCodeFor(cause),
            reason: cause.message,
            ...(procedure === undefined ? {} : { details: { procedure } }),
            cause,
        })
    }
    return new CliError({
        code: 'ORCHESTRATOR_UNREACHABLE',
        exitCode: 5,
        reason:
            cause instanceof Error
                ? `The orchestrator did not answer: ${cause.message}`
                : 'The orchestrator did not answer.',
        ...(procedure === undefined ? {} : { details: { procedure } }),
        cause,
    })
}

function isOrpcError(value: unknown): value is {
    readonly code: string
    readonly message: string
    readonly status?: number
} {
    return (
        typeof value === 'object' &&
        value !== null &&
        'code' in value &&
        typeof (value as { code?: unknown }).code === 'string' &&
        'status' in value
    )
}

/** The local engine's contract client: typed oRPC over its OpenAPI surface. */
export class OrchestratorClient extends Context.Service<
    OrchestratorClient,
    OrchestratorClientShape
>()('cli/OrchestratorClient') {
    static readonly live = OrchestratorClientImpl
}
