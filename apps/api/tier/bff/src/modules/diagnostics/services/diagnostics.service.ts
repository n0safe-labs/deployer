import { createHash, createHmac, randomBytes } from 'node:crypto'

import { Context, Effect, Result } from 'effect'

import { BFF_CONTRACT_VERSION } from '@deployer/bff-contracts'
import type {
    DiagnosticBundle,
    DiagnosticBundleSummary,
    DiagnosticCollect,
    DiagnosticDownloadOutput,
    DiagnosticListOutput,
    DiagnosticSectionId,
    DiagnosticSectionSummary,
    DiagnosticUploadDestination,
    DiagnosticUploadResultOutput,
    DiagnosticManifest,
} from '@deployer/bff-contracts/modules/diagnostics'
import {
    DIAGNOSTIC_BUNDLE_SCHEMA_VERSION,
    diagnosticSectionIdSchema,
} from '@deployer/bff-contracts/modules/diagnostics'
import { PROTOCOL_VERSION } from '@deployer/configurator-protocol'
import { clusterContract } from '@deployer/fleet-contracts'
import { logsContract } from '@deployer/runtime-contracts/modules/logs'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { DEPLOYER_VERSION } from '@deployer/shared/core/utils/deployer-version/deployer-version'

import {
    ProjectReadsPort,
    RuntimeReadsPort,
} from '@/clients/service-clients.clients.port'

import { PlatformHealthServiceImpl } from '../../health/services/platform-health.service'
import { ScreenReadService } from '@/shared/screen-read/services/screen-read.service'
import { DiagnosticsClientsPort } from '../diagnostics.ports'
import {
    DiagnosticBundleRepository,
    type DiagnosticBundleRecord,
} from '../repositories/diagnostic-bundle.repository'

import { buildDiagnosticArchive, readDiagnosticArchive } from './archive'
import {
    DiagnosticBundleNotFoundError,
    DiagnosticBundleNotReadyError,
} from './diagnostics.errors'
import { redactConfigEntries, redactText } from './redaction'

/** The fixed collection order; also the order sections are stored and listed in. */
export const DIAGNOSTIC_SECTION_ORDER: readonly DiagnosticSectionId[] =
    diagnosticSectionIdSchema.options

/** When this process began serving; module load is the closest honest instant (mirrors system-info). */
const STARTED_AT = new Date().toISOString()

const RECENT_ERRORS_WINDOW_MINUTES = 1_440
const UPLOAD_TIMEOUT_MS = 15_000
/** Bounded so a reason sentence can never become the secret it was scrubbing. */
const SAFE_REASON_MAX_LENGTH = 300

export type DiagnosticActor = {
    readonly id: string
    readonly label: string | null
}

/** One section's outcome before assembly: data iff status is `collected`. */
export type SectionOutcome = {
    readonly id: DiagnosticSectionId
    readonly status: 'collected' | 'skipped' | 'unavailable'
    readonly reason: string | null
    readonly data: unknown
}

/** What a section collector is handed; the live collectors read the services from the Effect context. */
export type SectionCollectorInput = {
    readonly errorLimit: number
    readonly deploymentLimit: number
    readonly activityLimit: number
    readonly env: Readonly<Record<string, string | undefined>>
    readonly now: Date
}

/**
 * A section collector. The live ones need the module's Effect services; an
 * injected fake needs none, hence `never` requirements.
 */
export type SectionCollector = (
    input: SectionCollectorInput
) => Effect.Effect<unknown, unknown>

export type DiagnosticsServiceDeps = {
    /** Per-section collector overrides; absent sections use the live collectors. */
    readonly collectors?: Partial<Record<DiagnosticSectionId, SectionCollector>>
    /** Read at call time; defaults to `process.env`. */
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly fetchFn?: typeof fetch
    readonly now?: () => Date
    readonly randomBytes?: (size: number) => Buffer
}

type ServiceRequirements =
    | ScreenReadService
    | DiagnosticsClientsPort
    | DiagnosticBundleRepository
    | DatabasePort
    // `ScreenReadService`'s own reads yield these ports.
    | ProjectReadsPort
    | RuntimeReadsPort

/** `SUP-` plus 8 chars of a 32-char alphabet without 0/O/1/I, so the reference reads cleanly aloud. */
const SUPPORT_REFERENCE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'

export function generateSupportReference(
    random: (size: number) => Buffer = randomBytes
): string {
    const bytes = random(8)
    let reference = 'SUP-'
    for (let index = 0; index < 8; index += 1) {
        const byte = bytes[index] ?? 0
        reference += SUPPORT_REFERENCE_ALPHABET[byte & 31] ?? ''
    }
    return reference
}

