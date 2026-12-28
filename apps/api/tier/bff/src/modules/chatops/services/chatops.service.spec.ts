import {
    createHmac,
    generateKeyPairSync,
    sign as cryptoSign,
} from 'node:crypto'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import {
    ChatopsJwksPort,
    ChatopsReleasesPort,
    ChatopsStorePort,
    type ChatopsConnectionRecord,
    type ChatopsInvocationRecord,
    type ChatopsReleasesReads,
    type ChatopsStoreReads,
} from '../chatops.port'
import { parseChatopsCommand, parseChatopsEvent } from '../parsers'
import { ChatopsService } from './chatops.service'
import { verifyDiscordSignature, verifySlackSignature } from '../signatures'

const SECRET = 'slack-signing-secret'
const NOW = Math.floor(Date.now() / 1000)

const slackBody =
    'command=%2Fdeploy&text=svc-1+env-1&user_id=U1&channel_id=C1&team_id=T1&trigger_id=trig-1'

const slackHeaders = (body: string, secret = SECRET, ts = NOW) => ({
    slackSignature: `v0=${createHmac('sha256', secret)
        .update(`v0:${String(ts)}:${body}`, 'utf8')
        .digest('hex')}`,
    slackTimestamp: String(ts),
})

function connection(
    overrides: Partial<ChatopsConnectionRecord> = {}
): ChatopsConnectionRecord {
    return {
        id: 'conn-1',
        organizationId: 'org-1',
        scope: 'platform',
        projectId: null,
        provider: 'slack',
        name: 'Acme Slack',
        workspaceId: 'T1',
        signingSecret: SECRET,
        botToken: null,
        publicKey: null,
        appId: null,
        status: 'connected',
        capabilities: [],
        userMappings: { U1: { userId: 'user-1', role: 'operator' } },
        isEnabled: true,
        lastVerifiedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...overrides,
    }
}

function memoryStore(conn: ChatopsConnectionRecord | null) {
    const invocations: ChatopsInvocationRecord[] = []
    let seq = 0
    const store: ChatopsStoreReads = {
        listConnections: () => Effect.succeed(conn === null ? [] : [conn]),
        findConnectionById: () => Effect.succeed(conn),
        findByProviderWorkspace: () => Effect.succeed(conn),
        createConnection: () => Effect.die(new Error('unused')),
        updateConnection: () => Effect.die(new Error('unused')),
        insertInvocation: (input) =>
            Effect.sync(() => {
                seq += 1
                const row: ChatopsInvocationRecord = {
                    id: `inv-${String(seq)}`,
                    connectionId: input.connectionId,
                    providerEventId: input.providerEventId,
                    command: input.command,
                    externalUserId: input.externalUserId,
                    channelId: input.channelId,
                    status: input.status,
                    resultSummary: null,
                    error: null,
                    invokedAt: new Date(),
                }
                invocations.push(row)
                return row
            }),
        findInvocationByEvent: (connectionId, eventId) =>
            Effect.succeed(
                invocations.find(
                    (row) =>
                        row.connectionId === connectionId &&
                        row.providerEventId === eventId
                ) ?? null
            ),
        updateInvocation: (id, patch) =>
            Effect.sync(() => {
                const row = invocations.find((candidate) => candidate.id === id)
                if (row === undefined) throw new Error('missing invocation')
                Object.assign(row, {
                    status: patch.status ?? row.status,
                    resultSummary: patch.resultSummary ?? row.resultSummary,
                    error: patch.error ?? row.error,
                })
                return row
            }),
        listInvocations: () => Effect.succeed(invocations),
    }
    return { store, invocations }
}

function releasesFake(
    overrides: Partial<ChatopsReleasesReads> = {}
): ChatopsReleasesReads {
    return {
        trigger: vi.fn(() =>
            Effect.succeed({
                releaseId: 'rel-9',
                status: 'queued',
                message: 'started',
            } as never)
        ),
        rollback: vi.fn(() =>
            Effect.succeed({ id: 'rel-10', message: 'rolled back' } as never)
        ),
        approve: vi.fn(() =>
            Effect.succeed({
                id: 'rel-9',
                approvalStatus: 'approved',
                releaseStatus: 'queued',
            } as never)
        ),
        get: vi.fn(() =>
            Effect.succeed({ id: 'rel-9', status: 'success' } as never)
        ),
        ...overrides,
    }
}

