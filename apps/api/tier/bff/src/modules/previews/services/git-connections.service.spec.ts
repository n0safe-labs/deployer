import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { PreviewsClientsPort } from '../previews.clients.port'

import { GitConnectionsService } from './git-connections.service'

const connection = {
    id: 'c1',
    name: 'Acme GitHub',
    provider: 'github' as const,
    baseUrl: 'https://api.github.com',
    authKind: 'app' as const,
    accountLogin: 'acme',
    username: null,
    appId: '123',
    clientId: 'cid',
    installationId: '9',
    legacyAppId: 'legacy-1',
    capabilities: {
        repositoryRead: true,
        branchRead: true,
        webhookRegistration: false,
        statusWrite: false,
        checkRuns: true,
    },
    status: 'connected' as const,
    statusDetail: null,
    lastProbedAt: '2026-12-13T00:00:00.000Z',
    webhookConfigured: false,
    webhookUrl: null,
    isActive: true,
    createdAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T00:00:00.000Z',
}

const probe = {
    id: 'c1',
    status: 'connected' as const,
    detail: null,
    accountLogin: 'acme',
    capabilities: connection.capabilities,
    checkedAt: '2026-12-13T00:00:00.000Z',
}

const connections = {
    list: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    probe: vi.fn(),
    remove: vi.fn(),
    repositories: vi.fn(),
    branches: vi.fn(),
    registerWebhook: vi.fn(),
}

function makeService() {
    const effectFor = vi.fn(() => ({ connections }))
    const service = provideTo(new GitConnectionsService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(PreviewsClientsPort, {
                effectFor,
            } as never)
        )
    )
    return { service, effectFor }
}

describe('the git-connection delegation', () => {
    it('forwards the list and keeps the fleet wrapper', async () => {
        connections.list.mockReturnValue(
            Effect.succeed({ connections: [connection] })
        )
        const { service, effectFor } = makeService()

        const result = await Effect.runPromise(service.list())

        expect(effectFor).toHaveBeenCalledWith('fleet', expect.anything())
        expect(connections.list).toHaveBeenCalledWith({})
        expect(result).toEqual({ connections: [connection] })
        expect(result.connections[0]?.legacyAppId).toBe('legacy-1')
    })

    it('creates with the exact input and answers the saved row plus its probe', async () => {
        connections.create.mockReturnValue(
            Effect.succeed({ connection, probe })
        )
        const { service } = makeService()
        const input = {
            name: 'Acme GitHub',
            provider: 'github' as const,
            authKind: 'app' as const,
            appId: '123',
            clientId: 'cid',
            clientSecret: 'secret',
            privateKey: 'pem',
            webhookSecret: 'whsec',
        }

        const result = await Effect.runPromise(service.create(input))

        expect(connections.create).toHaveBeenCalledWith(input)
        expect(result).toEqual({ connection, probe })
        expect(JSON.stringify(result)).not.toContain('secret')
        expect(JSON.stringify(result)).not.toContain('pem')
    })

    it('probes by id, so the result is stored by fleet', async () => {
        connections.probe.mockReturnValue(Effect.succeed(probe))
        const { service } = makeService()

        const result = await Effect.runPromise(service.probe('c1'))

        expect(connections.probe).toHaveBeenCalledWith({
            params: { id: 'c1' },
        })
        expect(result).toBe(probe)
    })

    it('passes a fleet typed failure through unchanged', async () => {
        const refusal = Object.assign(new Error('fleet refused'), {
            _tag: 'Forbidden',
            code: 'FORBIDDEN',
        })
        connections.get.mockReturnValue(Effect.fail(refusal))
        const { service } = makeService()

        const result = await Effect.runPromise(Effect.flip(service.get('c1')))

        expect(result).toBe(refusal)
    })

    it('passes a provider_not_connected refusal from repositories through unchanged, never an empty list', async () => {
        const refusal = Object.assign(
            new Error('provider_not_connected: github (no usable credential)'),
            {
                _tag: 'GitProviderNotConnected',
                code: 'dependency_missing',
            }
        )
        connections.repositories.mockReturnValue(Effect.fail(refusal))
        const { service } = makeService()

        const result = await Effect.runPromise(
            Effect.flip(service.repositories('c1', {}))
        )

        expect(result).toBe(refusal)
    })

    it('answers a refused probe as the stored status, not an exception', async () => {
        connections.probe.mockReturnValue(
            Effect.succeed({
                ...probe,
                status: 'unauthorized' as const,
                detail: 'provider refused the stored credential',
                accountLogin: null,
            })
        )
        const { service } = makeService()

        const result = await Effect.runPromise(service.probe('c1'))

        expect(result.status).toBe('unauthorized')
        expect(result.detail).toContain('refused')
    })

    it('removes with the caller confirmation and reports an idempotent answer', async () => {
        connections.remove.mockReturnValue(
            Effect.succeed({ id: 'c1', removed: true, alreadyGone: false })
        )
        const { service } = makeService()

        const result = await Effect.runPromise(
            service.remove('c1', { confirm: true })
        )

        expect(connections.remove).toHaveBeenCalledWith({
            params: { id: 'c1' },
            body: { confirm: true },
        })
        expect(result).toEqual({
            id: 'c1',
            removed: true,
            alreadyGone: false,
        })
    })

    it('forwards repository paging and the branch coordinates unchanged', async () => {
        connections.repositories.mockReturnValue(
            Effect.succeed({ repositories: [], truncated: true })
        )
        connections.branches.mockReturnValue(Effect.succeed({ branches: [] }))
        const { service } = makeService()

        const repositories = await Effect.runPromise(
            service.repositories('c1', { page: 2, limit: 10 })
        )
        const branches = await Effect.runPromise(
            service.branches('c1', 'acme', 'api')
        )

        expect(connections.repositories).toHaveBeenCalledWith({
            params: { id: 'c1' },
            query: { page: 2, limit: 10 },
        })
        expect(connections.branches).toHaveBeenCalledWith({
            params: { id: 'c1', owner: 'acme', repository: 'api' },
        })
        expect(repositories.truncated).toBe(true)
        expect(branches.branches).toEqual([])
    })

    it('forwards a webhook registration answer, including a refusal reason', async () => {
        const registration = {
            registered: false,
            webhookId: null,
            url: null,
            reason: 'this platform has no public address',
        }
        connections.registerWebhook.mockReturnValue(
            Effect.succeed(registration)
        )
        const { service } = makeService()

        const result = await Effect.runPromise(
            service.registerWebhook('c1', { repositoryFullName: 'acme/api' })
        )

        expect(connections.registerWebhook).toHaveBeenCalledWith({
            params: { id: 'c1' },
            body: { repositoryFullName: 'acme/api' },
        })
        expect(result.reason).toContain('public address')
    })
})
