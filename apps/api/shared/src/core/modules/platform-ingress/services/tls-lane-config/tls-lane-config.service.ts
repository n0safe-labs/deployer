/**
 * TlsLaneConfigService — writes uploaded certificate material into Traefik's
 * shared config volume and applies the TLS policy to a lane configuration.
 *
 * The volume is optional for a control-plane-only process: a deploy where
 * `TRAEFIK_CONFIG_BASE_PATH` is not mounted can still store settings and apply
 * the policy to the dynamic config, but uploaded certificates need the shared
 * volume and refuse with `TlsCertificateVolumeUnavailable` when it is absent.
 */

import { randomBytes } from 'node:crypto'
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { asc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    tlsCertificateAssignments,
    tlsCertificateVersions,
} from '@deployer/schema/global/project/domain'

import {
    DatabasePort,
    storage,
    StorageFailure,
} from '../../../database/storage'
import { TlsCertificateVolumeUnavailable } from '../../platform-ingress.errors'
import {
    applyTlsPolicyToLaneConfig,
    type TlsCertificateFileRef,
} from '../tls-policy/tls-policy'
import { TlsSettingsService } from '../tls-policy/tls-settings.service'

import type { LaneTraefikConfig } from '../lane-traefik-config/lane-traefik-config'

export const TRAEFIK_SHARED_CONFIG_MOUNT = '/config'
export const TLS_CERT_FILE_PREFIX = 'tls-'
export const TLS_MATERIAL_MANIFEST = 'tls-material.json'

const NO_VOLUME_DETAIL =
    'No shared Traefik config directory is mounted; policies still apply in the served dynamic configuration.'

export type TlsLaneApplyResult = {
    written: boolean
    certificateCount: number
    detail: string | null
}

export type TlsLaneStatus = {
    writable: boolean
    basePath: string | null
    detail: string | null
}

export type CertificateMaterialRow = {
    /** The hostname the assignment serves. */
    hostname: string
    /** The certificate version's host (the certificate identity). */
    host: string
    version: number
    certificateChainPem: string
    privateKeyPem: string
}

/** The deterministic file base name (without extension) for one host/version. */
export function certificateBaseName(host: string, version: number): string {
    const safe = host.replace(/[^a-z0-9.-]/gi, '_').toLowerCase()
    return `${TLS_CERT_FILE_PREFIX}${safe}-v${String(version)}`
}

/** Container paths Traefik reads for one certificate version. */
export function certificateFileName(
    host: string,
    version: number
): { certFile: string; keyFile: string } {
    const base = certificateBaseName(host, version)
    return {
        certFile: `${TRAEFIK_SHARED_CONFIG_MOUNT}/${base}.crt`,
        keyFile: `${TRAEFIK_SHARED_CONFIG_MOUNT}/${base}.key`,
    }
}

function isSafeMaterialFile(file: string): boolean {
    return (
        file.startsWith(TLS_CERT_FILE_PREFIX) &&
        !file.includes('/') &&
        !file.includes('\\') &&
        !file.includes('..') &&
        (file.endsWith('.crt') || file.endsWith('.key'))
    )
}

async function readManifestFiles(basePath: string): Promise<string[]> {
    try {
        const raw = await readFile(
            join(basePath, TLS_MATERIAL_MANIFEST),
            'utf8'
        )
        const parsed: unknown = JSON.parse(raw)
        if (
            parsed === null ||
            typeof parsed !== 'object' ||
            !('files' in parsed) ||
            !Array.isArray(parsed.files)
        ) {
            return []
        }
        return parsed.files.filter(
            (file): file is string => typeof file === 'string'
        )
    } catch {
        return []
    }
}

async function writeAtomically(
    file: string,
    content: string,
    mode: number
): Promise<void> {
    const temporary = `${file}.${String(process.pid)}.${randomBytes(4).toString('hex')}.tmp`
    try {
        await writeFile(temporary, content, { encoding: 'utf8', mode })
        await rename(temporary, file)
    } catch (error) {
        await rm(temporary, { force: true }).catch(() => undefined)
        throw error
    }
}