/** One safe sentence out of any failure: public message first, then the message, always redacted. */
export function safeReason(error: unknown): string {
    let text = ''
    if (typeof error === 'object' && error !== null) {
        const publicMessage = (error as { readonly publicMessage?: unknown })
            .publicMessage
        if (typeof publicMessage === 'function') {
            const message: unknown = (publicMessage as () => unknown).call(
                error
            )
            if (typeof message === 'string') text = message
        }
        if (text === '') {
            const message = (error as { readonly message?: unknown }).message
            if (typeof message === 'string') text = message
        }
    }
    if (text === '' && error instanceof Error) text = error.message
    if (text === '') text = String(error)
    const scrubbed = redactText(text).trim()
    return (scrubbed === '' ? 'collection failed' : scrubbed).slice(
        0,
        SAFE_REASON_MAX_LENGTH
    )
}

/**
 * Defense in depth over whatever a collector returned: every string passes
 * `redactText`, and config entries are re-redacted entry by entry (a bare
 * secret value has no textual shape to scrub). The live collectors already
 * scrub their own reads; this makes the sealed bundle safe even if one does
 * not, because the bundle leaves the platform.
 */
export function scrubCollectedSection(
    id: DiagnosticSectionId,
    data: unknown
): unknown {
    const scrubStrings = (value: unknown): unknown => {
        if (typeof value === 'string') return redactText(value)
        if (Array.isArray(value)) return value.map(scrubStrings)
        if (typeof value === 'object' && value !== null) {
            return Object.fromEntries(
                Object.entries(value).map(([key, entry]) => [
                    key,
                    scrubStrings(entry),
                ])
            )
        }
        return value
    }
    if (id !== 'config') return scrubStrings(data)
    const record = data as {
        readonly entries?: readonly {
            readonly key: string
            readonly value: string | null
            readonly source: string
            readonly redacted?: boolean
        }[]
    }
    if (!Array.isArray(record.entries)) return scrubStrings(data)
    // `Array.isArray` narrows a readonly array to `any[]`; re-assert the
    // element type at this boundary so the map below stays typed.
    const configEntries = record.entries as readonly {
        readonly key: string
        readonly value: string | null
        readonly source: string
        readonly redacted?: boolean
    }[]
    let redactedCount = 0
    const entries = configEntries.map((entry) => {
        if (entry.value === null) {
            redactedCount += entry.redacted === true ? 1 : 0
            return entry
        }
        const [single] = redactConfigEntries([
            { key: entry.key, value: entry.value, source: entry.source },
        ]).entries
        if (single?.redacted === true) redactedCount += 1
        return single ?? entry
    })
    return { entries, redactedCount }
}

function entryCount(id: DiagnosticSectionId, data: unknown): number {
    const record = data as Record<string, unknown>
    switch (id) {
        case 'versions':
            return Object.keys(record).length
        case 'inventory': {
            const nodes = record.nodes as readonly unknown[] | undefined
            const services = record.services as readonly unknown[] | undefined
            return (nodes?.length ?? 0) + (services?.length ?? 0)
        }
        case 'recent-errors':
            return ((record.errors as readonly unknown[] | undefined) ?? [])
                .length
        case 'health':
            return ((record.services as readonly unknown[] | undefined) ?? [])
                .length
        case 'config':
            return ((record.entries as readonly unknown[] | undefined) ?? [])
                .length
        case 'deployments':
            return (
                (record.deployments as readonly unknown[] | undefined) ?? []
            ).length
        case 'activity':
            return ((record.events as readonly unknown[] | undefined) ?? [])
                .length
    }
}

export type AssembledBundle = {
    readonly bundle: DiagnosticBundle
    readonly manifest: DiagnosticManifest
    readonly archive: Buffer
    readonly sha256: string
    readonly sizeBytes: number
}

/**
 * Build the bundle, its manifest and the sealed archive from per-section
 * outcomes — pure (modulo gzip), so a spec can drive it without any service.
 *
 * `bundle.json` carries the manifest, and the manifest records
 * `bundle.json`'s own size, so the sizes are iterated until the serialized
 * lengths stop moving; a number only changes length when it crosses a power
 * of ten, so this converges in a couple of passes.
 */
