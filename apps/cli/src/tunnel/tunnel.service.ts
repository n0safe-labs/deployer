import { randomBytes, randomUUID } from 'node:crypto'

import { createORPCClient } from '@orpc/client'
import { createEffectClient, type EffectClient } from '@orpc/effect'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { Context, Effect, Option, Redacted } from 'effect'

import { configuratorControlContract } from '@deployer/setup-contracts'
import { sha256Hex } from '@deployer/setup-e2e'

import { CliOutput } from '../runtime/output-errors/cli-output'
import { DeploymentMode } from '../runtime/config/deployment-mode'
import { CliError } from '../runtime/output-errors/errors'
import { CLI_PROTOCOL_VERSION, CLI_VERSION } from '../runtime/version'

import {
    fingerprint,
    generateX25519KeyPair,
    hmacSha256Base64Url,
    keyMacInput,
} from './envelope-codec'
import { TunnelSessionState } from './tunnel-router'

import type { ContractRouterClient } from '@orpc/contract'

const DEFAULT_TTL_MS = 60 * 60 * 1_000
const MAX_TTL_MS = 2 * 60 * 60 * 1_000
const MIN_TTL_MS = 60 * 1_000

/** A release build may pin the UI artifact version; dev uses the first one. */
const DEFAULT_UI_VERSION = '1-0'

export type CreateTunnelSessionInput = {
    readonly relayUrl: string
    readonly mode?: 'first-run' | 'configure'
    readonly ttlMs?: number
    readonly uiVersion?: string
    readonly deploymentVersion?: string
    readonly protocolVersion?: number
    readonly sessionId?: string
    readonly claimToken?: string
    readonly pairingCode?: string
    readonly idempotencyKey?: string
    readonly nodeId?: string
}

export type OpenTunnelSessionInput = Omit<
    CreateTunnelSessionInput,
    'relayUrl'
> & {
    readonly relayUrl?: string
}

export type TunnelServiceShape = {
    /**
     * Create the relay session and every CLI-side secret it needs. The claim is
     * never sent to the relay: only its commitment and the key MAC travel.
     */
    readonly createSession: (
        input: CreateTunnelSessionInput
    ) => Effect.Effect<TunnelSessionState, CliError>

    /** Resolve the relay URL from the process mode, then create the session. */
    readonly openSession: (
        input?: OpenTunnelSessionInput
    ) => Effect.Effect<TunnelSessionState, CliError>

    /** Alias used by the command layer's `open` vocabulary. */
    readonly open: (
        input?: OpenTunnelSessionInput
    ) => Effect.Effect<TunnelSessionState, CliError>

    /** The terminal link, including its one-time fragment. */
    readonly renderBrowserUrl: (session: TunnelSessionState) => string

    /** Print the link on the human output path; never in `--json`. */
    readonly announce: (session: TunnelSessionState) => Effect.Effect<void>
}

type PreparedSession = {
    readonly sessionId: string
    readonly claimToken: string
    readonly pairingCode: string
    readonly cliPublicKey: string
    readonly cliPrivateKey: CryptoKey
    readonly cliNonce: string
    readonly keyMac: string
    readonly claimCommitment: string
    readonly fingerprint: string
    readonly uiVersion: string
    readonly protocolVersion: number
    readonly deploymentVersion: string
    readonly mode: 'first-run' | 'configure'
    readonly expiresAt: number
}

type ControlClient = EffectClient<
    ContractRouterClient<typeof configuratorControlContract>
>

