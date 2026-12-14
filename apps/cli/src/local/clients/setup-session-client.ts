import { createORPCClient } from '@orpc/client'
import { createEffectClient, type EffectClient } from '@orpc/effect'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { Context, Effect } from 'effect'

import type {
    SetupMeshJoinInput,
    SetupMeshJoinResult,
    SetupMeshStatus,
    SetupMeshTokenInput,
    SetupMeshTokenResult,
    SetupProbeDbResult,
} from '@deployer/contracts-entities'
import {
    setupSessionContract,
    setupSessionDraftSchema,
} from '@deployer/setup-contracts'
import type {
    SetupConfigurationUpdate,
    SetupEvent,
    SetupSnapshot,
    SetupValidationView,
} from '@deployer/setup-contracts'

import { CliError, exitCodeFor } from '../../runtime/output-errors/errors'

import type { StreamSource } from '../../client/streams'
import type { ContractRouterClient } from '@orpc/contract'
import type z from 'zod/v4'

export type { SetupEvent, SetupSnapshot, SetupValidationView }
export type SetupSessionDraft = z.output<typeof setupSessionDraftSchema>

export type SetupSessionClientShape = {
    readonly health: () => Effect.Effect<
        {
            readonly status: 'ok' | 'degraded'
            readonly protocolVersion: number
            readonly setupState: string
        },
        CliError
    >
    readonly snapshot: () => Effect.Effect<SetupSnapshot, CliError>
    readonly draft: () => Effect.Effect<SetupSessionDraft, CliError>
    readonly update: (
        input: SetupConfigurationUpdate
    ) => Effect.Effect<SetupSnapshot, CliError>
    readonly validate: (input: {
        readonly revision: number
    }) => Effect.Effect<SetupValidationView, CliError>
    readonly apply: (input: {
        readonly revision: number
        readonly operationId: string
        readonly retry?: boolean
    }) => Effect.Effect<SetupSnapshot, CliError>
    readonly retry: (input: {
        readonly operationId: string
    }) => Effect.Effect<SetupSnapshot, CliError>
    readonly cancel: (input?: {
        readonly operationId?: string
    }) => Effect.Effect<SetupSnapshot, CliError>
    readonly events: (input?: {
        readonly afterSequence?: number
    }) => Effect.Effect<StreamSource<SetupEvent>, CliError>
    readonly destination: () => Effect.Effect<
        SetupSnapshot['destination'],
        CliError
    >
    readonly probeDatabase: (input: {
        readonly url: string
    }) => Effect.Effect<SetupProbeDbResult, CliError>
    readonly mesh: {
        readonly status: () => Effect.Effect<SetupMeshStatus, CliError>
        readonly join: (
            input: SetupMeshJoinInput
        ) => Effect.Effect<SetupMeshJoinResult, CliError>
        readonly token: (
            input: SetupMeshTokenInput
        ) => Effect.Effect<SetupMeshTokenResult, CliError>
    }
    readonly preflight: () => Effect.Effect<
        {
            readonly ready: boolean
            readonly checks: readonly {
                readonly id: string
                readonly label: string
                readonly status: 'ok' | 'warn' | 'fail' | 'skipped'
                readonly detail?: string
            }[]
        },
        CliError
    >
}

export type SetupSessionClientOptions = {
    readonly origin: string
    readonly timeoutMs?: number
}

type SetupEffectClient = EffectClient<
    ContractRouterClient<typeof setupSessionContract>
>

const DEFAULT_TIMEOUT_MS = 30_000

class SetupSessionClientImpl implements SetupSessionClientShape {
    private readonly client: SetupEffectClient
    private readonly timeoutMs: number
    readonly mesh: SetupSessionClientShape['mesh']