export async function assembleBundle(input: {
    readonly outcomes: readonly SectionOutcome[]
    readonly supportReference: string
    readonly createdAt: string
    readonly createdBy: string
    readonly createdByLabel: string | null
}): Promise<AssembledBundle> {
    const byId = new Map(input.outcomes.map((outcome) => [outcome.id, outcome]))

    const sectionFiles: { path: string; content: string }[] = []
    const summaries: DiagnosticSectionSummary[] = []
    for (const id of DIAGNOSTIC_SECTION_ORDER) {
        const outcome = byId.get(id)
        const status = outcome?.status ?? 'unavailable'
        const reason =
            outcome === undefined ? 'collector did not run' : outcome.reason
        if (status === 'collected' && outcome?.data != null) {
            const content = `${JSON.stringify(outcome.data, null, 2)}\n`
            sectionFiles.push({ path: `sections/${id}.json`, content })
            summaries.push({
                id,
                status,
                reason: null,
                entries: entryCount(id, outcome.data),
                byteSize: Buffer.byteLength(content),
            })
        } else {
            summaries.push({
                id,
                status,
                reason: reason ?? 'not collected',
                entries: 0,
                byteSize: 0,
            })
        }
    }

    const payload = (id: DiagnosticSectionId): unknown => {
        const outcome = byId.get(id)
        return outcome?.status === 'collected' && outcome.data != null
            ? outcome.data
            : null
    }

    const fileMeta = sectionFiles.map((file) => ({
        path: file.path,
        byteSize: Buffer.byteLength(file.content),
    }))

    let bundleJsonSize = 0
    let manifestJsonSize = 0
    let manifest: DiagnosticManifest | null = null
    let bundle: DiagnosticBundle | null = null
    let bundleText = ''
    let manifestText = ''
    for (let pass = 0; pass < 10; pass += 1) {
        const files = [
            ...fileMeta,
            { path: 'bundle.json', byteSize: bundleJsonSize },
            { path: 'manifest.json', byteSize: manifestJsonSize },
        ]
        const totalBytes = files.reduce(
            (total, file) => total + file.byteSize,
            0
        )
        manifest = {
            schemaVersion: 1,
            supportReference: input.supportReference,
            createdAt: input.createdAt,
            createdBy: input.createdBy,
            files,
            sections: summaries,
            totalBytes,
        }
        bundle = {
            schemaVersion: 1,
            supportReference: input.supportReference,
            createdAt: input.createdAt,
            createdBy: input.createdBy,
            createdByLabel: input.createdByLabel,
            sections: summaries,
            manifest,
            versions: payload('versions') as DiagnosticBundle['versions'],
            inventory: payload('inventory') as DiagnosticBundle['inventory'],
            recentErrors: payload(
                'recent-errors'
            ) as DiagnosticBundle['recentErrors'],
            health: payload('health') as DiagnosticBundle['health'],
            config: payload('config') as DiagnosticBundle['config'],
            deployments: payload(
                'deployments'
            ) as DiagnosticBundle['deployments'],
            activity: payload('activity') as DiagnosticBundle['activity'],
            upload: {
                destination: 'none',
                status: 'not_attempted',
                detail: null,
                attemptedAt: null,
            },
        }
        manifestText = `${JSON.stringify(manifest, null, 2)}\n`
        bundleText = `${JSON.stringify(bundle, null, 2)}\n`
        const nextBundleSize = Buffer.byteLength(bundleText)
        const nextManifestSize = Buffer.byteLength(manifestText)
        if (
            nextBundleSize === bundleJsonSize &&
            nextManifestSize === manifestJsonSize
        ) {
            break
        }
        bundleJsonSize = nextBundleSize
        manifestJsonSize = nextManifestSize
    }
    if (manifest === null || bundle === null) {
        throw new Error('diagnostic bundle assembly did not converge')
    }

    const files = [
        ...sectionFiles,
        { path: 'bundle.json', content: bundleText },
        { path: 'manifest.json', content: manifestText },
    ]
    const mtimeSeconds = Math.floor(Date.parse(input.createdAt) / 1_000)
    const archive = await buildDiagnosticArchive(files, mtimeSeconds)
    return {
        bundle,
        manifest,
        archive,
        sha256: createHash('sha256').update(archive).digest('hex'),
        sizeBytes: archive.length,
    }
}

/**
 * The config section's raw entries from an env record, bounded: only the
 * platform's own prefixes, sorted, capped at 200. Arbitrary process env is
 * never dumped.
 *
 * ── WHY THE PROCESS ENV AND NOT `ConfigService.effective()` ─────────────────
 * The config facade answers the node's platform configuration (strategy,
 * network lanes, swarm participation) composed from the settings/network/
 * fleet services; its flattened entries are an implementation detail, and it
 * is not this process's effective configuration. A support bundle needs the
 * latter — what THIS BFF process was started with — so the bounded,
 * allowlisted process-env read is the honest source, redacted after.
 */
export function configEntriesFromEnv(
    env: Readonly<Record<string, string | undefined>>
): { key: string; value: string; source: string }[] {
    const allowed = (key: string): boolean =>
        key.startsWith('DEPLOYER_') ||
        key.startsWith('BACKUP_S3_') ||
        key.startsWith('DIAGNOSTICS_') ||
        key === 'NODE_ENV' ||
        key === 'DATABASE_URL' ||
        key === 'PORT'
    return Object.keys(env)
        .filter((key) => allowed(key) && env[key] !== undefined)
        .sort()
        .slice(0, 200)
        .flatMap((key) => {
            const value = env[key]
            return value === undefined
                ? []
                : [{ key, value, source: 'process-env' }]
        })
}

