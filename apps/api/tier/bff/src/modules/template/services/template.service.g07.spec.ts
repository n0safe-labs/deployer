import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { TemplateClientsPort } from '../template.clients.port'

import { TemplateService } from './template.service'

function harness(overrides: Record<string, ReturnType<typeof vi.fn>> = {}) {
    const client = {
        listRegistryManifests: vi.fn(() =>
            Effect.succeed({ manifests: [], policy: {} })
        ),
        listRegistrySources: vi.fn(() => Effect.succeed({ sources: [] })),
        createRegistrySource: vi.fn(() => Effect.succeed({ id: 'acme' })),
        updateRegistrySource: vi.fn(() => Effect.succeed({ id: 'acme' })),
        deleteRegistrySource: vi.fn(() => Effect.succeed({ success: true })),
        listRegistryEvents: vi.fn(() => Effect.succeed({ events: [] })),
        syncRegistrySource: vi.fn(() =>
            Effect.succeed({
                source: { id: 'acme' },
                event: {},
                imported: null,
            })
        ),
        publishRegistryManifest: vi.fn(() =>
            Effect.succeed({ manifestDigest: 'abc', envelope: {}, event: {} })
        ),
        verifyRegistrySignature: vi.fn(() =>
            Effect.succeed({ valid: true, signatureStatus: 'valid' })
        ),
        rolloutVersion: vi.fn(() =>
            Effect.succeed({ rollout: { state: 'applied' }, applied: true })
        ),
        listRollouts: vi.fn(() => Effect.succeed({ rollouts: [] })),
        runVerification: vi.fn(() =>
            Effect.succeed({ status: 'passed', mode: 'deploy-smoke' })
        ),
        ...overrides,
    }
    const port = {
        effectFor: vi.fn(() => client as never),
    } as never
    const run = <A, E>(effect: Effect.Effect<A, E, TemplateClientsPort>) =>
        Effect.runPromise(
            effect.pipe(Effect.provideService(TemplateClientsPort, port))
        )
    return { client, run }
}

describe('BFF template G07-F5 forwarding', () => {
    it('forwards registry source management, sync, publish and verify', async () => {
        const h = harness()
        const service = new TemplateService.live()

        await h.run(service.listRegistrySources())
        await h.run(
            service.createRegistrySource({
                id: 'acme',
                name: 'Acme',
                trust: 'trusted',
            })
        )
        await h.run(
            service.updateRegistrySource({
                params: { id: 'acme' },
                body: { id: 'acme', name: 'Acme 2' },
            })
        )
        await h.run(
            service.deleteRegistrySource({
                params: { id: 'acme' },
                body: { sourceId: 'acme' },
            })
        )
        await h.run(service.listRegistryEvents({ query: { sourceId: 'acme' } }))
        await h.run(
            service.syncRegistrySource({
                sourceId: 'acme',
                allowUntrusted: false,
            })
        )
        await h.run(
            service.publishRegistryManifest({
                sourceId: 'acme',
                manifest: { apiVersion: 'deployer.template-registry/v1' },
            } as never)
        )
        await h.run(
            service.verifyRegistrySignature({
                sourceId: 'acme',
                manifest: { apiVersion: 'deployer.template-registry/v1' },
                signature: null,
            } as never)
        )

        expect(h.client.listRegistrySources).toHaveBeenCalledTimes(1)
        expect(h.client.createRegistrySource).toHaveBeenCalledTimes(1)
        expect(h.client.updateRegistrySource).toHaveBeenCalledTimes(1)
        expect(h.client.deleteRegistrySource).toHaveBeenCalledWith({
            params: { id: 'acme' },
            body: { sourceId: 'acme' },
        })
        expect(h.client.listRegistryEvents).toHaveBeenCalledWith({
            query: { sourceId: 'acme' },
        })
        expect(h.client.syncRegistrySource).toHaveBeenCalledWith({
            sourceId: 'acme',
            allowUntrusted: false,
        })
        expect(h.client.publishRegistryManifest).toHaveBeenCalledTimes(1)
        expect(h.client.verifyRegistrySignature).toHaveBeenCalledTimes(1)
    })

    it('forwards rollouts, rollout listing and deploy-smoke verification mode', async () => {
        const h = harness()
        const service = new TemplateService.live()

        await h.run(
            service.rolloutVersion({
                templateId: 't',
                installationId: 'i',
                mode: 'apply-service',
                confirm: true,
            } as never)
        )
        await h.run(service.listRollouts({ query: { installationId: 'i' } }))
        await h.run(
            service.runVerification({
                templateId: 't',
                version: '1.0.0',
                mode: 'deploy-smoke',
                serviceId: 's',
            })
        )

        expect(h.client.rolloutVersion).toHaveBeenCalledWith(
            expect.objectContaining({ mode: 'apply-service', confirm: true })
        )
        expect(h.client.listRollouts).toHaveBeenCalledWith({
            query: { installationId: 'i' },
        })
        expect(h.client.runVerification).toHaveBeenCalledWith({
            templateId: 't',
            version: '1.0.0',
            mode: 'deploy-smoke',
            serviceId: 's',
        })
    })
})
