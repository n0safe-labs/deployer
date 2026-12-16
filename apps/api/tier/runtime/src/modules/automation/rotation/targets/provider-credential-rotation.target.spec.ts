import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    infisicalSecretsProviderConfigSchema,
    vaultSecretsProviderConfigSchema,
} from '@deployer/runtime-contracts/modules/secrets-providers'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import type {
    ProviderHttpRequest,
    ProviderHttpResponse,
} from '../../../secrets-providers/provider-http'

import {
    ProviderCredentialRotationTarget,
    type ProviderCredentialRotationTargetShape,
} from './provider-credential-rotation.target'

import type {
    RotationAttemptContext,
    RotationTargetResult,
} from './rotation-target.types'

const NOW = new Date('2026-12-09T12:00:00.000Z')

function response(status: number, body: unknown): ProviderHttpResponse {
    const text = JSON.stringify(body)
    return {
        ok: status >= 200 && status < 300,
        status,
        text: () => Promise.resolve(text),
    }
}

function fakeTransport(
    handler: (request: ProviderHttpRequest) => ProviderHttpResponse
) {
    const calls: ProviderHttpRequest[] = []
    const transport = vi.fn((request: ProviderHttpRequest) => {
        calls.push(request)
        return Promise.resolve(handler(request))
    })
    return { transport, calls }
}

const vaultConfig = vaultSecretsProviderConfigSchema.parse({
    type: 'vault',
    enabled: true,
    name: 'vault',
    address: 'https://vault.test',
    mount: 'secret',
    authMethod: 'token',
    token: 'vault-token',
})

const infisicalConfig = infisicalSecretsProviderConfigSchema.parse({
    type: 'infisical',
    enabled: true,
    name: 'infisical',
    siteUrl: 'https://infisical.test',
    projectId: 'project-1',
    environment: 'prod',
    authMethod: 'service-token',
    serviceToken: 'service-token',
})

const context = (
    provider: string,
    credentialRef: string
): RotationAttemptContext & {
    readonly target: {
        readonly kind: 'provider_credential'
        readonly provider: string
        readonly credentialRef: string
    }
} => ({
    target: { kind: 'provider_credential', provider, credentialRef },
    policyId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    policyName: 'provider credential',
    organizationId: 'org-1',
    runId: 'run-1',
})

const read =
    (
        result:
            | { readonly state: 'absent' }
            | { readonly state: 'invalid'; readonly reason: string }
            | { readonly state: 'ready'; readonly config: unknown }
    ) =>
    () =>
        Effect.succeed(result as never)

function execute(
    target: ProviderCredentialRotationTargetShape,
    ctx: ReturnType<typeof context>
): Promise<RotationTargetResult> {
    return Effect.runPromise(
        target
            .rotate(ctx as never)
            .pipe(
                Effect.provideService(RuntimeDb, {} as never),
                Effect.provideService(RuntimeDatabasePort, {} as never)
            ) as Effect.Effect<RotationTargetResult>
    )
}