    constructor(options: SetupSessionClientOptions) {
        const origin = options.origin.replace(/\/+$/, '')
        this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
        this.client = createEffectClient(
            createORPCClient<ContractRouterClient<typeof setupSessionContract>>(
                new OpenAPILink(setupSessionContract, { origin })
            )
        )
        this.mesh = {
            status: () =>
                this.call(
                    'setupSession.mesh.status',
                    this.client.session.mesh.status({})
                ),
            join: (input) =>
                this.call(
                    'setupSession.mesh.join',
                    this.client.session.mesh.join(input)
                ),
            token: (input) =>
                this.call(
                    'setupSession.mesh.token',
                    this.client.session.mesh.token(input)
                ),
        }
    }

    health(): ReturnType<SetupSessionClientShape['health']> {
        return this.call('setupSession.health', this.client.session.health({}))
    }

    snapshot(): ReturnType<SetupSessionClientShape['snapshot']> {
        return this.call(
            'setupSession.snapshot',
            this.client.session.snapshot({})
        )
    }

    draft(): ReturnType<SetupSessionClientShape['draft']> {
        return this.call('setupSession.draft', this.client.session.draft({}))
    }

    update(
        input: SetupConfigurationUpdate
    ): ReturnType<SetupSessionClientShape['update']> {
        return this.call(
            'setupSession.update',
            this.client.session.update(input)
        )
    }

    validate(input: {
        readonly revision: number
    }): ReturnType<SetupSessionClientShape['validate']> {
        return this.call(
            'setupSession.validate',
            this.client.session.validate(input)
        )
    }

    apply(input: {
        readonly revision: number
        readonly operationId: string
        readonly retry?: boolean
    }): ReturnType<SetupSessionClientShape['apply']> {
        return this.call('setupSession.apply', this.client.session.apply(input))
    }

    retry(input: {
        readonly operationId: string
    }): ReturnType<SetupSessionClientShape['retry']> {
        return this.call('setupSession.retry', this.client.session.retry(input))
    }

    cancel(
        input: { readonly operationId?: string } = {}
    ): ReturnType<SetupSessionClientShape['cancel']> {
        return this.call(
            'setupSession.cancel',
            this.client.session.cancel({ ...input })
        )
    }

    events(
        input: { readonly afterSequence?: number } = {}
    ): ReturnType<SetupSessionClientShape['events']> {
        return this.call(
            'setupSession.events',
            this.client.session.events({ ...input }),
            // The event iterator is long-lived; the unary timeout must not cut it.
            this.timeoutMs * 60
        )
    }

    destination(): ReturnType<SetupSessionClientShape['destination']> {
        return this.call(
            'setupSession.destination',
            this.client.session.destination({})
        )
    }

    probeDatabase(input: {
        readonly url: string
    }): ReturnType<SetupSessionClientShape['probeDatabase']> {
        return this.call(
            'setupSession.probeDatabase',
            this.client.session.probeDatabase(input)
        )
    }

    preflight(): ReturnType<SetupSessionClientShape['preflight']> {
        return this.call(
            'setupSession.preflight',
            this.client.session.preflight({})
        )
    }

    private call<A>(
        procedure: string,
        effect: Effect.Effect<A, unknown>,
        timeoutMs = this.timeoutMs
    ): Effect.Effect<A, CliError> {
        return effect.pipe(
            Effect.timeout(timeoutMs),
            Effect.mapError((cause) => setupError(procedure, cause))
        )
    }
}

function setupError(procedure: string, cause: unknown): CliError {
    if (cause instanceof CliError) return cause
    if (isOrpcError(cause)) {
        const mapped = exitCodeFor(cause)
        return new CliError({
            code: cause.code,
            exitCode: mapped === 1 ? 4 : mapped,
            reason: cause.message,
            details: { procedure },
            cause,
        })
    }
    return new CliError({
        code: 'SETUP_ENGINE_UNAVAILABLE',
        exitCode: 5,
        reason:
            cause instanceof Error
                ? `The orchestrator setup session did not answer: ${cause.message}`
                : 'The orchestrator setup session did not answer.',
        details: { procedure },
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

/** Typed client for the orchestrator's `setupSessionContract`. */
export class SetupSessionClient extends Context.Service<
    SetupSessionClient,
    SetupSessionClientShape
>()('cli/SetupSessionClient') {
    static readonly live = SetupSessionClientImpl
}