function toSummary(
    record: DiagnosticBundleRecord,
    attemptedAtOverride?: string | null
): DiagnosticBundleSummary {
    const row = record.bundle
    return {
        id: row.id,
        supportReference: row.supportReference,
        schemaVersion: row.schemaVersion,
        status: row.status,
        createdBy: row.createdBy,
        createdByLabel: row.createdByLabel,
        createdAt: row.createdAt.toISOString(),
        sizeBytes: row.sizeBytes,
        sha256: row.sha256,
        sections: row.sections,
        upload: {
            destination: row.uploadDestination,
            status: row.uploadStatus,
            detail: row.uploadDetail,
            // The bundles table has no attempted-at column; the ledger is the
            // source, `uploadedAt` the fallback for a recorded success.
            attemptedAt:
                attemptedAtOverride !== undefined
                    ? attemptedAtOverride
                    : (record.lastAttemptedAt?.toISOString() ??
                      row.uploadedAt?.toISOString() ??
                      null),
        },
        error: row.error,
    }
}

type UploadOutcome = {
    readonly status: 'uploaded' | 'not_configured' | 'failed'
    readonly detail: string | null
}

function sha256Hex(bytes: Buffer): string {
    return createHash('sha256').update(bytes).digest('hex')
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
    return createHmac('sha256', key).update(data).digest()
}

function amzDateOf(date: Date): string {
    return date
        .toISOString()
        .replace(/[:-]/g, '')
        .replace(/\.\d{3}Z$/, 'Z')
}

/**
 * Minimal SigV4 for one S3 PUT, via `node:crypto`.
 *
 * ── WHY NOT `@deployer/capabilities`'s S3 client ─────────────────────────────
 * That client (`createS3Client` over `signAwsV4Request`) is the small helper
 * this upload would reuse, but the BFF package does not depend on
 * `@deployer/capabilities` and this bundle may not edit `package.json`. The
 * signed shape is the same one it produces: `host;x-amz-content-sha256;
 * x-amz-date` over the hashed payload.
 */
function signS3Put(input: {
    readonly url: URL
    readonly region: string
    readonly accessKeyId: string
    readonly secretAccessKey: string
    readonly payloadHash: string
    readonly now: Date
}): Record<string, string> {
    const amzDate = amzDateOf(input.now)
    const dateStamp = amzDate.slice(0, 8)
    const signedHeaders = 'host;x-amz-content-sha256;x-amz-date'
    const canonicalHeaders =
        `host:${input.url.host}\n` +
        `x-amz-content-sha256:${input.payloadHash}\n` +
        `x-amz-date:${amzDate}\n`
    const canonicalRequest =
        `PUT\n${input.url.pathname}\n\n${canonicalHeaders}` +
        `${signedHeaders}\n${input.payloadHash}`
    const scope = `${dateStamp}/${input.region}/s3/aws4_request`
    const stringToSign = [
        'AWS4-HMAC-SHA256',
        amzDate,
        scope,
        sha256Hex(Buffer.from(canonicalRequest)),
    ].join('\n')
    const dateKey = hmacSha256(`AWS4${input.secretAccessKey}`, dateStamp)
    const regionKey = hmacSha256(dateKey, input.region)
    const serviceKey = hmacSha256(regionKey, 's3')
    const signingKey = hmacSha256(serviceKey, 'aws4_request')
    const signature = hmacSha256(signingKey, stringToSign).toString('hex')
    return {
        'x-amz-content-sha256': input.payloadHash,
        'x-amz-date': amzDate,
        authorization:
            `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, ` +
            `SignedHeaders=${signedHeaders}, Signature=${signature}`,
    }
}

function encodeKey(key: string): string {
    return key
        .split('/')
        .map((segment) => encodeURIComponent(segment))
        .join('/')
}

/**
 * Support diagnostic bundles — collect, store, list, download, upload.
 *
 * Collection is per-section honest: each section is attempted independently,
 * a failure becomes `unavailable` with a safe reason, an unrequested section
 * is `skipped`, and a section payload is `null` iff it was not collected.
 * The bundle is still sealed and stored when every section failed.
 */
export class DiagnosticsServiceImpl {
    constructor(private readonly deps: DiagnosticsServiceDeps = {}) {}

    private envOf(): Readonly<Record<string, string | undefined>> {
        return this.deps.env ?? process.env
    }

    private nowOf(): Date {
        return this.deps.now?.() ?? new Date()
    }

    private fetchOf(): typeof fetch {
        return this.deps.fetchFn ?? globalThis.fetch
    }

    // ── live section collectors ─────────────────────────────────────────────

    private collectVersions(input: SectionCollectorInput) {
        return Effect.succeed({
            service: 'bff' as const,
            contractVersion: BFF_CONTRACT_VERSION,
            buildVersion: DEPLOYER_VERSION,
            protocolVersion:
                typeof PROTOCOL_VERSION === 'number' ? PROTOCOL_VERSION : null,
            nodeVersion: process.version,
            startedAt: STARTED_AT,
            generatedAt: input.now.toISOString(),
        })
    }