describe('ProviderCredentialRotationTarget', () => {
    it('writes a fresh Vault secret and records only version metadata', async () => {
        const { transport, calls } = fakeTransport((request) =>
            request.method === 'POST'
                ? response(200, { data: { version: 7 } })
                : response(200, {
                      data: { current_version: 7, versions: { '7': {} } },
                  })
        )
        const target = new ProviderCredentialRotationTarget.live({
            store: {
                read: read({ state: 'ready', config: vaultConfig }) as never,
            },
            transport,
        })
        const result = await execute(
            target,
            context('vault', 'vault://secret/prod/db#password')
        )
        expect(result.status).toBe('succeeded')
        if (result.status !== 'succeeded') return
        expect(result.detail).toMatchObject({
            adapter: 'vault',
            provider: 'vault',
            path: 'prod/db',
            field: 'password',
            version: 7,
            storage: 'vault-kv-v2',
        })
        expect(result.detail.versionMetadata).toEqual({
            currentVersion: 7,
            versions: [7],
        })
        const post = calls.find((call) => call.method === 'POST')
        expect(post?.url).toBe('https://vault.test/v1/secret/data/prod/db')
        const sent = JSON.parse(post?.body ?? '{}') as {
            data: { password: string }
        }
        expect(sent.data.password).toMatch(/^[0-9a-f]{64}$/)
        expect(JSON.stringify(result)).not.toContain(sent.data.password)
    })

    it('writes a fresh Infisical secret with PATCH and returns metadata', async () => {
        const { transport, calls } = fakeTransport((request) =>
            request.method === 'PATCH'
                ? response(200, { secret: { id: 'sec-1', version: 3 } })
                : response(500, {})
        )
        const target = new ProviderCredentialRotationTarget.live({
            store: {
                read: read({
                    state: 'ready',
                    config: infisicalConfig,
                }) as never,
            },
            transport,
        })
        const result = await execute(
            target,
            context('infisical', 'infisical://prod/database/DB_PASSWORD')
        )
        expect(result.status).toBe('succeeded')
        if (result.status !== 'succeeded') return
        expect(result.detail).toMatchObject({
            adapter: 'infisical',
            provider: 'infisical',
            path: '/prod/database',
            key: 'DB_PASSWORD',
            secretId: 'sec-1',
            version: '3',
            storage: 'infisical-raw-secret',
        })
        const patch = calls.find((call) => call.method === 'PATCH')
        const body = JSON.parse(patch?.body ?? '{}') as {
            secretValue: string
        }
        expect(body.secretValue).toMatch(/^[0-9a-f]{64}$/)
        expect(JSON.stringify(result)).not.toContain(body.secretValue)
    })

    it('refuses a missing/disabled provider with a typed failed reason naming the dependency + manual path', async () => {
        const absent = new ProviderCredentialRotationTarget.live({
            store: { read: read({ state: 'absent' }) as never },
            transport: fakeTransport(() => response(500, {})).transport,
        })
        const missing = await execute(
            absent,
            context('vault', 'vault://secret/prod/db#password')
        )
        expect(missing.status).toBe('failed')
        if (missing.status === 'failed') {
            expect(missing.reason).toContain('Vault write dependency')
            expect(missing.reason).toContain('rotate it manually in Vault')
        }

        const disabled = new ProviderCredentialRotationTarget.live({
            store: {
                read: read({
                    state: 'ready',
                    config: { ...vaultConfig, enabled: false },
                }) as never,
            },
            transport: fakeTransport(() => response(500, {})).transport,
        })
        const disabledResult = await execute(
            disabled,
            context('vault', 'vault://secret/prod/db#password')
        )
        expect(disabledResult.status).toBe('failed')
        if (disabledResult.status === 'failed')
            expect(disabledResult.reason).toContain('disabled')
    })

    it('refuses unsupported providers and bad references as unsupported with manual path', async () => {
        const target = new ProviderCredentialRotationTarget.live({
            store: { read: read({ state: 'absent' }) as never },
            transport: fakeTransport(() => response(500, {})).transport,
        })
        const unknown = await execute(
            target,
            context('aws', 'aws://secret/foo')
        )
        expect(unknown.status).toBe('unsupported')
        if (unknown.status === 'unsupported') {
            expect(unknown.reason).toContain('aws')
            expect(unknown.reason).toContain('manually')
        }
        const badRef = await execute(
            target,
            context('vault', 'infisical://a/b')
        )
        expect(badRef.status).toBe('unsupported')
        if (badRef.status === 'unsupported') {
            expect(badRef.reason).toContain('vault write dependency')
            expect(badRef.reason).toContain('manually')
        }
    })

    it('turns a provider write refusal into a failed run naming the write dependency', async () => {
        const { transport } = fakeTransport((request) =>
            request.method === 'POST' ? response(403, {}) : response(200, {})
        )
        const target = new ProviderCredentialRotationTarget.live({
            store: {
                read: read({ state: 'ready', config: vaultConfig }) as never,
            },
            transport,
        })
        const result = await execute(
            target,
            context('vault', 'vault://secret/prod/db#password')
        )
        expect(result.status).toBe('failed')
        if (result.status === 'failed') {
            expect(result.reason).toContain('vault write dependency failed')
            expect(result.reason).toContain('rotate it manually in Vault')
        }
        expect(NOW).toBeInstanceOf(Date)
    })
})
