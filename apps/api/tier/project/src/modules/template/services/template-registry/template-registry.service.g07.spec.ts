import { generateKeyPairSync } from 'node:crypto'

import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type {
    TemplateRegistryManifest,
    TemplateRegistrySourceRecord,
} from '@deployer/project-contracts/modules/template/index'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { TemplateStore } from '../../repositories/template.repository'
import {
    TemplateDependencyUnavailable,
    TemplateSignatureInvalid,
} from '../../template.errors'

import { TemplateRegistryService } from './template-registry.service'

const now = '2026-12-08T00:00:00.000Z'
const SIGNING_KEY_ENV = 'TEMPLATE_REGISTRY_SIGNING_KEY'

const manifest: TemplateRegistryManifest = {
    apiVersion: 'deployer.template-registry/v1',
    kind: 'TemplateRegistry',
    source: {
        id: 'acme',
        name: 'Acme templates',
        url: 'https://templates.acme.dev/registry.json',
        trust: 'trusted',
    },
    templates: [
        {
            key: 'n8n',
            name: 'n8n',
            description: 'Workflow automation',
            kind: 'app',
            scope: 'global',
            status: 'active',
            isSystem: false,
            metadata: {},
            versions: [
                {
                    version: '1.0.0',
                    config: {
                        image: 'n8nio/n8n:1.0.0',
                        port: 5678,
                        command: [],
                        args: [],
                        env: {},
                        generatedSecrets: {},
                        mounts: [],
                    },
                    releasedAt: null,
                    changelog: null,
                    breaking: false,
                    deprecated: false,
                    installable: true,
                },
            ],
        },
    ],
}

function sourceRecord(
    overrides: Partial<TemplateRegistrySourceRecord> = {}
): TemplateRegistrySourceRecord {
    return {
        id: 'acme',
        name: 'Acme templates',
        url: 'https://templates.acme.dev/registry.json',
        trust: 'trusted',
        publicKey: null,
        keyFingerprint: null,
        lastSyncedAt: null,
        lastSyncStatus: null,
        lastSyncError: null,
        createdBy: 'operator-1',
        createdAt: now,
        updatedAt: now,
        ...overrides,
    }
}

function harness(initial: Partial<TemplateRegistrySourceRecord> | null = {}) {
    let source: TemplateRegistrySourceRecord | null =
        initial === null ? null : sourceRecord(initial)
    const events: Record<string, unknown>[] = []
    const store = {
        listRegistryRows: vi.fn(() => Effect.succeed([])),
        findVersionsByKeys: vi.fn(() => Effect.succeed([])),
        upsertRegistryVersions: vi.fn(() =>
            Effect.succeed({ inserted: 1, updated: 0 })
        ),
        listRegistrySources: vi.fn(() =>
            Effect.succeed(source === null ? [] : [source])
        ),
        findRegistrySourceById: vi.fn(() => Effect.succeed(source ?? null)),
        createRegistrySource: vi.fn((input: TemplateRegistrySourceRecord) => {
            source = {
                ...sourceRecord(),
                ...input,
                createdAt: now,
                updatedAt: now,
            }
            return Effect.succeed(source)
        }),
        updateRegistrySource: vi.fn(
            (id: string, updates: Partial<TemplateRegistrySourceRecord>) => {
                if (source?.id !== id) return Effect.succeed(null)
                source = { ...source, ...updates, updatedAt: now }
                return Effect.succeed(source)
            }
        ),
        deleteRegistrySource: vi.fn((id: string) => {
            if (source?.id !== id) return Effect.succeed(false)
            source = null
            return Effect.succeed(true)
        }),
        recordRegistryEvent: vi.fn((input: Record<string, unknown>) => {
            const event = {
                id: `00000000-0000-4000-8000-${String(events.length + 1).padStart(12, '0')}`,
                sourceId: input.sourceId,
                action: input.action,
                status: input.status,
                manifestDigest: input.manifestDigest ?? null,
                signatureStatus: input.signatureStatus ?? null,
                signer: input.signer ?? null,
                error: input.error ?? null,
                evidence: input.evidence ?? null,
                actor: input.actor ?? null,
                createdAt: now,
            }
            events.push(input)
            return Effect.succeed(event)
        }),
        listRegistryEvents: vi.fn(() => Effect.succeed([])),
    }
    const run = <A, E>(
        effect: Effect.Effect<A, E, TemplateStore | DatabasePort>
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(TemplateStore, store as unknown as never),
                Effect.provideService(DatabasePort, { db: {} } as never)
            )
        )
    return { store, events, run }
}

