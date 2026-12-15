import { gunzipSync } from 'node:zlib'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    ProjectReadsPort,
    RuntimeReadsPort,
} from '@/clients/service-clients.clients.port'
import { ScreenReadService } from '@/shared/screen-read/services/screen-read.service'

import { DiagnosticsClientsPort } from '../diagnostics.ports'
import {
    DiagnosticBundleRepository,
    type CreateDiagnosticBundle,
    type DiagnosticBundleRecord,
    type RecordDiagnosticUpload,
} from '../repositories/diagnostic-bundle.repository'

import { readDiagnosticArchive } from './archive'
import {
    DiagnosticsServiceImpl,
    type DiagnosticsServiceDeps,
    type SectionCollector,
} from './diagnostics.service'
import { redactConfigEntries } from './redaction'

const ACTOR = { id: 'user-1', label: 'Ada Operator' }
const NOW = new Date('2026-12-13T10:00:00.000Z')
const BUNDLE_ID = '11111111-1111-4111-8111-111111111111'

function collector(data: unknown): SectionCollector {
    return () => Effect.succeed(data)
}

const allCollectors = (
    overrides: Partial<Record<string, SectionCollector>> = {}
): DiagnosticsServiceDeps['collectors'] => ({
    versions: collector({
        service: 'bff',
        contractVersion: '1',
        buildVersion: '0',
        protocolVersion: 1,
        nodeVersion: 'v22.0.0',
        startedAt: '2026-12-13T09:00:00.000Z',
        generatedAt: NOW.toISOString(),
    }),
    inventory: collector({
        nodes: [{ id: 'node-1', name: 'node-a', status: 'active' }],
        services: [],
        nodeCount: 1,
        serviceCount: 0,
    }),
    'recent-errors': collector({
        windowMinutes: 1440,
        truncated: false,
        errors: [],
    }),
    health: collector({ services: [] }),
    config: collector({ entries: [], redactedCount: 0 }),
    deployments: collector({ deployments: [] }),
    activity: collector({ events: [] }),
    ...overrides,
})

type FakeRepo = {
    readonly records: DiagnosticBundleRecord[]
    readonly created: CreateDiagnosticBundle[]
    readonly uploads: RecordDiagnosticUpload[]
    readonly seedReady: (archive: Buffer) => DiagnosticBundleRecord
}

function fakeRepository(): FakeRepo {
    const records: DiagnosticBundleRecord[] = []
    const created: CreateDiagnosticBundle[] = []
    const uploads: RecordDiagnosticUpload[] = []
    let sequence = 0
    const nextId = () =>
        `00000000-0000-4000-8000-${String(++sequence).padStart(12, '0')}`

    const shape = {
        createBundle: (input: CreateDiagnosticBundle) =>
            Effect.sync(() => {
                created.push(input)
                const record: DiagnosticBundleRecord = {
                    bundle: {
                        id: nextId(),
                        supportReference: input.supportReference,
                        schemaVersion: input.schemaVersion,
                        status: input.status,
                        createdBy: input.createdBy,
                        createdByLabel: input.createdByLabel,
                        manifest: input.manifest,
                        sections: [...input.sections],
                        archive: input.archive,
                        archiveFilename: input.archiveFilename,
                        contentType: 'application/gzip',
                        sizeBytes: input.sizeBytes,
                        sha256: input.sha256,
                        uploadDestination: 'none',
                        uploadStatus: 'not_attempted',
                        uploadDetail: null,
                        uploadedAt: null,
                        error: input.error,
                        createdAt: NOW,
                    },
                    lastAttemptedAt: null,
                }
                records.push(record)
                return record
            }),
        listBundles: () => Effect.succeed([...records].reverse()),
        findBundle: (id: string) =>
            Effect.succeed(records.find((r) => r.bundle.id === id) ?? null),
        findBySupportReference: (reference: string) =>
            Effect.succeed(
                records.find((r) => r.bundle.supportReference === reference) ??
                    null
            ),
        recordUpload: (input: RecordDiagnosticUpload) =>
            Effect.sync(() => {
                uploads.push(input)
                const record = records.find(
                    (r) => r.bundle.id === input.bundleId
                )
                if (record === undefined) return null
                record.bundle.uploadDestination = input.destination
                record.bundle.uploadStatus = input.status
                record.bundle.uploadDetail = input.detail
                if (input.uploadedAt !== null) {
                    record.bundle.uploadedAt = input.uploadedAt
                }
                const index = records.indexOf(record)
                if (index >= 0) {
                    records[index] = {
                        bundle: record.bundle,
                        lastAttemptedAt: input.attemptedAt,
                    }
                }
                return record.bundle
            }),
        listRecentDeployments: () => Effect.succeed([]),
        listRecentActivity: () => Effect.succeed([]),
    }

    const seedReady = (archive: Buffer): DiagnosticBundleRecord => {
        const record: DiagnosticBundleRecord = {
            bundle: {
                id: BUNDLE_ID,
                supportReference: 'SUP-TESTREF1',
                schemaVersion: 1,
                status: 'ready',
                createdBy: ACTOR.id,
                createdByLabel: ACTOR.label,
                manifest: {
                    supportReference: 'SUP-TESTREF1',
                    createdAt: NOW.toISOString(),
                    files: [],
                    totalBytes: archive.length,
                },
                sections: [],
                archive,
                archiveFilename: 'diagnostics-SUP-TESTREF1.tar.gz',
                contentType: 'application/gzip',
                sizeBytes: archive.length,
                sha256: 'abc123',
                uploadDestination: 'none',
                uploadStatus: 'not_attempted',
                uploadDetail: null,
                uploadedAt: null,
                error: null,
                createdAt: NOW,
            },
            lastAttemptedAt: null,
        }
        records.push(record)
        return record
    }
    return { ...shape, records, created, uploads, seedReady }
}