class TunnelServiceImpl implements TunnelServiceShape {
    createSession(
        input: CreateTunnelSessionInput
    ): Effect.Effect<TunnelSessionState, CliError> {
        return Effect.gen({ self: this }, function* () {
            const origin = yield* Effect.try({
                try: () => relayControlOrigin(input.relayUrl),
                catch: (cause) =>
                    relayError('The relay URL is invalid.', cause),
            })

            const prepared = yield* Effect.tryPromise({
                try: () => prepareSession(input),
                catch: (cause) =>
                    relayError(
                        'The CLI could not generate the setup session keys.',
                        cause
                    ),
            })

            const client = createControlClient(origin)
            const created = yield* client.session
                .create({
                    sessionId: prepared.sessionId,
                    uiVersion: prepared.uiVersion,
                    protocolVersion: prepared.protocolVersion,
                    deploymentVersion: prepared.deploymentVersion,
                    mode: prepared.mode,
                    idempotencyKey: input.idempotencyKey ?? randomUUID(),
                    claimCommitment: prepared.claimCommitment,
                    cliPublicKey: prepared.cliPublicKey,
                    cliNonce: prepared.cliNonce,
                    keyMac: prepared.keyMac,
                    expiresAt: prepared.expiresAt,
                })
                .pipe(
                    Effect.mapError((cause) =>
                        relayError(
                            'The relay did not create the setup session.',
                            cause
                        )
                    )
                )

            if (created.sessionId !== prepared.sessionId) {
                return yield* Effect.fail(
                    new CliError({
                        code: 'SETUP_SESSION_MISMATCH',
                        exitCode: 5,
                        reason: 'The relay returned a different setup session id.',
                    })
                )
            }

            const browserUrl = yield* Effect.try({
                try: () =>
                    browserUrlWithFragment(
                        created.browserUrl,
                        prepared.sessionId,
                        prepared.claimToken,
                        prepared.fingerprint
                    ),
                catch: (cause) =>
                    untrustedUrl(
                        'The relay returned an invalid browser URL.',
                        cause
                    ),
            })
            const tunnelUrl = yield* Effect.try({
                try: () => assertTunnelUrl(created.tunnelUrl),
                catch: (cause) =>
                    untrustedUrl(
                        'The relay returned an invalid tunnel URL.',
                        cause
                    ),
            })

            return new TunnelSessionState({
                sessionId: prepared.sessionId,
                claimToken: Redacted.make(prepared.claimToken),
                pairingCode: prepared.pairingCode,
                cliPublicKey: prepared.cliPublicKey,
                cliPrivateKey: prepared.cliPrivateKey,
                cliNonce: prepared.cliNonce,
                keyMac: prepared.keyMac,
                claimCommitment: prepared.claimCommitment,
                fingerprint: prepared.fingerprint,
                uiVersion: prepared.uiVersion,
                protocolVersion: prepared.protocolVersion,
                deploymentVersion: prepared.deploymentVersion,
                mode: prepared.mode,
                expiresAt: created.expiresAt,
                browserUrl,
                relayBrowserUrl: created.browserUrl,
                tunnelUrl,
                tunnelCredential: Redacted.make(created.tunnelCredential),
            })
        })
    }

    openSession(
        input: OpenTunnelSessionInput = {}
    ): Effect.Effect<TunnelSessionState, CliError> {
        return Effect.gen({ self: this }, function* () {
            const mode = Option.getOrUndefined(
                yield* Effect.serviceOption(DeploymentMode)
            )
            const relayUrl = input.relayUrl ?? mode?.endpoints.relayUrl
            if (relayUrl === undefined || relayUrl.length === 0) {
                return yield* Effect.fail(
                    new CliError({
                        code: 'SETUP_RELAY_UNAVAILABLE',
                        exitCode: 5,
                        reason: 'The hosted setup relay is not configured.',
                        hint: 'Set DEPLOYER_RELAY_URL (or --relay) to the relay origin.',
                    })
                )
            }
            return yield* this.createSession({ ...input, relayUrl })
        })
    }

    open(
        input: OpenTunnelSessionInput = {}
    ): Effect.Effect<TunnelSessionState, CliError> {
        return this.openSession(input)
    }

    renderBrowserUrl(session: TunnelSessionState): string {
        return session.browserUrl
    }

    announce(session: TunnelSessionState): Effect.Effect<void> {
        const text = [
            'Open this link in a browser to continue setup:',
            `  ${session.browserUrl}`,
            '',
            `Pairing code: ${formatPairingCode(session.pairingCode)}`,
            `Fingerprint:  ${session.fingerprint}`,
        ].join('\n')
        return Effect.gen(function* () {
            const output = yield* Effect.serviceOption(CliOutput)
            if (Option.isSome(output)) {
                yield* output.value.text(text)
                return
            }
            // The service can be exercised outside a command (tests, scripts);
            // keep the one intended exposure available without inventing a
            // second output abstraction.
            process.stdout.write(`${text}\n`)
        })
    }
}

/** The HTTP origin the CLI calls `configuratorControlContract` on. */
export function relayControlOrigin(relayUrl: string): string {
    const url = new URL(relayUrl)
    if (url.protocol === 'ws:') url.protocol = 'http:'
    else if (url.protocol === 'wss:') url.protocol = 'https:'
    else if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new Error(
            `unsupported relay protocol: ${url.protocol.replace(':', '')}`
        )
    }
    url.hash = ''
    url.search = ''
    return url.toString().replace(/\/$/, '')
}