function runInbound(
    conn: ChatopsConnectionRecord | null,
    releases: ChatopsReleasesReads,
    jwks: unknown = { keys: [] }
) {
    const { store, invocations } = memoryStore(conn)
    const service = new ChatopsService.live()
    const call = (
        provider: 'slack' | 'discord' | 'teams',
        body: string,
        headers: never
    ) =>
        Effect.runPromise(
            service
                .handleInbound(provider, Buffer.from(body, 'utf8'), headers)
                .pipe(
                    Effect.provideService(ChatopsStorePort, store),
                    Effect.provideService(ChatopsReleasesPort, releases),
                    Effect.provideService(ChatopsJwksPort, {
                        fetchJwks: () => Effect.succeed(jwks as never),
                    }),
                    Effect.provideService(ServiceClients, {} as never),
                    Effect.provideService(PlatformSecret, {
                        get: () => Effect.succeed('platform-secret'),
                        accepted: () => Effect.succeed([]),
                    } as never)
                ) as Effect.Effect<{
                httpStatus: number
                body: Readonly<Record<string, unknown>>
            }>
        )
    return { call, invocations }
}

describe('provider signature verifiers', () => {
    it('accepts a genuine Slack signature and refuses tampering, staleness and absence', () => {
        const good = slackHeaders(slackBody)
        const base = {
            signingSecret: SECRET,
            rawBody: slackBody,
            nowSeconds: NOW,
            signatureHeader: good.slackSignature,
            timestampHeader: good.slackTimestamp,
        }
        expect(verifySlackSignature(base)).toBe(true)
        expect(
            verifySlackSignature({ ...base, rawBody: `${slackBody}&x=1` })
        ).toBe(false)
        expect(verifySlackSignature({ ...base, nowSeconds: NOW + 301 })).toBe(
            false
        )
        expect(
            verifySlackSignature({ ...base, signatureHeader: undefined })
        ).toBe(false)
    })

    it('verifies Discord Ed25519 over timestamp+rawBody', () => {
        const { publicKey, privateKey } = generateKeyPairSync('ed25519')
        const der = publicKey.export({ type: 'spki', format: 'der' }) as Buffer
        const rawPublic = der.subarray(der.length - 32)
        const ts = String(NOW)
        const body = '{"type":2,"data":{"name":"status"}}'
        const signature = cryptoSign(
            null,
            Buffer.from(`${ts}${body}`, 'utf8'),
            privateKey
        )
        const base = {
            publicKeyHex: rawPublic.toString('hex'),
            signatureHex: signature.toString('hex'),
            timestampHeader: ts,
            rawBody: body,
            nowSeconds: NOW,
        }
        expect(verifyDiscordSignature(base)).toBe(true)
        expect(verifyDiscordSignature({ ...base, rawBody: `${body}x` })).toBe(
            false
        )
        expect(
            verifyDiscordSignature({ ...base, nowSeconds: NOW + 9999 })
        ).toBe(false)
    })
})

describe('payload and command parsers', () => {
    it('reads a Slack slash command in form encoding', () => {
        const event = parseChatopsEvent('slack', slackBody)
        expect(event.workspaceId).toBe('T1')
        expect(event.externalUserId).toBe('U1')
        expect(parseChatopsCommand(event.text)).toEqual({
            kind: 'deploy',
            serviceId: 'svc-1',
            environmentId: 'env-1',
            ref: null,
        })
    })

    it('reads Discord interaction options and strips Teams mention tags', () => {
        const discord = parseChatopsEvent(
            'discord',
            JSON.stringify({
                id: 'int-1',
                guild_id: 'G1',
                channel_id: 'C9',
                member: { user: { id: 'D1' } },
                data: {
                    name: 'rollback',
                    options: [
                        { name: 'release', value: 'rel-1' },
                        { name: 'target', value: 'rel-0' },
                    ],
                },
            })
        )
        expect(discord.text).toBe('rollback release=rel-1 target=rel-0')
        const teams = parseChatopsEvent(
            'teams',
            JSON.stringify({
                id: 'act-1',
                from: { id: 'user-1' },
                conversation: { tenantId: 'tenant-1', id: 'conv-1' },
                text: '<at>DeployBot</at> status rel-1',
            })
        )
        expect(teams.text).toBe('status rel-1')
        expect(teams.workspaceId).toBe('tenant-1')
    })
})

function signRs256Jwt(claims: Record<string, unknown>): {
    token: string
    jwks: { keys: unknown[] }
} {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
        modulusLength: 2048,
    })
    const jwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>
    const header = { alg: 'RS256', typ: 'JWT', kid: 'kid-1' }
    const encode = (value: unknown): string =>
        Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
    const signingInput = `${encode(header)}.${encode(claims)}`
    const signature = cryptoSign(
        'RSA-SHA256',
        Buffer.from(signingInput, 'utf8'),
        privateKey
    ).toString('base64url')
    return {
        token: `${signingInput}.${signature}`,
        jwks: { keys: [{ ...jwk, kid: 'kid-1', alg: 'RS256' }] },
    }
}