function run<A, E, R>(
    _impl: DiagnosticsServiceImpl,
    effect: Effect.Effect<A, E, R>,
    repo: FakeRepo
): Promise<A> {
    // The fake repo and dummy ports do no I/O, so the tags only need to be
    // satisfied for the type, not called (the backups spec's pattern).
    const erased = effect as unknown as Effect.Effect<A, E>
    const provided = erased.pipe(
        Effect.provideService(
            DiagnosticBundleRepository,
            repo as unknown as never
        ),
        Effect.provideService(DatabasePort, {} as never),
        Effect.provideService(ScreenReadService, {} as never),
        Effect.provideService(DiagnosticsClientsPort, {
            effectFor: vi.fn(),
        } as never),
        Effect.provideService(ProjectReadsPort, {} as never),
        Effect.provideService(RuntimeReadsPort, {} as never)
    )
    return Effect.runPromise(provided)
}

const collectInput = {
    errorLimit: 100,
    deploymentLimit: 20,
    activityLimit: 20,
}

function makeImpl(deps: DiagnosticsServiceDeps) {
    return new DiagnosticsServiceImpl({
        now: () => NOW,
        env: {},
        ...deps,
    })
}

describe('diagnostics collection', () => {
    it('keeps sentinel secrets out of the bundle JSON and the sealed archive', async () => {
        const cfgSentinel = 'SENTINEL-CFG-9f3a'
        const urlSentinel = 'SENTINEL-URL-9f3a'
        const errSentinel = 'SENTINEL-ERR-9f3a'
        const authSentinel = 'SENTINEL-AUTH-9f3a'
        const repo = fakeRepository()
        const impl = makeImpl({
            collectors: allCollectors({
                config: collector(
                    redactConfigEntries([
                        {
                            key: 'AWS_SECRET_ACCESS_KEY',
                            value: cfgSentinel,
                            source: 'process-env',
                        },
                        {
                            key: 'DATABASE_URL',
                            value: `postgres://deployer:${urlSentinel}@db.internal/deployer`,
                            source: 'process-env',
                        },
                    ])
                ),
                'recent-errors': collector({
                    windowMinutes: 1440,
                    truncated: false,
                    errors: [
                        {
                            occurredAt: NOW.toISOString(),
                            level: 'error',
                            serviceId: null,
                            serviceName: null,
                            containerName: 'api-1',
                            stream: 'stderr',
                            message: `failed password=${errSentinel} Authorization: Bearer ${authSentinel}`,
                        },
                    ],
                }),
            }),
        })

        const result = await run(impl, impl.collect(collectInput, ACTOR), repo)

        const bundleJson = JSON.stringify(result)
        for (const sentinel of [
            cfgSentinel,
            urlSentinel,
            errSentinel,
            authSentinel,
        ]) {
            expect(bundleJson).not.toContain(sentinel)
        }
        expect(result.bundle.config?.entries.map((e) => e.key)).toEqual([
            'AWS_SECRET_ACCESS_KEY',
            'DATABASE_URL',
        ])
        expect(result.bundle.config?.entries[0]?.value).toBeNull()
        expect(
            result.bundle.sections.every((s) => s.status === 'collected')
        ).toBe(true)

        const archive = repo.created[0]?.archive
        expect(archive).not.toBeNull()
        if (archive === null || archive === undefined) {
            throw new Error('expected a created archive')
        }
        const tarText = gunzipSync(archive).toString('utf8')
        for (const sentinel of [
            cfgSentinel,
            urlSentinel,
            errSentinel,
            authSentinel,
        ]) {
            expect(tarText).not.toContain(sentinel)
        }
        const files = readDiagnosticArchive(archive)
        expect(files.get('sections/config.json')?.toString('utf8')).toContain(
            'AWS_SECRET_ACCESS_KEY'
        )
    })

    it('marks a throwing collector unavailable and still seals the bundle', async () => {
        const repo = fakeRepository()
        const impl = makeImpl({
            collectors: allCollectors({
                health: () => Effect.fail(new Error('probe exploded')),
            }),
        })

        const result = await run(impl, impl.collect(collectInput, ACTOR), repo)

        const health = result.bundle.sections.find((s) => s.id === 'health')
        expect(health).toMatchObject({ status: 'unavailable' })
        expect(health?.reason).toContain('probe exploded')
        expect(result.bundle.health).toBeNull()
        expect(result.summary.status).toBe('ready')
        expect(result.bundle.versions).not.toBeNull()
        expect(
            result.bundle.sections
                .filter((s) => s.id !== 'health')
                .every((s) => s.status === 'collected')
        ).toBe(true)
    })

    it('marks excluded sections skipped with payloads null', async () => {
        const repo = fakeRepository()
        const impl = makeImpl({ collectors: allCollectors() })

        const result = await run(
            impl,
            impl.collect({ ...collectInput, sections: ['versions'] }, ACTOR),
            repo
        )

        const skipped = result.bundle.sections.filter(
            (s) => s.id !== 'versions'
        )
        expect(skipped.every((s) => s.status === 'skipped')).toBe(true)
        expect(skipped.every((s) => s.reason === 'not requested')).toBe(true)
        expect(result.bundle.inventory).toBeNull()
        expect(result.bundle.versions).not.toBeNull()
    })

    it('records the support reference format and the collecting actor', async () => {
        const repo = fakeRepository()
        const impl = makeImpl({
            collectors: allCollectors(),
            randomBytes: (size) =>
                Buffer.from(Array.from({ length: size }, (_, i) => i)),
        })

        const result = await run(impl, impl.collect(collectInput, ACTOR), repo)

        expect(result.bundle.supportReference).toBe('SUP-23456789')
        expect(result.bundle.supportReference).toMatch(
            /^SUP-[2-9A-HJ-NP-Z]{8}$/
        )
        expect(result.bundle.createdBy).toBe(ACTOR.id)
        expect(result.bundle.createdByLabel).toBe(ACTOR.label)
        expect(result.summary.createdBy).toBe(ACTOR.id)
        expect(repo.created[0]?.createdBy).toBe(ACTOR.id)
    })

    it('reads a collected bundle back and downloads its archive bytes', async () => {
        const repo = fakeRepository()
        const impl = makeImpl({ collectors: allCollectors() })
        const collected = await run(
            impl,
            impl.collect(collectInput, ACTOR),
            repo
        )

        const got = await run(impl, impl.get(collected.summary.id), repo)
        expect(got.bundle.supportReference).toBe(
            collected.bundle.supportReference
        )
        expect(got.bundle.versions?.service).toBe('bff')

        const download = await run(
            impl,
            impl.download(collected.summary.id),
            repo
        )
        expect(download.filename).toBe(
            `diagnostics-${collected.bundle.supportReference}.tar.gz`
        )
        const createdArchive = repo.created[0]?.archive
        if (createdArchive === null || createdArchive === undefined) {
            throw new Error('expected a created archive')
        }
        expect(
            Buffer.from(download.content, 'base64').equals(createdArchive)
        ).toBe(true)
    })
})