/**
 * Write every row's certificate chain and private key atomically into `basePath`
 * and refresh the manifest. Files from the previous manifest that are no longer
 * referenced are removed best-effort. Returns the container file refs and the
 * relative files written.
 */
export async function writeCertificateMaterial(
    basePath: string,
    rows: readonly CertificateMaterialRow[]
): Promise<{ refs: TlsCertificateFileRef[]; files: string[] }> {
    const previous = await readManifestFiles(basePath)
    const byBase = new Map<string, CertificateMaterialRow>()
    for (const row of rows) {
        byBase.set(certificateBaseName(row.hostname, row.version), row)
    }
    const refs: TlsCertificateFileRef[] = []
    const files = new Set<string>()
    for (const [base, row] of byBase) {
        const ref = certificateFileName(row.hostname, row.version)
        const certName = `${base}.crt`
        const keyName = `${base}.key`
        await writeAtomically(
            join(basePath, certName),
            row.certificateChainPem,
            0o644
        )
        await writeAtomically(join(basePath, keyName), row.privateKeyPem, 0o600)
        files.add(certName)
        files.add(keyName)
        refs.push({
            host: row.hostname,
            certFile: ref.certFile,
            keyFile: ref.keyFile,
        })
    }
    const sortedFiles = [...files].sort()
    await writeAtomically(
        join(basePath, TLS_MATERIAL_MANIFEST),
        `${JSON.stringify({ files: sortedFiles, generatedAt: new Date().toISOString() }, null, 2)}\n`,
        0o644
    )
    for (const oldFile of previous) {
        if (files.has(oldFile) || !isSafeMaterialFile(oldFile)) continue
        try {
            await rm(join(basePath, oldFile), { force: true })
        } catch {
            // Best effort cleanup: leaving an old file is harmless.
        }
    }
    return { refs, files: sortedFiles }
}

function isDirectory(path: string): Effect.Effect<boolean> {
    return Effect.promise(async () => {
        if (path === '') return false
        try {
            return (await stat(path)).isDirectory()
        } catch {
            return false
        }
    })
}

function writeMaterial(
    basePath: string,
    rows: readonly CertificateMaterialRow[]
): Effect.Effect<
    { refs: TlsCertificateFileRef[]; files: string[] },
    StorageFailure
> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await writeCertificateMaterial(basePath, rows)
            signal.throwIfAborted()
            return result
        },
        catch: (cause) => new StorageFailure({ cause }),
    })
}

export type TlsLaneConfigServiceShape = {
    readonly status: () => Effect.Effect<TlsLaneStatus, StorageFailure>
    readonly apply: () => Effect.Effect<
        TlsLaneApplyResult,
        TlsCertificateVolumeUnavailable | StorageFailure
    >
    readonly applyToLaneConfig: (
        config: LaneTraefikConfig
    ) => Effect.Effect<
        LaneTraefikConfig,
        TlsCertificateVolumeUnavailable | StorageFailure
    >
}

export class TlsLaneConfigService extends Context.Service<
    TlsLaneConfigService,
    TlsLaneConfigServiceShape