    private collectInventory() {
        return Effect.gen(function* () {
            const clients = yield* DiagnosticsClientsPort
            const reads = yield* ScreenReadService
            const nodes = yield* clients
                .effectFor('fleet', clusterContract)
                .listNodes({ includeDown: true })
            const servicesPage = yield* reads.listServices({
                limit: 200,
                offset: 0,
            })
            const services = servicesPage.data.map((service) => {
                const candidate = service as {
                    readonly status?: unknown
                    readonly isActive?: unknown
                }
                return {
                    id: service.id,
                    name: service.name,
                    projectId:
                        typeof service.projectId === 'string'
                            ? service.projectId
                            : null,
                    status:
                        typeof candidate.status === 'string'
                            ? candidate.status
                            : typeof candidate.isActive === 'boolean'
                              ? candidate.isActive
                                  ? 'active'
                                  : 'inactive'
                              : null,
                }
            })
            const mappedNodes = nodes.map((node) => ({
                id: node.nodeId,
                name: node.hostname === '' ? null : node.hostname,
                status: node.state,
            }))
            return {
                nodes: mappedNodes,
                services,
                nodeCount: mappedNodes.length,
                serviceCount: services.length,
            }
        })
    }

    private collectRecentErrors(input: SectionCollectorInput) {
        return Effect.gen(function* () {
            const clients = yield* DiagnosticsClientsPort
            const reads = yield* ScreenReadService
            const servicesPage = yield* reads.listServices({
                limit: 200,
                offset: 0,
            })
            const serviceIds = servicesPage.data.map((service) => service.id)
            if (serviceIds.length === 0) {
                // The runtime refuses an empty service set; reporting an empty
                // collected window instead would claim a read that never ran.
                return yield* Effect.fail(
                    new Error('no visible services to read logs for')
                )
            }
            const names = new Map(
                servicesPage.data.map((service) => [service.id, service.name])
            )
            const since = new Date(
                input.now.getTime() - RECENT_ERRORS_WINDOW_MINUTES * 60_000
            )
            const page = yield* clients
                .effectFor('runtime', logsContract)
                .explore({
                    query: {
                        serviceIds,
                        levels: ['error'],
                        since,
                        limit: input.errorLimit,
                    },
                })
            return {
                windowMinutes: RECENT_ERRORS_WINDOW_MINUTES,
                truncated: page.truncated,
                errors: page.lines.map((line) => ({
                    occurredAt: line.occurredAt,
                    level: line.level,
                    serviceId: line.serviceId,
                    serviceName:
                        line.serviceId === null
                            ? null
                            : (names.get(line.serviceId) ?? null),
                    containerName: line.containerName,
                    stream: line.stream,
                    message: redactText(line.message),
                })),
            }
        })
    }

    private collectHealth() {
        return new PlatformHealthServiceImpl().getHealth()
    }

    private collectConfig(input: SectionCollectorInput) {
        return Effect.succeed(
            redactConfigEntries(configEntriesFromEnv(input.env))
        )
    }

    private collectDeployments(input: SectionCollectorInput) {
        return Effect.gen(function* () {
            const repository = yield* DiagnosticBundleRepository
            const rows = yield* repository.listRecentDeployments(
                input.deploymentLimit
            )
            return {
                deployments: rows.map((row) => ({
                    id: row.id,
                    serviceId: row.serviceId,
                    environment: row.environment,
                    status: row.status,
                    createdAt: row.createdAt.toISOString(),
                    finishedAt:
                        (
                            row.deployCompletedAt ??
                            row.buildCompletedAt ??
                            null
                        )?.toISOString() ?? null,
                })),
            }
        })
    }

    private collectActivity(input: SectionCollectorInput) {
        return Effect.gen(function* () {
            const repository = yield* DiagnosticBundleRepository
            const rows = yield* repository.listRecentActivity(
                input.activityLimit
            )
            return {
                events: rows.map((row) => ({
                    id: String(row.id),
                    occurredAt: row.occurredAt.toISOString(),
                    actorId: row.actorUserId,
                    action: row.action,
                    resourceType: row.resourceType,
                    resourceId: row.resourceId,
                })),
            }
        })
    }

    private runCollector(
        id: DiagnosticSectionId,
        input: SectionCollectorInput
    ): Effect.Effect<unknown, unknown, ServiceRequirements> {
        const custom = this.deps.collectors?.[id]
        if (custom !== undefined) return custom(input)
        switch (id) {
            case 'versions':
                return this.collectVersions(input)
            case 'inventory':
                return this.collectInventory()
            case 'recent-errors':
                return this.collectRecentErrors(input)
            case 'health':
                return this.collectHealth()
            case 'config':
                return this.collectConfig(input)
            case 'deployments':
                return this.collectDeployments(input)
            case 'activity':
                return this.collectActivity(input)
        }
    }