describe('diagnostics upload', () => {
    it('webhook unset: not_configured, ledgered, no fetch', async () => {
        const repo = fakeRepository()
        repo.seedReady(Buffer.from('archive-bytes'))
        const fetchFn = vi.fn(() => Promise.resolve({ ok: true, status: 200 }))
        const impl = makeImpl({
            env: {},
            fetchFn: fetchFn as unknown as typeof fetch,
        })

        const result = await run(
            impl,
            impl.upload(BUNDLE_ID, 'webhook', ACTOR),
            repo
        )

        expect(result.status).toBe('not_configured')
        expect(result.detail).toBe('DIAGNOSTICS_WEBHOOK_URL is not set')
        expect(fetchFn).not.toHaveBeenCalled()
        expect(repo.uploads).toHaveLength(1)
        expect(repo.uploads[0]).toMatchObject({
            destination: 'webhook',
            status: 'not_configured',
            actorId: ACTOR.id,
        })
        expect(result.bundle.upload.status).toBe('not_configured')
        expect(result.bundle.upload.attemptedAt).toBe(NOW.toISOString())
    })

    it('webhook 200 uploads; webhook 500 fails; both are ledgered', async () => {
        const okRepo = fakeRepository()
        okRepo.seedReady(Buffer.from('archive-bytes'))
        const okFetch = vi.fn((url: string, init: RequestInit) => {
            expect(url).toBe('https://hooks.example/diag')
            expect(init.method).toBe('POST')
            const headers = init.headers as Record<string, string>
            expect(headers['content-type']).toBe('application/gzip')
            expect(headers['x-diagnostic-support-reference']).toBe(
                'SUP-TESTREF1'
            )
            expect(headers['x-diagnostic-schema-version']).toBe('1')
            expect(headers.authorization).toBe('Bearer SENTINEL-AUTH')
            return Promise.resolve({ ok: true, status: 200 })
        })
        const okImpl = makeImpl({
            env: {
                DIAGNOSTICS_WEBHOOK_URL: 'https://hooks.example/diag',
                DIAGNOSTICS_WEBHOOK_AUTH: 'Bearer SENTINEL-AUTH',
            },
            fetchFn: okFetch as unknown as typeof fetch,
        })
        const uploaded = await run(
            okImpl,
            okImpl.upload(BUNDLE_ID, 'webhook', ACTOR),
            okRepo
        )
        expect(uploaded.status).toBe('uploaded')
        expect(JSON.stringify(uploaded)).not.toContain('SENTINEL-AUTH')
        expect(okRepo.uploads[0]?.status).toBe('uploaded')

        const failRepo = fakeRepository()
        failRepo.seedReady(Buffer.from('archive-bytes'))
        const failImpl = makeImpl({
            env: { DIAGNOSTICS_WEBHOOK_URL: 'https://hooks.example/diag' },
            fetchFn: (() =>
                Promise.resolve({
                    ok: false,
                    status: 500,
                })) as unknown as typeof fetch,
        })
        const failed = await run(
            failImpl,
            failImpl.upload(BUNDLE_ID, 'webhook', ACTOR),
            failRepo
        )
        expect(failed.status).toBe('failed')
        expect(failed.detail).toBe('webhook answered HTTP 500')
        expect(failRepo.uploads[0]?.status).toBe('failed')
    })

    it('s3 env missing: not_configured names the missing variables, no fetch', async () => {
        const repo = fakeRepository()
        repo.seedReady(Buffer.from('archive-bytes'))
        const fetchFn = vi.fn(() => Promise.resolve({ ok: true, status: 200 }))
        const impl = makeImpl({
            env: {},
            fetchFn: fetchFn as unknown as typeof fetch,
        })

        const result = await run(
            impl,
            impl.upload(BUNDLE_ID, 's3', ACTOR),
            repo
        )

        expect(result.status).toBe('not_configured')
        expect(result.detail).toContain('DIAGNOSTICS_S3_BUCKET')
        expect(result.detail).toContain('DIAGNOSTICS_S3_ACCESS_KEY_ID')
        expect(result.detail).toContain('DIAGNOSTICS_S3_SECRET_ACCESS_KEY')
        expect(fetchFn).not.toHaveBeenCalled()
        expect(repo.uploads[0]?.status).toBe('not_configured')
    })

    it('s3 PUTs with a SigV4 authorization header over fake credentials', async () => {
        const repo = fakeRepository()
        repo.seedReady(Buffer.from('archive-bytes'))
        const calls: { url: string; init: RequestInit }[] = []
        const fetchFn = vi.fn((url: string, init: RequestInit) => {
            calls.push({ url, init })
            return Promise.resolve({ ok: true, status: 200 })
        })
        const impl = makeImpl({
            env: {
                DIAGNOSTICS_S3_BUCKET: 'diag-bucket',
                DIAGNOSTICS_S3_ACCESS_KEY_ID: 'FAKEACCESSKEY',
                DIAGNOSTICS_S3_SECRET_ACCESS_KEY: 'FAKESECRET',
            },
            fetchFn: fetchFn as unknown as typeof fetch,
        })

        const result = await run(
            impl,
            impl.upload(BUNDLE_ID, 's3', ACTOR),
            repo
        )

        expect(result.status).toBe('uploaded')
        expect(calls).toHaveLength(1)
        expect(calls[0]?.url).toBe(
            'https://diag-bucket.s3.us-east-1.amazonaws.com/diagnostics/SUP-TESTREF1.tar.gz'
        )
        expect(calls[0]?.init.method).toBe('PUT')
        const headers = calls[0]?.init.headers as Record<string, string>
        expect(headers.authorization).toMatch(
            /^AWS4-HMAC-SHA256 Credential=FAKEACCESSKEY\/\d{8}\/us-east-1\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/
        )
        expect(headers['x-amz-content-sha256']).toMatch(/^[0-9a-f]{64}$/)
        expect(JSON.stringify(result)).not.toContain('FAKESECRET')
    })
})