/**
 * Append the fragment the hosted artifact reads exactly once. The relay URL is
 * never printed with this fragment by the relay itself.
 */
export function browserUrlWithFragment(
    browserUrl: string,
    sessionId: string,
    claimToken: string,
    fingerprint: string
): string {
    const url = new URL(browserUrl)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new Error('the browser URL must be http(s)')
    }
    url.hash = `s=${sessionId}&pair=${claimToken}&fp=${fingerprint}`
    return url.toString()
}

/** The tunnel is a websocket; `http(s)` is never accepted here. */
export function assertTunnelUrl(tunnelUrl: string): string {
    const url = new URL(tunnelUrl)
    if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
        throw new Error('the tunnel URL must be ws(s)')
    }
    return url.toString()
}

/** 12-char Crockford base32, grouped for the terminal. */
export function mintPairingCode(): string {
    const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
    const bytes = randomBytes(12)
    let code = ''
    for (const byte of bytes) {
        const character = alphabet[byte % alphabet.length] ?? '0'
        code += character
    }
    return code
}

export function formatPairingCode(code: string): string {
    return code.replace(/(.{4})(?=.)/g, '$1-')
}

function createControlClient(origin: string): ControlClient {
    return createEffectClient(
        createORPCClient<ContractRouterClient<typeof configuratorControlContract>>(
            new OpenAPILink(configuratorControlContract, { origin })
        )
    )
}

async function prepareSession(
    input: CreateTunnelSessionInput
): Promise<PreparedSession> {
    const sessionId = input.sessionId ?? randomToken()
    const claimToken = input.claimToken ?? randomToken()
    const pairingCode = input.pairingCode ?? mintPairingCode()
    const pair = await generateX25519KeyPair()
    const cliNonce = randomToken()
    const mode = input.mode ?? 'first-run'
    const ttlMs = Math.min(
        MAX_TTL_MS,
        Math.max(MIN_TTL_MS, input.ttlMs ?? DEFAULT_TTL_MS)
    )

    return {
        sessionId,
        claimToken,
        pairingCode,
        cliPublicKey: pair.publicKey,
        cliPrivateKey: pair.privateKey,
        cliNonce,
        keyMac: await hmacSha256Base64Url(
            claimToken,
            keyMacInput({
                sessionId,
                cliPublicKey: pair.publicKey,
                cliNonce,
            })
        ),
        claimCommitment: await claimCommitment(
            sessionId,
            input.nodeId ?? '',
            claimToken
        ),
        fingerprint: await fingerprint(pair.publicKey),
        uiVersion:
            input.uiVersion ??
            // eslint-disable-next-line turbo/no-undeclared-env-vars
            process.env.DEPLOYER_UI_VERSION ??
            DEFAULT_UI_VERSION,
        protocolVersion: input.protocolVersion ?? CLI_PROTOCOL_VERSION,
        deploymentVersion: input.deploymentVersion ?? CLI_VERSION,
        mode,
        expiresAt: Date.now() + ttlMs,
    }
}

async function claimCommitment(
    sessionId: string,
    nodeId: string,
    claimToken: string
): Promise<string> {
    return sha256Hex(`deployer/claim/v1${sessionId}${nodeId}${claimToken}`)
}

function randomToken(): string {
    return randomBytes(32).toString('base64url')
}

function relayError(reason: string, cause: unknown): CliError {
    if (isOrpcError(cause)) {
        return new CliError({
            code: cause.code,
            exitCode: cause.status === 401 ? 6 : 5,
            reason: cause.message,
            cause,
        })
    }
    return new CliError({
        code: 'SETUP_RELAY_UNAVAILABLE',
        exitCode: 5,
        reason: cause instanceof Error ? `${reason} ${cause.message}` : reason,
        cause,
    })
}

function untrustedUrl(reason: string, cause: unknown): CliError {
    return new CliError({
        code: 'SETUP_UNTRUSTED_URL',
        exitCode: 5,
        reason: `${reason} The URL was refused before connecting.`,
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
        typeof (value as { readonly code?: unknown }).code === 'string' &&
        'status' in value
    )
}

export class TunnelService extends Context.Service<
    TunnelService,
    TunnelServiceShape
>()('cli/TunnelService') {
    static readonly live = TunnelServiceImpl
}