describe('TemplateRegistryService trust/sync/publish/verify (G07-F5)', () => {
    let originalKey: string | undefined

    beforeEach(() => {
        originalKey = process.env[SIGNING_KEY_ENV]
        Reflect.deleteProperty(process.env, SIGNING_KEY_ENV)
        vi.clearAllMocks()
    })

    afterEach(() => {
        if (originalKey === undefined) {
            Reflect.deleteProperty(process.env, SIGNING_KEY_ENV)
        } else {
            process.env[SIGNING_KEY_ENV] = originalKey
        }
        vi.unstubAllGlobals()
    })

    it('creates, lists and deletes persisted registry sources', async () => {
        const h = harness(null)
        const service = new TemplateRegistryService.live()

        const created = await h.run(
            service.createSource(
                {
                    id: 'acme',
                    name: 'Acme templates',
                    url: 'https://templates.acme.dev/registry.json',
                    trust: 'trusted',
                },
                'operator-1'
            )
        )
        expect(created).toMatchObject({
            id: 'acme',
            name: 'Acme templates',
            trust: 'trusted',
            createdBy: 'operator-1',
        })
        expect(await h.run(service.listSources())).toEqual({
            sources: [expect.objectContaining({ id: 'acme' })],
        })
        expect(await h.run(service.deleteSource('acme'))).toEqual({
            success: true,
        })
    })

    it('refuses publish with a typed signing-key dependency and persists the refusal', async () => {
        const h = harness()
        const service = new TemplateRegistryService.live()

        await expect(
            h.run(
                service.publishManifest({ sourceId: 'acme', manifest }, 'op-1')
            )
        ).rejects.toBeInstanceOf(TemplateDependencyUnavailable)
        expect(h.events[0]).toMatchObject({
            action: 'publish',
            status: 'refused',
            signatureStatus: 'unavailable',
            evidence: { dependency: 'signing-key' },
            error: expect.stringContaining('signing-key'),
        })
    })

    it('signs with a real Ed25519 key and verifies valid and invalid signatures', async () => {
        const pair = generateKeyPairSync('ed25519')
        const privatePem = pair.privateKey.export({
            type: 'pkcs8',
            format: 'pem',
        })
        const publicBase64 = pair.publicKey
            .export({ type: 'spki', format: 'der' })
            .toString('base64')
        process.env[SIGNING_KEY_ENV] = privatePem
        const h = harness({ publicKey: publicBase64 })
        const service = new TemplateRegistryService.live()

        const published = await h.run(
            service.publishManifest({ sourceId: 'acme', manifest }, 'op-1')
        )
        expect(published.envelope.signature.algorithm).toBe('ed25519')
        expect(published.manifestDigest).toMatch(/^[0-9a-f]{64}$/)
        expect(published.event).toMatchObject({
            action: 'publish',
            status: 'succeeded',
            signatureStatus: 'valid',
        })

        const valid = await h.run(
            service.verifySignature(
                {
                    sourceId: 'acme',
                    manifest,
                    signature: published.envelope.signature,
                },
                'op-1'
            )
        )
        expect(valid).toMatchObject({
            valid: true,
            signatureStatus: 'valid',
            manifestDigest: published.manifestDigest,
        })

        const tampered: TemplateRegistryManifest = {
            ...manifest,
            templates: manifest.templates.map((template) => ({
                ...template,
                name: 'Tampered',
            })),
        }
        const invalid = await h.run(
            service.verifySignature(
                {
                    sourceId: 'acme',
                    manifest: tampered,
                    signature: published.envelope.signature,
                },
                'op-1'
            )
        )
        expect(invalid).toMatchObject({
            valid: false,
            signatureStatus: 'invalid',
        })
        expect(h.events.at(-1)).toMatchObject({
            action: 'verify',
            status: 'failed',
            signatureStatus: 'invalid',
        })
    })

    it('persists a missing signature verify result as missing (not valid)', async () => {
        const h = harness()
        const result = await h.run(
            new TemplateRegistryService.live().verifySignature(
                { sourceId: 'acme', manifest, signature: null },
                'op-1'
            )
        )
        expect(result).toMatchObject({
            valid: false,
            signatureStatus: 'missing',
        })
        expect(h.events[0]).toMatchObject({
            status: 'failed',
            signatureStatus: 'missing',
        })
    })

    it('refuses verify with typed verification-key dependency when no public key is configured', async () => {
        const h = harness()
        await expect(
            h.run(
                new TemplateRegistryService.live().verifySignature(
                    {
                        sourceId: 'acme',
                        manifest,
                        signature: {
                            algorithm: 'ed25519',
                            value: 'AAAA',
                        },
                    },
                    'op-1'
                )
            )
        ).rejects.toMatchObject({ dependency: 'verification-key' })
        expect(h.events[0]).toMatchObject({
            action: 'verify',
            status: 'refused',
            signatureStatus: 'unavailable',
        })
    })

    it('refuses sync with no URL as typed registry dependency and records the event', async () => {
        const h = harness({ url: null })
        await expect(
            h.run(
                new TemplateRegistryService.live().syncSource(
                    { sourceId: 'acme', allowUntrusted: false },
                    'op-1'
                )
            )
        ).rejects.toMatchObject({ dependency: 'registry' })
        expect(h.events[0]).toMatchObject({
            action: 'sync',
            status: 'refused',
            evidence: { dependency: 'registry' },
        })
        expect(h.store.updateRegistrySource).toHaveBeenCalledWith(
            'acme',
            expect.objectContaining({ lastSyncStatus: 'refused' })
        )
    })

    it('refuses an unreachable registry URL and records failed sync (no empty success)', async () => {
        const h = harness()
        vi.stubGlobal(
            'fetch',
            vi.fn(() => Promise.reject(new Error('network unreachable')))
        )
        await expect(
            h.run(
                new TemplateRegistryService.live().syncSource(
                    { sourceId: 'acme', allowUntrusted: false },
                    'op-1'
                )
            )
        ).rejects.toMatchObject({ dependency: 'registry' })
        expect(h.events[0]).toMatchObject({
            action: 'sync',
            status: 'failed',
        })
        expect(h.store.upsertRegistryVersions).not.toHaveBeenCalled()
    })

    it('syncs an unsigned manifest from a trusted source without a key and records success', async () => {
        const h = harness({ publicKey: null })
        vi.stubGlobal(
            'fetch',
            vi.fn(() =>
                Promise.resolve(
                    new Response(JSON.stringify(manifest), {
                        status: 200,
                        headers: { 'content-type': 'application/json' },
                    })
                )
            )
        )
        const result = await h.run(
            new TemplateRegistryService.live().syncSource(
                { sourceId: 'acme', allowUntrusted: false },
                'op-1'
            )
        )
        expect(result.event).toMatchObject({
            action: 'sync',
            status: 'succeeded',
            signatureStatus: 'missing',
        })
        expect(h.store.upsertRegistryVersions).toHaveBeenCalledTimes(1)
        expect(result.source.lastSyncStatus).toBe('succeeded')
    })

    it('refuses sync of an invalidly signed manifest and never imports rows', async () => {
        const pair = generateKeyPairSync('ed25519')
        const publicBase64 = pair.publicKey
            .export({ type: 'spki', format: 'der' })
            .toString('base64')
        const h = harness({ publicKey: publicBase64 })
        vi.stubGlobal(
            'fetch',
            vi.fn(() =>
                Promise.resolve(
                    new Response(
                        JSON.stringify({
                            manifest,
                            signature: {
                                algorithm: 'ed25519',
                                signer: 'ed25519:forged',
                                value: Buffer.from('forged').toString('base64'),
                            },
                        }),
                        {
                            status: 200,
                            headers: { 'content-type': 'application/json' },
                        }
                    )
                )
            )
        )
        await expect(
            h.run(
                new TemplateRegistryService.live().syncSource(
                    { sourceId: 'acme', allowUntrusted: false },
                    'op-1'
                )
            )
        ).rejects.toBeInstanceOf(TemplateSignatureInvalid)
        expect(h.store.upsertRegistryVersions).not.toHaveBeenCalled()
        expect(h.events[0]).toMatchObject({
            action: 'sync',
            status: 'failed',
            signatureStatus: 'invalid',
        })
    })
})
