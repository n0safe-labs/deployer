import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { DeploymentTemplate } from '@deployer/contracts-entities'
import {
    templateConfigViewOf,
    templateCreatesOf,
    templateParametersOf,
    templateVersionDescriptorOf,
} from '@deployer/project-contracts/modules/template/index'
import type { TemplateRegistryManifestImportInput } from '@deployer/project-contracts/modules/template/index'

import { TemplateClientsPort } from '../template.clients.port'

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

/** The same key at a later version: the catalogue stores one row per version. */
const rowV11: DeploymentTemplate = {
    ...row,
    id: '44444444-4444-4444-8444-444444444444',
    version: '1.1.0',
    updatedAt: new Date('2026-12-08T00:00:01.000Z'),
}

const rowV2: DeploymentTemplate = {
    ...row,
    id: '55555555-5555-4555-8555-555555555555',
    version: '2.0.0',
    updatedAt: new Date('2026-12-08T00:00:02.000Z'),
}

/** A second key: `data` carries one row per key, not one row per page. */
const databaseRow: DeploymentTemplate = {
    ...row,
    id: '66666666-6666-4666-8666-666666666666',
    key: 'postgres',
    name: 'PostgreSQL',
    version: '16.0.0',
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

/** What `template.versionView` answers: the timeline, the deltas and the form. */
const versionViewPayload = {
    versions: [
        templateVersionDescriptorOf(rowV2),
        templateVersionDescriptorOf(row),
    ],
    manifests: [
        {
            id: 'n8n-1.0.0-to-2.0.0',
            kind: 'app' as const,
            fromVersion: '1.0.0',
            toVersion: '2.0.0',
            title: 'n8n 2.0.0',
            changelog: null,
            breaking: true,
            changes: [],
            migrations: [],
        },
    ],
    config: {
        groups: [],
        defaults: { N8N_MARKER: 'from-version-view' },
        required: [],
        generated: [],
        editable: [],
    },
}

/** The owner's verification record for `row`'s version (`runVerification`). */
const verificationRecord = {
    templateId,
    key: 'n8n',
    version: '1.0.0',
    status: 'passed',
    checkedAt: '2026-12-08T00:00:00.000Z',
    checkedBy: null,
    evidence: {
        mode: 'install-shape',
        resources: [],
        assertions: [],
        failures: [],
    },
}

/** The latest summary `getVerification` answers for `row`'s version. */
const verificationSummary = {
    state: 'verified',
    version: '1.0.0',
    checkedAt: '2026-12-08T00:00:00.000Z',
    evidence: null,
}

/** The unverified summary the detail read degrades to. */
const unverifiedSummary = {
    state: 'unverified',
    version: null,
    checkedAt: null,
    evidence: null,
}

/** One owner-side browse page: a single card (the owner already filtered). */
const browseOutput = {
    items: [{ templateId, key: 'n8n', name: 'n8n' }],
    total: 1,
    page: 1,
    pageSize: 20,
    totalPages: 1,
    facets: { categories: [], providers: [], runtimes: [], kinds: [] },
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
        versionView: vi.fn(() => Effect.succeed(versionViewPayload)),
        getVerification: vi.fn(() => Effect.succeed(verificationSummary)),
        browseCatalogue: vi.fn(() => Effect.succeed(browseOutput)),
        validateParameters: vi.fn(() =>
            Effect.succeed({
                normalizedValues: {},
                parameters: [],
                fieldErrors: [],
            })
        ),
        runVerification: vi.fn(() => Effect.succeed(verificationRecord)),
        list: vi.fn(() => Effect.succeed({ data: [row], meta: {} })),
        importRegistryManifest: vi.fn(() => Effect.succeed({})),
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

describe('BFF template screens', () => {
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
        // The version section is the owner's answer, not a re-derivation.
        expect(detail.versions).toEqual(versionViewPayload.versions)
        expect(detail.versionManifests).toEqual(versionViewPayload.manifests)
        expect(detail.config).toEqual(versionViewPayload.config)
        expect(detail.validation).toEqual(validation)
        expect(detail.installCompatibility).toEqual(compatibility)
        expect(detail.compatibility).toEqual(compatibility)
        expect(detail.compatibilitySource).toBe('none')
        expect(detail.parameters).toEqual(templateParametersOf(row))
        expect(detail.creates).toEqual(templateCreatesOf(row))
        expect(detail.verification).toEqual(verificationSummary)
        expect(detail.notChecked).toEqual([])

        expect(h.client.findById).toHaveBeenCalledTimes(1)
        expect(h.client.listInstallations).toHaveBeenCalledTimes(1)
        expect(h.client.listVersionMigrations).toHaveBeenCalledTimes(1)
        expect(h.client.validate).toHaveBeenCalledTimes(1)
        expect(h.client.validateCompatibility).toHaveBeenCalledTimes(1)
        expect(h.client.versionView).toHaveBeenCalledTimes(1)
        expect(h.client.versionView).toHaveBeenCalledWith({
            params: { id: templateId },
        })
        expect(h.client.getVerification).toHaveBeenCalledTimes(1)
        expect(h.client.getVerification).toHaveBeenCalledWith({
            templateId,
            version: row.version,
        })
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

    it('falls back to the stored row when the version timeline cannot be read', async () => {
        const h = harness(
            fakeClient({
                versionView: vi.fn(() =>
                    Effect.fail(
                        new Error('version view failed token=super-secret')
                    )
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

        // The row's own facts are a valid one-entry timeline and the install form
        // keeps rendering: a dead timeline read never blanks the versions panel.
        expect(detail.versions).toEqual([templateVersionDescriptorOf(row)])
        expect(detail.versionManifests).toEqual([])
        expect(detail.config).toEqual(templateConfigViewOf(row))
        expect(detail.notChecked).toEqual(['versions'])
        expect(JSON.stringify(detail)).not.toContain('super-secret')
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

    it('groups one key’s rows into one card and keeps the whole timeline', async () => {
        const h = harness(
            fakeClient({
                list: vi.fn(() =>
                    Effect.succeed({
                        // Deliberately out of semver order: the page sorts by
                        // `updatedAt`, not by the version the card shows.
                        data: [rowV11, databaseRow, row, rowV2],
                        meta: {},
                    })
                ),
            })
        )
        const service = new TemplateService.live()

        const catalogue = await h.run(
            service.catalogue({ query: { limit: 250, offset: 0 } })
        )

        // One row per key, in first-seen key order.
        expect(catalogue.data.map((template) => template.key)).toEqual([
            'n8n',
            'postgres',
        ])
        // The card is the newest row, not the first one the page listed.
        expect(catalogue.data[0]?.id).toBe(rowV2.id)

        const entries = new Map(
            catalogue.entries.map((entry) => [entry.key, entry] as const)
        )
        expect(entries.size).toBe(catalogue.data.length)

        const n8n = entries.get('n8n')
        expect(n8n?.templateId).toBe(rowV2.id)
        expect(n8n?.latestVersion).toBe('2.0.0')
        expect(n8n?.versions.map((version) => version.version)).toEqual([
            '2.0.0',
            '1.1.0',
            '1.0.0',
        ])
        expect(entries.get('postgres')?.versions).toHaveLength(1)

        expect(h.client.list).toHaveBeenCalledTimes(1)
        expect(h.client.listVersionMigrations).toHaveBeenCalledTimes(1)
    })

    it('forwards the registry manifest import to the owner unchanged', async () => {
        const imported = {
            sourceId: 'acme',
            trust: 'trusted' as const,
            templates: 1,
            versions: 1,
            inserted: 1,
            updated: 0,
        }
        const h = harness(
            fakeClient({
                importRegistryManifest: vi.fn(() => Effect.succeed(imported)),
            })
        )
        const service = new TemplateService.live()

        const input: TemplateRegistryManifestImportInput = {
            manifest: {
                apiVersion: 'deployer.template-registry/v1',
                kind: 'TemplateRegistry',
                source: {
                    id: 'acme',
                    name: 'Acme registry',
                    url: null,
                    trust: 'trusted',
                },
                templates: [
                    {
                        key: 'n8n',
                        name: 'n8n',
                        kind: 'app',
                        versions: [
                            {
                                version: '1.0.0',
                                config: {
                                    image: 'example/app:1',
                                    command: [],
                                    args: [],
                                    env: {},
                                    generatedSecrets: {},
                                    mounts: [],
                                },
                            },
                        ],
                    },
                ],
            },
            allowUntrusted: false,
        }

        const result = await h.run(service.importRegistryManifest(input))

        expect(result).toEqual(imported)
        expect(h.client.importRegistryManifest).toHaveBeenCalledTimes(1)
        expect(h.client.importRegistryManifest).toHaveBeenCalledWith(input)
    })

    it('forwards marketplace browse verbatim and returns the owner page unchanged', async () => {
        // A 2-item fixture page on the owner side, of which the owner itself
        // returns 1 item: the edge must not filter, sort or re-page it.
        const ownerPage = {
            ...browseOutput,
            items: browseOutput.items.slice(0, 1),
            total: 1,
        }
        const h = harness(
            fakeClient({
                browseCatalogue: vi.fn(() => Effect.succeed(ownerPage)),
            })
        )
        const service = new TemplateService.live()

        const input = {
            query: { q: 'n8', sort: 'name' as const, page: 1 },
        }
        const result = await h.run(service.browseCatalogue(input))

        // Exact input object (q/sort/page included) reaches the owner, and
        // the owner's one-item page comes back untouched.
        expect(h.client.browseCatalogue).toHaveBeenCalledTimes(1)
        expect(h.client.browseCatalogue).toHaveBeenCalledWith(input)
        expect(result).toEqual(ownerPage)
    })

    it('strips secret and generated values from validated parameters', async () => {
        const ownerResult = {
            valid: false,
            normalizedValues: {
                NAME: 'n8n',
                API_KEY: 'entered-secret',
                GENERATED_TOKEN: 'generated-secret',
                PLAIN: 'keep',
            },
            parameters: [
                { key: 'NAME', secret: false, generated: false },
                { key: 'API_KEY', secret: true, generated: false },
                { key: 'GENERATED_TOKEN', secret: false, generated: true },
                { key: 'PLAIN', secret: false, generated: false },
            ],
            fieldErrors: [
                {
                    field: 'API_KEY',
                    code: 'required',
                    message: 'API key is required',
                },
                {
                    field: 'NAME',
                    code: 'too_short',
                    message: 'Name is too short',
                },
            ],
        }
        const h = harness(
            fakeClient({
                validateParameters: vi.fn(() => Effect.succeed(ownerResult)),
            })
        )
        const service = new TemplateService.live()

        const input = {
            templateId,
            version: '1.0.0',
            values: { API_KEY: 'entered-secret' },
        }
        const result = await h.run(service.validateParameters(input))

        expect(h.client.validateParameters).toHaveBeenCalledTimes(1)
        expect(h.client.validateParameters).toHaveBeenCalledWith(input)
        // Defense in depth: even though the (stubbed) owner returned them,
        // secret/generated values never reach the browser.
        expect(result.normalizedValues).toEqual({
            NAME: 'n8n',
            PLAIN: 'keep',
        })
        expect(JSON.stringify(result)).not.toContain('entered-secret')
        expect(JSON.stringify(result)).not.toContain('generated-secret')
        // Field errors for secret fields are retained: they name the problem
        // without carrying the value.
        expect(result.fieldErrors).toEqual(ownerResult.fieldErrors)
    })

    it('includes parameters and creates derived from the stored row', async () => {
        const rowWithParams: DeploymentTemplate = {
            ...row,
            config: {
                ...row.config,
                env: { N8N_MARKER: 'demo', API_KEY: '' },
                generatedSecrets: { DB_PASSWORD: 'password' },
            },
        }
        const h = harness(
            fakeClient({
                findById: vi.fn(() => Effect.succeed(rowWithParams)),
            })
        )
        const service = new TemplateService.live()

        const detail = await h.run(
            service.detail({ params: { templateId }, body: {} })
        )

        expect(detail.parameters).toEqual(templateParametersOf(rowWithParams))
        expect(detail.creates).toEqual(templateCreatesOf(rowWithParams))
        expect(detail.verification).toEqual(verificationSummary)
        expect(detail.notChecked).toEqual([])
    })

    it('degrades a failed verification read to the unverified summary', async () => {
        const h = harness(
            fakeClient({
                getVerification: vi.fn(() =>
                    Effect.fail(
                        new Error('verification down token=super-secret')
                    )
                ),
            })
        )
        const service = new TemplateService.live()

        const detail = await h.run(
            service.detail({ params: { templateId }, body: {} })
        )

        expect(detail.verification).toEqual(unverifiedSummary)
        expect(detail.notChecked).toEqual(['verification'])
        // The rest of the screen is intact, and the failure text never leaks.
        expect(detail.template).toEqual(row)
        expect(detail.installations).toHaveLength(1)
        expect(detail.validation).toEqual(validation)
        expect(detail.compatibility).toEqual(compatibility)
        expect(JSON.stringify(detail)).not.toContain('super-secret')
    })

    it('forwards a verification run to the owner unchanged', async () => {
        const h = harness()
        const service = new TemplateService.live()

        const input = {
            templateId,
            version: '1.0.0',
            mode: 'install-shape' as const,
        }
        const result = await h.run(service.runVerification(input))

        expect(result).toEqual(verificationRecord)
        expect(h.client.runVerification).toHaveBeenCalledTimes(1)
        expect(h.client.runVerification).toHaveBeenCalledWith(input)
    })
})