    // ── procedures ──────────────────────────────────────────────────────────

    list(limit: number) {
        const nowOf = (): Date => this.nowOf()
        return Effect.gen(function* () {
            const repository = yield* DiagnosticBundleRepository
            const records = yield* repository.listBundles(limit)
            return {
                bundles: records.map((record) => toSummary(record)),
                generatedAt: nowOf().toISOString(),
            } satisfies DiagnosticListOutput
        })
    }

    collect(input: DiagnosticCollect, actor: DiagnosticActor) {
        const nowOf = (): Date => this.nowOf()
        const envOf = (): Readonly<Record<string, string | undefined>> =>
            this.envOf()
        const runCollector = (
            id: DiagnosticSectionId,
            collectorInput: SectionCollectorInput
        ): ReturnType<DiagnosticsServiceImpl['runCollector']> =>
            this.runCollector(id, collectorInput)
        const randomBytesOf = (): DiagnosticsServiceDeps['randomBytes'] =>
            this.deps.randomBytes
        return Effect.gen(function* () {
            const now = nowOf()
            const collectorInput: SectionCollectorInput = {
                errorLimit: input.errorLimit,
                deploymentLimit: input.deploymentLimit,
                activityLimit: input.activityLimit,
                env: envOf(),
                now,
            }
            const requested = new Set<DiagnosticSectionId>(
                input.sections ?? DIAGNOSTIC_SECTION_ORDER
            )
            const outcomes: SectionOutcome[] = []
            for (const id of DIAGNOSTIC_SECTION_ORDER) {
                if (!requested.has(id)) {
                    outcomes.push({
                        id,
                        status: 'skipped',
                        reason: 'not requested',
                        data: null,
                    })
                    continue
                }
                const attempted = yield* Effect.result(
                    runCollector(id, collectorInput)
                )
                if (Result.isFailure(attempted)) {
                    outcomes.push({
                        id,
                        status: 'unavailable',
                        reason: safeReason(attempted.failure),
                        data: null,
                    })
                } else if (attempted.success == null) {
                    outcomes.push({
                        id,
                        status: 'unavailable',
                        reason: 'collector returned no data',
                        data: null,
                    })
                } else {
                    outcomes.push({
                        id,
                        status: 'collected',
                        reason: null,
                        data: scrubCollectedSection(id, attempted.success),
                    })
                }
            }

            const supportReference = generateSupportReference(randomBytesOf())
            const assembled = yield* Effect.promise(() =>
                assembleBundle({
                    outcomes,
                    supportReference,
                    createdAt: now.toISOString(),
                    createdBy: actor.id,
                    createdByLabel: actor.label,
                })
            )
            const repository = yield* DiagnosticBundleRepository
            const record = yield* repository.createBundle({
                supportReference,
                schemaVersion: DIAGNOSTIC_BUNDLE_SCHEMA_VERSION,
                status: 'ready',
                createdBy: actor.id,
                createdByLabel: actor.label,
                manifest: {
                    supportReference,
                    createdAt: now.toISOString(),
                    files: assembled.manifest.files,
                    totalBytes: assembled.manifest.totalBytes,
                },
                sections: assembled.bundle.sections,
                archive: assembled.archive,
                archiveFilename: `diagnostics-${supportReference}.tar.gz`,
                sizeBytes: assembled.sizeBytes,
                sha256: assembled.sha256,
                error: null,
            })
            return {
                bundle: assembled.bundle,
                summary: toSummary(record),
            }
        })
    }

    get(id: string) {
        const skeletonBundle = (
            record: DiagnosticBundleRecord
        ): DiagnosticBundle => this.skeletonBundle(record)
        return Effect.gen(function* () {
            const repository = yield* DiagnosticBundleRepository
            const record = yield* repository.findBundle(id)
            if (record === null) {
                return yield* Effect.fail(
                    new DiagnosticBundleNotFoundError({ id })
                )
            }
            const summary = toSummary(record)
            const row = record.bundle
            let bundle: DiagnosticBundle
            if (row.archive !== null) {
                // The schema carries no payload column: the sealed bundle.json
                // is the bundle, with the row's current upload state laid over
                // the state at collection time.
                const archiveBytes = row.archive
                const decoded = yield* Effect.try({
                    try: () => {
                        const files = readDiagnosticArchive(
                            Buffer.from(archiveBytes)
                        )
                        const text = files.get('bundle.json')?.toString('utf8')
                        if (text === undefined)
                            throw new Error('no bundle.json in archive')
                        return JSON.parse(text) as DiagnosticBundle
                    },
                    catch: (cause) => cause,
                }).pipe(
                    Effect.catch((cause) =>
                        Effect.gen(function* () {
                            yield* Effect.logWarning(
                                `Diagnostic bundle ${row.supportReference} could not be read from its archive: ${safeReason(cause)}`
                            )
                            return null
                        })
                    )
                )
                bundle =
                    decoded === null
                        ? skeletonBundle(record)
                        : { ...decoded, upload: summary.upload }
            } else {
                bundle = skeletonBundle(record)
            }
            return { bundle, summary }
        })
    }

