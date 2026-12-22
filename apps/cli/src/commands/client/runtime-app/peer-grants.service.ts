import { Context, Effect } from 'effect'

import type {
    RuntimeAppPeerKey,
    RuntimeAppPeerKeyList,
    RuntimeAppPeerKeyListQuery,
    RuntimeAppPeerKeyRetireInput,
    RuntimeAppPeerKeyRevokeInput,
    RuntimeAppPeerKeyRotateInput,
} from '@deployer/bff-contracts/modules/runtime-app/peer'

import { BffClient } from '../../../client/bff-client'

import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

/**
 * The peer-key procedures exposed under `runtimeApp.peer.keys`. Kept structural until the generated
 * SDK client is refreshed from the contract; the BFF contract is the source of these shapes.
 */
export type RuntimeAppPeerKeysClientShape = {
    readonly list: (input: {
        readonly params: { readonly id: string }
        readonly query: RuntimeAppPeerKeyListQuery
    }) => Effect.Effect<RuntimeAppPeerKeyList, unknown>
    readonly rotate: (input: {
        readonly params: { readonly id: string }
        readonly body: RuntimeAppPeerKeyRotateInput
    }) => Effect.Effect<RuntimeAppPeerKey, unknown>
    readonly retire: (input: {
        readonly params: { readonly id: string; readonly keyId: string }
        readonly body: RuntimeAppPeerKeyRetireInput
    }) => Effect.Effect<RuntimeAppPeerKey, unknown>
    readonly revoke: (input: {
        readonly params: { readonly id: string; readonly keyId: string }
        readonly body: RuntimeAppPeerKeyRevokeInput
    }) => Effect.Effect<RuntimeAppPeerKey, unknown>
}

function peerKeysOf(client: unknown): RuntimeAppPeerKeysClientShape {
    return (
        client as {
            readonly runtimeApp: {
                readonly peer: {
                    readonly keys: RuntimeAppPeerKeysClientShape
                }
            }
        }
    ).runtimeApp.peer.keys
}

export type PeerGrantsKeysListOptions = {
    readonly grantId: string
    readonly status?: RuntimeAppPeerKeyListQuery['status']
}

export type PeerGrantsKeysRotateOptions = {
    readonly grantId: string
    readonly overlapSeconds?: number
    readonly revision?: number
    readonly reason?: string
}

export type PeerGrantsKeysRetireOptions = {
    readonly grantId: string
    readonly keyId: string
    readonly reason?: string
}

export type PeerGrantsKeysRevokeOptions = {
    readonly grantId: string
    readonly keyId: string
    readonly reason?: string
}

export type PeerGrantsCommandServiceShape = {
    readonly listKeys: (
        options: PeerGrantsKeysListOptions
    ) => Effect.Effect<
        CommandResult<RuntimeAppPeerKeyList>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly rotateKey: (
        options: PeerGrantsKeysRotateOptions
    ) => Effect.Effect<
        CommandResult<RuntimeAppPeerKey>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly retireKey: (
        options: PeerGrantsKeysRetireOptions
    ) => Effect.Effect<
        CommandResult<RuntimeAppPeerKey>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly revokeKey: (
        options: PeerGrantsKeysRevokeOptions
    ) => Effect.Effect<
        CommandResult<RuntimeAppPeerKey>,
        CommandError,
        BffClient | CredentialStore
    >
}

function renderKey(key: RuntimeAppPeerKey): string {
    const expires = key.expiresAt ?? 'never'
    return `${key.keyId}  ${key.status}  gen=${String(key.generation)}  ${key.algorithm}  notBefore=${key.notBefore}  expiresAt=${expires}`
}

function renderKeys(keys: readonly RuntimeAppPeerKey[]): string {
    if (keys.length === 0) return 'No peer keys for this grant.'
    return [
        `Peer keys (${String(keys.length)}):`,
        ...keys.map((key) => `  ${renderKey(key)}`),
    ].join('\n')
}

class PeerGrantsCommandServiceImpl implements PeerGrantsCommandServiceShape {
    listKeys(
        options: PeerGrantsKeysListOptions
    ): ReturnType<PeerGrantsCommandServiceShape['listKeys']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* peerKeysOf(client).list({
                params: { id: options.grantId },
                query:
                    options.status === undefined
                        ? {}
                        : { status: options.status },
            })
            return {
                data: result,
                human: renderKeys(result.keys),
            }
        }).pipe(Effect.withSpan('cli.peer-grants.keys.list'))
    }

    rotateKey(
        options: PeerGrantsKeysRotateOptions
    ): ReturnType<PeerGrantsCommandServiceShape['rotateKey']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const key = yield* peerKeysOf(client).rotate({
                params: { id: options.grantId },
                body: {
                    ...(options.overlapSeconds === undefined
                        ? {}
                        : { overlapSeconds: options.overlapSeconds }),
                    ...(options.revision === undefined
                        ? {}
                        : { revision: options.revision }),
                    ...(options.reason === undefined
                        ? {}
                        : { reason: options.reason }),
                },
            })
            return {
                data: key,
                human: `Rotated peer key.\n  ${renderKey(key)}`,
            }
        }).pipe(Effect.withSpan('cli.peer-grants.keys.rotate'))
    }

    retireKey(
        options: PeerGrantsKeysRetireOptions
    ): ReturnType<PeerGrantsCommandServiceShape['retireKey']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const key = yield* peerKeysOf(client).retire({
                params: {
                    id: options.grantId,
                    keyId: options.keyId,
                },
                body:
                    options.reason === undefined
                        ? {}
                        : { reason: options.reason },
            })
            return {
                data: key,
                human: `Retired peer key.\n  ${renderKey(key)}`,
            }
        }).pipe(Effect.withSpan('cli.peer-grants.keys.retire'))
    }

    revokeKey(
        options: PeerGrantsKeysRevokeOptions
    ): ReturnType<PeerGrantsCommandServiceShape['revokeKey']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const key = yield* peerKeysOf(client).revoke({
                params: {
                    id: options.grantId,
                    keyId: options.keyId,
                },
                body:
                    options.reason === undefined
                        ? {}
                        : { reason: options.reason },
            })
            return {
                data: key,
                human: `Revoked peer key.\n  ${renderKey(key)}`,
            }
        }).pipe(Effect.withSpan('cli.peer-grants.keys.revoke'))
    }
}

export class PeerGrantsCommandService extends Context.Service<
    PeerGrantsCommandService,
    PeerGrantsCommandServiceShape
>()('cli/commands/PeerGrantsCommandService') {
    static readonly live = PeerGrantsCommandServiceImpl
}
