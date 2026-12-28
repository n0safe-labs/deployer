import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { PreviewsClientsPort } from '../previews.clients.port'

import { PreviewsService } from './previews.service'

const preview = {
    id: 'p1',
    connectionId: 'c1',
    connectionName: 'Acme GitHub',
    provider: 'github' as const,
    repositoryFullName: 'acme/api',
    repositoryUrl: 'https://github.com/acme/api',
    pullRequestNumber: 42,
    headSha: 'a'.repeat(40),
    headBranch: 'feat/login',
    baseBranch: 'main',
    serviceId: 's1',
    serviceName: 'api',
    projectId: 'pr1',
    status: 'ready' as const,
    statusDetail: null,
    previewName: 'pr-42',
    previewDomain: 'pr-42.preview.example.com',
    previewUrl: 'https://pr-42.preview.example.com',
    deploymentId: 'd1',
    deploymentStatus: 'running',
    environmentName: 'preview',
    ttlAt: '2026-12-14T00:00:00.000Z',
    closedAt: null,
    lastDeliveryId: 'delivery-2',
    statusCheck: null,
    createdAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T00:00:00.000Z',
}

const previews = {
    list: vi.fn(),
    get: vi.fn(),
    remove: vi.fn(),
}

function makeService() {
    const bindEffect = vi.fn(() => ({ previews }))
    const service = provideTo(new PreviewsService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(PreviewsClientsPort, {
                bindEffect,
            } as never)
        )
    )
    return { service, bindEffect }
}

describe('the pull-request preview delegation', () => {
    it('forwards the filter unchanged and answers the fleet rows', async () => {
        previews.list.mockReturnValue(Effect.succeed({ previews: [preview] }))
        const { service, bindEffect } = makeService()
        const query = {
            projectId: '3f1c3f64-1c9f-4a5d-9d6e-2a1f8f9d7b11',
            status: 'ready' as const,
            limit: 50,
        }

        const result = await Effect.runPromise(service.list(query))

        expect(bindEffect).toHaveBeenCalledWith('fleet', expect.anything())
        expect(previews.list).toHaveBeenCalledWith({ query })
        expect(result).toEqual({ previews: [preview] })
    })

    it('reads one preview by id', async () => {
        previews.get.mockReturnValue(Effect.succeed(preview))
        const { service } = makeService()

        const result = await Effect.runPromise(service.get('p1'))

        expect(previews.get).toHaveBeenCalledWith({ params: { id: 'p1' } })
        expect(result).toBe(preview)
    })

    it('re-asserts the explicit confirmation and keeps the optional reason', async () => {
        previews.remove.mockReturnValue(
            Effect.succeed({
                id: 'p1',
                destroyed: true,
                alreadyGone: false,
                resourceRemoved: true,
                status: 'destroyed',
            })
        )
        const { service } = makeService()

        const result = await Effect.runPromise(
            service.remove('p1', { reason: 'PR closed' })
        )

        expect(previews.remove).toHaveBeenCalledWith({
            params: { id: 'p1' },
            body: { confirm: true, reason: 'PR closed' },
        })
        expect(result).toMatchObject({
            id: 'p1',
            destroyed: true,
            resourceRemoved: true,
        })
    })

    it('omits the reason when the caller gave none', async () => {
        previews.remove.mockReturnValue(
            Effect.succeed({
                id: 'p1',
                destroyed: true,
                alreadyGone: true,
                resourceRemoved: false,
                status: 'destroyed',
            })
        )
        const { service } = makeService()

        await Effect.runPromise(service.remove('p1', {}))

        expect(previews.remove).toHaveBeenCalledWith({
            params: { id: 'p1' },
            body: { confirm: true },
        })
    })

    it('passes a refused status check through verbatim: refusal reason and provider check id survive list and get', async () => {
        const refused = {
            ...preview,
            statusCheck: {
                id: 'sc1',
                state: 'error' as const,
                context: 'deployer/preview',
                commitSha: preview.headSha,
                targetUrl: null,
                externalCheckId: '98765',
                refusalReason: 'provider_not_connected',
                updatedAt: '2026-12-13T00:01:00.000Z',
            },
        }
        previews.get.mockReturnValue(Effect.succeed(refused))
        previews.list.mockReturnValue(Effect.succeed({ previews: [refused] }))
        const { service } = makeService()

        const one = await Effect.runPromise(service.get('p1'))
        const many = await Effect.runPromise(service.list({ limit: 50 }))

        expect(one.statusCheck).toEqual(refused.statusCheck)
        expect(one.statusCheck?.refusalReason).toBe('provider_not_connected')
        expect(one.statusCheck?.externalCheckId).toBe('98765')
        expect(one.statusCheck?.commitSha).toBe(preview.headSha)
        expect(many.previews[0]?.statusCheck?.refusalReason).toBe(
            'provider_not_connected'
        )
        // The preview itself stays readable: a refused check does not rewrite it.
        expect(one.status).toBe('ready')
    })

    it('passes a fleet typed failure through unchanged', async () => {
        const refusal = Object.assign(new Error('preview not found'), {
            _tag: 'NotFound',
            code: 'NOT_FOUND',
        })
        previews.get.mockReturnValue(Effect.fail(refusal))
        const { service } = makeService()

        const result = await Effect.runPromise(
            Effect.flip(service.get('missing'))
        )

        expect(result).toBe(refusal)
    })
})