    /** A failed bundle's stored summaries, with every section payload null. */
    private skeletonBundle(record: DiagnosticBundleRecord): DiagnosticBundle {
        const row = record.bundle
        const summary = toSummary(record)
        return {
            schemaVersion: 1,
            supportReference: row.supportReference,
            createdAt: row.createdAt.toISOString(),
            createdBy: row.createdBy,
            createdByLabel: row.createdByLabel,
            sections: summary.sections,
            manifest: {
                schemaVersion: 1,
                supportReference: row.supportReference,
                createdAt: row.manifest.createdAt,
                createdBy: row.createdBy,
                files: row.manifest.files,
                sections: summary.sections,
                totalBytes: row.manifest.totalBytes,
            },
            versions: null,
            inventory: null,
            recentErrors: null,
            health: null,
            config: null,
            deployments: null,
            activity: null,
            upload: summary.upload,
        }
    }

    download(id: string) {
        return Effect.gen(function* () {
            const repository = yield* DiagnosticBundleRepository
            const record = yield* repository.findBundle(id)
            if (record === null) {
                return yield* Effect.fail(
                    new DiagnosticBundleNotFoundError({ id })
                )
            }
            const row = record.bundle
            if (row.status !== 'ready' || row.archive === null) {
                return yield* Effect.fail(
                    new DiagnosticBundleNotReadyError({
                        id,
                        reason: 'the diagnostic bundle has no archive to download',
                    })
                )
            }
            const archive = Buffer.from(row.archive)
            return {
                bundleId: row.id,
                supportReference: row.supportReference,
                filename:
                    row.archiveFilename ??
                    `diagnostics-${row.supportReference}.tar.gz`,
                contentType: 'application/gzip',
                content: archive.toString('base64'),
                sizeBytes: row.sizeBytes ?? archive.length,
                sha256: row.sha256,
            } satisfies DiagnosticDownloadOutput
        })
    }

    upload(
        id: string,
        destination: DiagnosticUploadDestination,
        actor: DiagnosticActor
    ) {
        const nowOf = (): Date => this.nowOf()
        const attemptWebhook = (
            supportReference: string,
            archive: Buffer
        ): ReturnType<DiagnosticsServiceImpl['attemptWebhook']> =>
            this.attemptWebhook(supportReference, archive)
        const attemptS3 = (
            supportReference: string,
            archive: Buffer,
            attemptedAt: Date
        ): ReturnType<DiagnosticsServiceImpl['attemptS3']> =>
            this.attemptS3(supportReference, archive, attemptedAt)
        return Effect.gen(function* () {
            const repository = yield* DiagnosticBundleRepository
            const record = yield* repository.findBundle(id)
            if (record === null) {
                return yield* Effect.fail(
                    new DiagnosticBundleNotFoundError({ id })
                )
            }
            const row = record.bundle
            if (row.status !== 'ready' || row.archive === null) {
                return yield* Effect.fail(
                    new DiagnosticBundleNotReadyError({
                        id,
                        reason: 'the diagnostic bundle has no archive to upload',
                    })
                )
            }
            const archive = Buffer.from(row.archive)
            const attemptedAt = nowOf()
            const outcome =
                destination === 'webhook'
                    ? yield* Effect.promise(() =>
                          attemptWebhook(row.supportReference, archive)
                      )
                    : yield* Effect.promise(() =>
                          attemptS3(row.supportReference, archive, attemptedAt)
                      )
            const updated = yield* repository.recordUpload({
                bundleId: row.id,
                actorId: actor.id,
                destination,
                status: outcome.status,
                detail: outcome.detail,
                attemptedAt,
                uploadedAt: outcome.status === 'uploaded' ? attemptedAt : null,
            })
            if (updated === null) {
                return yield* Effect.fail(
                    new DiagnosticBundleNotFoundError({ id })
                )
            }
            const attemptedAtIso = attemptedAt.toISOString()
            const summary = toSummary(
                { bundle: updated, lastAttemptedAt: attemptedAt },
                attemptedAtIso
            )
            return {
                bundle: summary,
                destination,
                status: outcome.status,
                detail: outcome.detail,
                attemptedAt: attemptedAtIso,
            } satisfies DiagnosticUploadResultOutput
        })
    }

