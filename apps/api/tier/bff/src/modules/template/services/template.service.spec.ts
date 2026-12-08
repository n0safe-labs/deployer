import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { DeploymentTemplate } from '@deployer/contracts-entities'

import { TemplateClientsPort } from '../template.ports'

import { TemplateService } from './template.service'

const now = new Date('2026-12-08T00:00:00.000Z')
const templateId = '11111111-1111-4111-8111-111111111111'

const row: DeploymentTemplate = {
    id: templateId,
    key: 'n8n',
    name: 'n8n',
    description: null,
    kind: 'app',
    scope: 'global',
    version: '1.0.0',
    status: 'active',
    isSystem: true,
    metadata: null,
    config: {
        image: 'example/app:1',
        command: [],
        args: [],
        env: {},
        generatedSecrets: {},
        mounts: [],
    },
    createdBy: null,
    createdAt: now,
    updatedAt: now,
}

const installation = {
    id: '22222222-2222-4222-8222-222222222222',
    templateId,
    templateKey: 'n8n',
    templateVersion: '1.0.0',
    projectId: '33333333-3333-4333-8333-333333333333',
    environmentId: null,
    serviceId: null,
    deploymentId: null,
    name: 'n8n',
    status: 'installed' as const,
    metadata: null,
    createdAt: now,
    updatedAt: now,
}

const validation = {
    valid: true,
    structuralValid: true,
    semanticValid: true,
    issues: [],
}

const compatibility = {
    compatible: false,
    status: 'unknown' as const,
    reasons: [],
    warnings: ['architecture not reported'],
    checks: [],
    evaluated: {},
}

const migrations = {
    transforms: [],
    latestVersions: [{ kind: 'app' as const, version: '2.0.0' }],
}

function fakeClient(overrides: Record<string, ReturnType<typeof vi.fn>> = {}) {
    return {
        findById: vi.fn(() => Effect.succeed(row)),
        listInstallations: vi.fn(() =>
            Effect.succeed({ data: [installation] })
        ),
        listVersionMigrations: vi.fn(() => Effect.succeed(migrations)),
        validate: vi.fn(() => Effect.succeed(validation)),
        validateCompatibility: vi.fn(() => Effect.succeed(compatibility)),
        list: vi.fn(() => Effect.succeed({ data: [row], meta: {} })),
        ...overrides,
    }
}

function harness(client = fakeClient()) {
    const effectFor = vi.fn(() => client as never)
    const port = { effectFor } as never
    const run = <A, E>(effect: Effect.Effect<A, E, TemplateClientsPort>) =>
        Effect.runPromise(
            effect.pipe(Effect.provideService(TemplateClientsPort, port))
        )
    return { client, effectFor, run }
}

describe('BFF template screen reads', () => {
    it('composes the detail payload from one edge read and asks each source once', async () => {
        const h = harness()
        const service = new TemplateService.live()

        const detail = await h.run(
            service.detail({
                params: { templateId },
                body: {},
            })
        )

        expect(detail.template).toEqual(row)
        expect(detail.installations).toHaveLength(1)
        expect(detail.migrations.latestVersions).toEqual([
            { kind: 'app', version: '2.0.0' },
        ])
        expect(detail.validation).toEqual(validation)
        expect(detail.installCompatibility).toEqual(compatibility)
        expect(detail.compatibility).toEqual(compatibility)
        expect(detail.compatibilitySource).toBe('none')
        expect(detail.notChecked).toEqual([])

        expect(h.client.findById).toHaveBeenCalledTimes(1)
        expect(h.client.listInstallations).toHaveBeenCalledTimes(1)
        expect(h.client.listVersionMigrations).toHaveBeenCalledTimes(1)
        expect(h.client.validate).toHaveBeenCalledTimes(1)
        expect(h.client.validateCompatibility).toHaveBeenCalledTimes(1)
    })

    it('labels operator facts as a what-if preview, never as server facts', async () => {
        const h = harness()
        const service = new TemplateService.live()

        const detail = await h.run(
            service.detail({
                params: { templateId },
                body: { target: { architecture: 'arm64' } },
            })
        )

        expect(detail.compatibilitySource).toBe('operator-what-if')
        expect(detail.installCompatibility).toEqual(compatibility)
        expect(h.client.validateCompatibility).toHaveBeenCalledTimes(2)
        expect(h.client.validateCompatibility).toHaveBeenCalledWith({
            templateId,
        })
        expect(h.client.validateCompatibility).toHaveBeenCalledWith({
            templateId,
            target: { architecture: 'arm64' },
        })
    })

    it('degrades a failed source to a section name and never copies the error text', async () => {
        const h = harness(
            fakeClient({
                listInstallations: vi.fn(() =>
                    Effect.fail(new Error('proxy rejected cookie=super-secret'))
                ),
                validate: vi.fn(() =>
                    Effect.fail(new Error('upstream said token=super-secret'))
                ),
            })
        )
        const service = new TemplateService.live()

        const detail = await h.run(
            service.detail({
                params: { templateId },
                body: {},
            })
        )

        expect(detail.notChecked).toEqual(['installations', 'validation'])
        expect(detail.installations).toEqual([])
        expect(detail.validation).toBeNull()
        expect(detail.installCompatibility).toEqual(compatibility)
        // Redaction: the failure text (which can carry a credential) is logged,
        // never returned in the screen payload.
        expect(JSON.stringify(detail)).not.toContain('super-secret')
        expect(JSON.stringify(detail)).not.toContain('cookie')
    })

    it('composes the catalogue with the version registry in one read', async () => {
        const h = harness()
        const service = new TemplateService.live()

        const catalogue = await h.run(
            service.catalogue({ query: { limit: 20, offset: 0 } })
        )

        expect(catalogue.data).toEqual([row])
        expect(catalogue.latestVersions).toEqual(migrations.latestVersions)
        expect(catalogue.notChecked).toEqual([])
        expect(h.client.list).toHaveBeenCalledTimes(1)
        expect(h.client.listVersionMigrations).toHaveBeenCalledTimes(1)
    })
})