describe('the inbound webhook flow', () => {
    it('dispatches a signed Slack deploy through the releases port', async () => {
        const releases = releasesFake()
        const { call, invocations } = runInbound(connection(), releases)
        const result = await call(
            'slack',
            slackBody,
            slackHeaders(slackBody) as never
        )
        expect(result.httpStatus).toBe(200)
        expect(releases.trigger).toHaveBeenCalledWith(
            expect.objectContaining({
                serviceId: 'svc-1',
                environmentId: 'env-1',
            })
        )
        expect(invocations[0]?.status).toBe('succeeded')
    })

    it('executes a duplicate delivery zero times', async () => {
        const releases = releasesFake()
        const { call } = runInbound(connection(), releases)
        const headers = slackHeaders(slackBody) as never
        await call('slack', slackBody, headers)
        const second = await call('slack', slackBody, headers)
        expect(releases.trigger).toHaveBeenCalledTimes(1)
        expect(second.body.duplicate).toBe(true)
        expect(second.body.status).toBe('succeeded')
    })

    it('refuses a tampered body as unauthorized and records it', async () => {
        const releases = releasesFake()
        const { call, invocations } = runInbound(connection(), releases)
        const result = await call(
            'slack',
            `${slackBody}&text=evil`,
            slackHeaders(slackBody) as never
        )
        expect(result.httpStatus).toBe(401)
        expect(releases.trigger).not.toHaveBeenCalled()
        expect(invocations[0]?.status).toBe('unauthorized')
    })

    it('answers not_configured when the connection has no signing secret', async () => {
        const releases = releasesFake()
        const { call, invocations } = runInbound(
            connection({ signingSecret: null }),
            releases
        )
        const result = await call(
            'slack',
            slackBody,
            slackHeaders(slackBody) as never
        )
        expect(result.httpStatus).toBe(404)
        expect(String(result.body.error)).toContain('not_configured')
        expect(invocations[0]?.status).toBe('not_configured')
    })

    it('refuses an unmapped external user', async () => {
        const releases = releasesFake()
        const { call, invocations } = runInbound(
            connection({ userMappings: {} }),
            releases
        )
        const result = await call(
            'slack',
            slackBody,
            slackHeaders(slackBody) as never
        )
        expect(result.httpStatus).toBe(403)
        expect(releases.trigger).not.toHaveBeenCalled()
        expect(invocations[0]?.status).toBe('unauthorized')
    })

    it('maps a downstream refusal to a refused invocation, executing nothing itself', async () => {
        const releases = releasesFake({
            trigger: vi.fn(() =>
                Effect.fail(new Error('403 Forbidden: role may not deploy'))
            ),
        })
        const { call, invocations } = runInbound(connection(), releases)
        const result = await call(
            'slack',
            slackBody,
            slackHeaders(slackBody) as never
        )
        expect(result.httpStatus).toBe(200)
        expect(invocations[0]?.status).toBe('refused')
        expect(String(result.body.text)).toContain('Forbidden')
    })

    it('verifies a Teams RS256 JWT against JWKS and refuses a wrong audience', async () => {
        const claims = {
            iss: 'https://api.botframework.com',
            aud: 'bot-app-1',
            sub: '28:abc',
            exp: NOW + 600,
        }
        const { token, jwks } = signRs256Jwt(claims)
        const teamsConn = connection({
            provider: 'teams',
            workspaceId: 'tenant-1',
            signingSecret: null,
            botToken: 'bot-secret',
            appId: 'bot-app-1',
            userMappings: { '28:abc': { userId: 'user-1', role: 'operator' } },
        })
        const body = JSON.stringify({
            id: 'act-1',
            from: { id: '28:abc' },
            conversation: { tenantId: 'tenant-1', id: 'conv-1' },
            text: 'status rel-9',
        })
        const releases = releasesFake()
        const { call, invocations } = runInbound(teamsConn, releases, jwks)
        const ok = await call('teams', body, {
            authorization: `Bearer ${token}`,
        } as never)
        expect(ok.httpStatus).toBe(200)
        expect(releases.get).toHaveBeenCalledWith('rel-9', 'user-1')
        expect(invocations[0]?.status).toBe('succeeded')

        const wrong = signRs256Jwt({ ...claims, aud: 'someone-else' })
        const second = runInbound(teamsConn, releasesFake(), wrong.jwks)
        const refused = await second.call('teams', body, {
            authorization: `Bearer ${wrong.token}`,
        } as never)
        expect(refused.httpStatus).toBe(401)
    })
})