    private async attemptWebhook(
        supportReference: string,
        archive: Buffer
    ): Promise<UploadOutcome> {
        const env = this.envOf()
        const url = env.DIAGNOSTICS_WEBHOOK_URL
        if (url === undefined || url === '') {
            return {
                status: 'not_configured',
                detail: 'DIAGNOSTICS_WEBHOOK_URL is not set',
            }
        }
        const auth = env.DIAGNOSTICS_WEBHOOK_AUTH
        try {
            const response = await this.fetchOf()(url, {
                method: 'POST',
                headers: {
                    'content-type': 'application/gzip',
                    'x-diagnostic-support-reference': supportReference,
                    'x-diagnostic-schema-version': String(
                        DIAGNOSTIC_BUNDLE_SCHEMA_VERSION
                    ),
                    ...(auth === undefined || auth === ''
                        ? {}
                        : { authorization: auth }),
                },
                body: Uint8Array.from(archive),
                signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
            })
            if (response.ok) {
                return {
                    status: 'uploaded',
                    detail: `webhook answered HTTP ${String(response.status)}`,
                }
            }
            return {
                status: 'failed',
                detail: redactText(
                    `webhook answered HTTP ${String(response.status)}`
                ).slice(0, SAFE_REASON_MAX_LENGTH),
            }
        } catch (cause) {
            return {
                status: 'failed',
                detail: redactText(
                    `webhook request failed: ${safeReason(cause)}`
                ).slice(0, SAFE_REASON_MAX_LENGTH),
            }
        }
    }

    private async attemptS3(
        supportReference: string,
        archive: Buffer,
        now: Date
    ): Promise<UploadOutcome> {
        const env = this.envOf()
        const required: readonly (readonly [string, string | undefined])[] = [
            ['DIAGNOSTICS_S3_BUCKET', env.DIAGNOSTICS_S3_BUCKET],
            ['DIAGNOSTICS_S3_ACCESS_KEY_ID', env.DIAGNOSTICS_S3_ACCESS_KEY_ID],
            [
                'DIAGNOSTICS_S3_SECRET_ACCESS_KEY',
                env.DIAGNOSTICS_S3_SECRET_ACCESS_KEY,
            ],
        ]
        const missing = required
            .filter(([, value]) => value === undefined || value === '')
            .map(([name]) => name)
        if (missing.length > 0) {
            // Names only: a missing-variable sentence must never carry a value.
            return {
                status: 'not_configured',
                detail: `missing configuration: ${missing.join(', ')}`,
            }
        }
        const bucket = env.DIAGNOSTICS_S3_BUCKET
        const accessKeyId = env.DIAGNOSTICS_S3_ACCESS_KEY_ID
        const secretAccessKey = env.DIAGNOSTICS_S3_SECRET_ACCESS_KEY
        if (
            bucket === undefined ||
            bucket === '' ||
            accessKeyId === undefined ||
            accessKeyId === '' ||
            secretAccessKey === undefined ||
            secretAccessKey === ''
        ) {
            // Unreachable given the `missing` check above; this guard is
            // what narrows the three values to `string` for the signer.
            return {
                status: 'not_configured',
                detail: `missing configuration: ${missing.join(', ')}`,
            }
        }
        const regionValue = env.DIAGNOSTICS_S3_REGION
        const region =
            regionValue === undefined || regionValue === ''
                ? 'us-east-1'
                : regionValue
        const endpoint = env.DIAGNOSTICS_S3_ENDPOINT?.replace(/\/+$/, '')
        const prefix = env.DIAGNOSTICS_S3_PREFIX ?? 'diagnostics/'
        const key = `${prefix}${supportReference}.tar.gz`
        const encodedKey = encodeKey(key)
        const url = new URL(
            endpoint === undefined || endpoint === ''
                ? `https://${bucket}.s3.${region}.amazonaws.com/${encodedKey}`
                : `${endpoint}/${bucket}/${encodedKey}`
        )
        const payloadHash = sha256Hex(archive)
        const headers = signS3Put({
            url,
            region,
            accessKeyId,
            secretAccessKey,
            payloadHash,
            now,
        })
        try {
            const response = await this.fetchOf()(url.toString(), {
                method: 'PUT',
                headers: {
                    'content-type': 'application/gzip',
                    ...headers,
                },
                body: Uint8Array.from(archive),
                signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
            })
            if (response.ok) {
                return {
                    status: 'uploaded',
                    detail: `s3 answered HTTP ${String(response.status)}`,
                }
            }
            return {
                status: 'failed',
                detail: redactText(
                    `s3 answered HTTP ${String(response.status)}`
                ).slice(0, SAFE_REASON_MAX_LENGTH),
            }
        } catch (cause) {
            return {
                status: 'failed',
                detail: redactText(
                    `s3 request failed: ${safeReason(cause)}`
                ).slice(0, SAFE_REASON_MAX_LENGTH),
            }
        }
    }
}

export type DiagnosticsServiceShape = DiagnosticsServiceImpl

export class DiagnosticsService extends Context.Service<
    DiagnosticsService,
    DiagnosticsServiceShape
>()('bff/DiagnosticsService') {
    static readonly live = DiagnosticsServiceImpl
}