>()('shared/TlsLaneConfigService') {
    static readonly live = class TlsLaneConfigServiceImpl implements TlsLaneConfigServiceShape {
        constructor(
            private readonly database: Context.Service.Shape<
                typeof DatabasePort
            >,
            private readonly env: {
                get(key: 'TRAEFIK_CONFIG_BASE_PATH'): string | undefined
            }
        ) {}

        private configBasePath(): string {
            return this.env.get('TRAEFIK_CONFIG_BASE_PATH')?.trim() ?? ''
        }

        /** Active assignments joined to their active certificate version. */
        private readActiveMaterial(): Effect.Effect<
            CertificateMaterialRow[],
            StorageFailure
        > {
            return storage(this.database, (db) =>
                db
                    .select({
                        hostname: tlsCertificateAssignments.hostname,
                        version: tlsCertificateVersions.version,
                        host: tlsCertificateVersions.host,
                        certificateChainPem:
                            tlsCertificateVersions.certificateChainPem,
                        privateKeyPem: tlsCertificateVersions.privateKeySealed,
                    })
                    .from(tlsCertificateAssignments)
                    .innerJoin(
                        tlsCertificateVersions,
                        eq(
                            tlsCertificateAssignments.certificateId,
                            tlsCertificateVersions.id
                        )
                    )
                    .where(eq(tlsCertificateVersions.status, 'active'))
                    .orderBy(asc(tlsCertificateAssignments.hostname))
            ).pipe(
                Effect.map((rows) =>
                    rows.map((row) => ({
                        hostname: row.hostname,
                        host: row.host,
                        version: row.version,
                        certificateChainPem: row.certificateChainPem,
                        privateKeyPem: row.privateKeyPem,
                    }))
                )
            )
        }

        status(): ReturnType<TlsLaneConfigServiceShape['status']> {
            return Effect.gen({ self: this }, function* () {
                const basePath = this.configBasePath()
                if (basePath === '') {
                    return {
                        writable: false,
                        basePath: null,
                        detail: 'TRAEFIK_CONFIG_BASE_PATH is not set; the shared Traefik config volume is not mounted.',
                    }
                }
                const writable = yield* isDirectory(basePath)
                return writable
                    ? { writable: true, basePath, detail: null }
                    : {
                          writable: false,
                          basePath,
                          detail: `TRAEFIK_CONFIG_BASE_PATH (${basePath}) is not a mounted directory; the shared Traefik config volume is unavailable.`,
                      }
            })
        }

        apply(): ReturnType<TlsLaneConfigServiceShape['apply']> {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* this.readActiveMaterial()
                const basePath = this.configBasePath()
                const writable =
                    basePath !== '' && (yield* isDirectory(basePath))
                if (rows.length === 0) {
                    if (writable) {
                        yield* writeMaterial(basePath, []).pipe(
                            Effect.catch((error) =>
                                Effect.logWarning(
                                    `TLS certificate material not cleaned up: ${error.publicMessage()}`
                                )
                            )
                        )
                    }
                    return {
                        written: false,
                        certificateCount: 0,
                        detail: writable ? null : NO_VOLUME_DETAIL,
                    }
                }
                if (!writable) {
                    return yield* Effect.fail(
                        new TlsCertificateVolumeUnavailable({
                            basePath: basePath === '' ? null : basePath,
                        })
                    )
                }
                const written = yield* writeMaterial(basePath, rows)
                yield* Effect.logInfo(
                    `Wrote ${String(written.files.length)} TLS certificate file(s) to ${basePath}`
                )
                return {
                    written: true,
                    certificateCount: rows.length,
                    detail: null,
                }
            })
        }

        applyToLaneConfig(
            config: LaneTraefikConfig
        ): ReturnType<TlsLaneConfigServiceShape['applyToLaneConfig']> {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* this.readActiveMaterial()
                const settingsService = new TlsSettingsService.live(
                    this.database
                )
                const settings = yield* settingsService.read()
                const basePath = this.configBasePath()
                const writable =
                    basePath !== '' && (yield* isDirectory(basePath))
                let refs: TlsCertificateFileRef[] = []
                if (rows.length > 0) {
                    if (!writable) {
                        return yield* Effect.fail(
                            new TlsCertificateVolumeUnavailable({
                                basePath: basePath === '' ? null : basePath,
                            })
                        )
                    }
                    const written = yield* writeMaterial(basePath, rows)
                    refs = written.refs
                } else if (writable) {
                    yield* writeMaterial(basePath, []).pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `TLS certificate material not cleaned up: ${error.publicMessage()}`
                            )
                        )
                    )
                }
                return applyTlsPolicyToLaneConfig(config, {
                    policy: settings.policy,
                    certificates: refs,
                })
            })
        }
    }
}
