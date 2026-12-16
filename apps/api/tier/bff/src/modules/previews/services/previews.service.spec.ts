import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { previewProtectionBindingsContract } from '@deployer/fleet-contracts/modules/previews/protection'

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
    extend: vi.fn(),
    retry: vi.fn(),
    redeploy: vi.fn(),
    trigger: vi.fn(),
    approvals: vi.fn(),
    approve: vi.fn(),
    reject: vi.fn(),
    access: vi.fn(),
    secretBindings: vi.fn(),
    upsertSecretBinding: vi.fn(),
    removeSecretBinding: vi.fn(),
    dependencyBindings: vi.fn(),
    upsertDependencyBinding: vi.fn(),
    removeDependencyBinding: vi.fn(),
    actions: vi.fn(),
}

const protectionBindings = {
    list: vi.fn(),
    upsert: vi.fn(),
    remove: vi.fn(),
}

function makeService() {
    const effectFor = vi.fn((_name: string, contract: unknown) =>
        contract === previewProtectionBindingsContract
            ? protectionBindings
            : { previews }
    )
    const service = provideTo(new PreviewsService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(PreviewsClientsPort, {
                effectFor,
            } as never)
        )
    )
    return { service, effectFor }
}

describe('the pull-request preview delegation', () => {
    it('forwards the filter unchanged and answers the fleet rows and page metadata', async () => {
        previews.list.mockReturnValue(
            Effect.succeed({
                previews: [preview],
                total: 12,
                limit: 25,
                offset: 5,
            })
        )
        const { service, effectFor } = makeService()
        const query = {
            projectId: '3f1c3f64-1c9f-4a5d-9d6e-2a1f8f9d7b11',
            status: 'ready' as const,
            limit: 25,
            offset: 5,
        }

        const result = await Effect.runPromise(service.list(query))

        expect(effectFor).toHaveBeenCalledWith('fleet', expect.anything())
        expect(previews.list).toHaveBeenCalledWith({ query })
        expect(result).toEqual({
            previews: [preview],
            total: 12,
            limit: 25,
            offset: 5,
        })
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
        previews.list.mockReturnValue(
            Effect.succeed({
                previews: [refused],
                total: 1,
                limit: 50,
                offset: 0,
            })
        )
        const { service } = makeService()

        const one = await Effect.runPromise(service.get('p1'))
        const many = await Effect.runPromise(
            service.list({ limit: 50, offset: 0 })
        )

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
        previews.extend.mockReturnValue(Effect.fail(refusal))
        const { service } = makeService()

        const result = await Effect.runPromise(
            Effect.flip(service.get('missing'))
        )
        const extendResult = await Effect.runPromise(
            Effect.flip(service.extend('missing', { hours: 24 }))
        )

        expect(result).toBe(refusal)
        expect(extendResult).toBe(refusal)
    })

    it('forwards extend with id and body unchanged', async () => {
        const output = {
            id: 'p1',
            ttlAt: '2026-12-15T00:00:00.000Z',
            previousTtlAt: '2026-12-14T00:00:00.000Z',
            extendedHours: 24,
        }
        previews.extend.mockReturnValue(Effect.succeed(output))
        const { service } = makeService()

        const result = await Effect.runPromise(
            service.extend('p1', { hours: 24 })
        )

        expect(previews.extend).toHaveBeenCalledWith({
            params: { id: 'p1' },
            body: { hours: 24 },
        })
        expect(result).toBe(output)
    })

    it('forwards retry and redeploy with an empty body', async () => {
        const outcome = {
            id: 'p1',
            serviceId: 's1',
            status: 'queued',
            reason: null,
            deploymentId: 'd1',
        }
        previews.retry.mockReturnValue(Effect.succeed(outcome))
        previews.redeploy.mockReturnValue(Effect.succeed(outcome))
        const { service } = makeService()

        const retried = await Effect.runPromise(service.retry('p1'))
        const redeployed = await Effect.runPromise(service.redeploy('p1'))

        expect(previews.retry).toHaveBeenCalledWith({ params: { id: 'p1' } })
        expect(previews.redeploy).toHaveBeenCalledWith({ params: { id: 'p1' } })
        expect(retried).toBe(outcome)
        expect(redeployed).toBe(outcome)
    })

    it('forwards a manual trigger body unchanged', async () => {
        const outcome = {
            id: 'p1',
            serviceId: 's1',
            status: 'queued',
            reason: null,
            deploymentId: null,
        }
        previews.trigger.mockReturnValue(Effect.succeed(outcome))
        const { service } = makeService()
        const body = {
            serviceId: 's1',
            connectionId: 'c1',
            pullRequestNumber: 42,
            headSha: 'a'.repeat(40),
            headBranch: 'feat/login',
            baseBranch: 'main',
            pullRequestUrl: 'https://github.com/acme/api/pull/42',
        }

        const result = await Effect.runPromise(service.trigger(body))

        expect(previews.trigger).toHaveBeenCalledWith(body)
        expect(result).toBe(outcome)
    })

    it('forwards approval queue reads and decisions', async () => {
        const listOutput = {
            approvals: [],
            total: 0,
            limit: 50,
            offset: 0,
        }
        const decision = {
            approval: { id: 'a1' },
            preview: {
                id: 'p1',
                serviceId: 's1',
                status: 'provisioning',
                reason: null,
                deploymentId: null,
            },
        }
        previews.approvals.mockReturnValue(Effect.succeed(listOutput))
        previews.approve.mockReturnValue(Effect.succeed(decision))
        previews.reject.mockReturnValue(Effect.succeed(decision))
        const { service } = makeService()
        const query = {
            projectId: 'pr1',
            serviceId: 's1',
            previewId: 'p1',
            status: 'pending' as const,
            limit: 20,
            offset: 10,
        }

        const listed = await Effect.runPromise(service.approvals(query))
        const approved = await Effect.runPromise(service.approve('a1'))
        const rejected = await Effect.runPromise(
            service.reject('a1', { reason: 'not yet' })
        )

        expect(previews.approvals).toHaveBeenCalledWith({ query })
        expect(previews.approve).toHaveBeenCalledWith({
            params: { approvalId: 'a1' },
        })
        expect(previews.reject).toHaveBeenCalledWith({
            params: { approvalId: 'a1' },
            body: { reason: 'not yet' },
        })
        expect(listed).toBe(listOutput)
        expect(approved).toBe(decision)
        expect(rejected).toBe(decision)
    })

    it('forwards the access read by id', async () => {
        const output = {
            access: {
                previewId: 'p1',
                mode: 'authenticated',
                status: 'enforced',
                enforced: true,
                reason: null,
                updatedAt: '2026-12-13T00:00:00.000Z',
            },
        }
        previews.access.mockReturnValue(Effect.succeed(output))
        const { service } = makeService()

        const result = await Effect.runPromise(service.access('p1'))

        expect(previews.access).toHaveBeenCalledWith({ params: { id: 'p1' } })
        expect(result).toBe(output)
    })

    it('forwards secret binding reads, upserts and confirmed removal', async () => {
        const listOutput = { bindings: [] }
        const binding = { id: 'b1', key: 'API_KEY' }
        const removed = { id: 'b1', removed: true, alreadyGone: false }
        previews.secretBindings.mockReturnValue(Effect.succeed(listOutput))
        previews.upsertSecretBinding.mockReturnValue(Effect.succeed(binding))
        previews.removeSecretBinding.mockReturnValue(Effect.succeed(removed))
        const { service } = makeService()
        const body = {
            serviceId: 's1',
            key: 'API_KEY',
            source: 'literal' as const,
            value: 'secret-value',
            required: true,
        }

        const listed = await Effect.runPromise(service.secretBindings('s1'))
        const upserted = await Effect.runPromise(
            service.upsertSecretBinding(body)
        )
        const gone = await Effect.runPromise(service.removeSecretBinding('b1'))

        expect(previews.secretBindings).toHaveBeenCalledWith({
            query: { serviceId: 's1' },
        })
        expect(previews.upsertSecretBinding).toHaveBeenCalledWith(body)
        expect(previews.removeSecretBinding).toHaveBeenCalledWith({
            params: { id: 'b1' },
            body: { confirm: true },
        })
        expect(listed).toBe(listOutput)
        expect(upserted).toBe(binding)
        expect(gone).toBe(removed)
    })

    it('forwards dependency binding reads, upserts and confirmed removal', async () => {
        const listOutput = { bindings: [] }
        const binding = { id: 'd1', dependencyKey: 'db' }
        const removed = { id: 'd1', removed: true, alreadyGone: true }
        previews.dependencyBindings.mockReturnValue(Effect.succeed(listOutput))
        previews.upsertDependencyBinding.mockReturnValue(
            Effect.succeed(binding)
        )
        previews.removeDependencyBinding.mockReturnValue(
            Effect.succeed(removed)
        )
        const { service } = makeService()
        const body = {
            serviceId: 's1',
            dependencyKey: 'db',
            dependencyServiceId: 's2',
            mode: 'isolated' as const,
            seed: 'schema' as const,
            externalUrl: 'postgres://example',
            linkConfig: { host: 'db' },
        }

        const listed = await Effect.runPromise(service.dependencyBindings('s1'))
        const upserted = await Effect.runPromise(
            service.upsertDependencyBinding(body)
        )
        const gone = await Effect.runPromise(
            service.removeDependencyBinding('d1')
        )

        expect(previews.dependencyBindings).toHaveBeenCalledWith({
            query: { serviceId: 's1' },
        })
        expect(previews.upsertDependencyBinding).toHaveBeenCalledWith(body)
        expect(previews.removeDependencyBinding).toHaveBeenCalledWith({
            params: { id: 'd1' },
            body: { confirm: true },
        })
        expect(listed).toBe(listOutput)
        expect(upserted).toBe(binding)
        expect(gone).toBe(removed)
    })

    it('forwards protection binding reads, upserts and confirmed removal through the protection contract', async () => {
        const listOutput = {
            bindings: [
                {
                    id: 'p1',
                    serviceId: 's1',
                    projectId: 'pr1',
                    mode: 'sign-in' as const,
                    authProviderRef: 'authentik',
                    middlewareDefinitionId: 'm1',
                    middlewareName: 'preview-auth',
                    routerName: 'preview-sign-in-s1',
                    tokenConfigured: false,
                    tokenStatus: 'active' as const,
                    enabled: true,
                    createdBy: 'u1',
                    updatedBy: null,
                    createdAt: '2026-12-14T00:00:00.000Z',
                    updatedAt: '2026-12-14T00:00:00.000Z',
                },
            ],
        }
        const binding = listOutput.bindings[0]
        const removed = { id: 'p1', removed: true, alreadyGone: false }
        protectionBindings.list.mockReturnValue(Effect.succeed(listOutput))
        protectionBindings.upsert.mockReturnValue(Effect.succeed(binding))
        protectionBindings.remove.mockReturnValue(Effect.succeed(removed))
        const { service, effectFor } = makeService()
        const body = {
            serviceId: 's1',
            mode: 'sign-in' as const,
            authProviderRef: 'authentik',
            middlewareDefinitionId: 'm1',
            routerName: 'preview-sign-in-s1',
            enabled: true,
        }

        const listed = await Effect.runPromise(service.protectionBindings('s1'))
        const upserted = await Effect.runPromise(
            service.upsertProtectionBinding(body)
        )
        const gone = await Effect.runPromise(
            service.removeProtectionBinding('p1')
        )

        expect(effectFor).toHaveBeenCalledWith(
            'fleet',
            previewProtectionBindingsContract
        )
        expect(protectionBindings.list).toHaveBeenCalledWith({
            query: { serviceId: 's1' },
        })
        expect(protectionBindings.upsert).toHaveBeenCalledWith(body)
        expect(protectionBindings.remove).toHaveBeenCalledWith({
            params: { id: 'p1' },
            body: { confirm: true },
        })
        expect(listed).toBe(listOutput)
        expect(upserted).toBe(binding)
        expect(gone).toBe(removed)
        expect(listed.bindings[0]).not.toHaveProperty('token')
    })

    it('forwards operator action reads with id and query', async () => {
        const output = {
            actions: [],
            total: 0,
            limit: 50,
            offset: 0,
        }
        previews.actions.mockReturnValue(Effect.succeed(output))
        const { service } = makeService()
        const query = { limit: 10, offset: 20 }

        const result = await Effect.runPromise(service.actions('p1', query))

        expect(previews.actions).toHaveBeenCalledWith({
            params: { id: 'p1' },
            query,
        })
        expect(result).toBe(output)
    })
})
