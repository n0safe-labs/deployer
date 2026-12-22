import { createHash, randomBytes } from 'node:crypto'

import { Context, Effect } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import { NativeVolumeSnapshotError } from '../../../runtime-app/runtime-app.native-volume-snapshots.errors'
import {
    NOMAD_VOLUME_SNAPSHOT_MANUAL_PATH,
    VOLUME_SNAPSHOT_CONTROL_CHAR_PATTERN,
    asRecord,
    assertSnapshotOwnership,
    canonicalJson,
    sanitizeSnapshotMessage,
    shortId,
    snapshotScopeOf,
    stringField,
    validateNomadName,
    volumeSnapshotOwnershipLabels,
} from '../../../runtime-app/runtime-app.native-volume-snapshots.rules'

import type { NativeVolumeSnapshotOutcome } from '../../../runtime-app/runtime-app.native-volume-snapshots.port'

export type NomadVolumeSnapshotFetch = (
    input: string,
    init?: RequestInit
) => Promise<Response>

export type NomadSnapshotEnvReader = {
    readonly get: (key: string) => string | undefined
}

export type NomadVolumeSnapshotAdapterOptions = {
    readonly fetchImpl?: NomadVolumeSnapshotFetch
    readonly env?: NomadSnapshotEnvReader
    readonly config?: {
        readonly address?: string
        readonly token?: string
        readonly namespace?: string | null
        readonly hostVolume?: string | null
        readonly csiPlugin?: string | null
    }
}

export type NomadSnapshotBackupInput = {
    readonly claims: WorkloadAssertionClaims
    readonly volumeName: string
    readonly snapshotClass?: string | null
    readonly idempotencyKey?: string
    readonly snapshotRef?: string
}

export type NomadSnapshotRestoreInput = {
    readonly claims: WorkloadAssertionClaims
    readonly volumeName: string
    readonly snapshotClass?: string | null
    readonly snapshotRef: string
    readonly targetVolumeName: string
    readonly confirm: boolean
}

export type NomadSnapshotDeleteInput = {
    readonly claims: WorkloadAssertionClaims
    readonly volumeName: string
    readonly snapshotRef: string
    readonly externalUid?: string | null
    readonly externalNamespace?: string | null
}

export type NomadVolumeSnapshotAdapterShape = {
    readonly backup: (
        input: NomadSnapshotBackupInput
    ) => Effect.Effect<NativeVolumeSnapshotOutcome, NativeVolumeSnapshotError>
    readonly restore: (
        input: NomadSnapshotRestoreInput
    ) => Effect.Effect<NativeVolumeSnapshotOutcome, NativeVolumeSnapshotError>
    readonly delete: (
        input: NomadSnapshotDeleteInput
    ) => Effect.Effect<NativeVolumeSnapshotOutcome, NativeVolumeSnapshotError>
}

type ResolvedConfig = {
    readonly address: string
    readonly token: string
    readonly namespace: string | null
    readonly hostVolume: string
    readonly csiPlugin: string | null
}

type Resolution =
    | { readonly ok: true; readonly config: ResolvedConfig }
    | { readonly ok: false; readonly outcome: NativeVolumeSnapshotOutcome }

type FetchedResponse = {
    readonly ok: boolean
    readonly status: number
    readonly text: string
    readonly networkError: string | null
}

function refusal(
    dependency: string,
    message: string,
    manualPath = NOMAD_VOLUME_SNAPSHOT_MANUAL_PATH
): NativeVolumeSnapshotOutcome {
    return {
        status: 'refused',
        refusal: {
            code: 'nomad_volume_snapshot_unavailable',
            dependency,
            manualPath,
            message,
        },
        message,
    }
}

function failed(message: string): NativeVolumeSnapshotOutcome {
    return { status: 'failed', message }
}

function attempt<A>(fn: () => A): Effect.Effect<A, NativeVolumeSnapshotError> {
    return Effect.try({
        try: fn,
        catch: (error) =>
            error instanceof NativeVolumeSnapshotError
                ? error
                : new NativeVolumeSnapshotError(
                      'volume_snapshot_invalid',
                      error instanceof Error ? error.message : String(error),
                      400,
                      {
                          provider: 'nomad',
                          dependency: null,
                          manualPath: NOMAD_VOLUME_SNAPSHOT_MANUAL_PATH,
                      }
                  ),
    })
}

function unsupportedEndpointOutcome(
    config: ResolvedConfig
): NativeVolumeSnapshotOutcome {
    return refusal(
        'nomad-volume-snapshot',
        `Nomad API at ${config.address} does not support volume snapshot operations (or no CSI snapshot-capable volume/plugin is configured); Nomad host volumes require the external Nomad volume snapshot workflow (nomad volume snapshot create/delete) with a CSI plugin`
    )
}

function parseBytes(raw: unknown): number {
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
        return Math.trunc(raw)
    }
    if (typeof raw !== 'string') return 0
    const match = /^([0-9]+(?:\.[0-9]+)?)(Ki|Mi|Gi|Ti|K|M|G|T)?$/.exec(
        raw.trim()
    )
    if (match === null) return 0
    const numeric = Number(match[1])
    if (!Number.isFinite(numeric) || numeric < 0) return 0
    const suffix = match[2] ?? ''
    const multiplier: Record<string, number> = {
        '': 1,
        K: 1_000,
        M: 1_000_000,
        G: 1_000_000_000,
        T: 1_000_000_000_000,
        Ki: 1024,
        Mi: 1024 ** 2,
        Gi: 1024 ** 3,
        Ti: 1024 ** 4,
    }
    const bytes = Math.trunc(numeric * (multiplier[suffix] ?? 1))
    return Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : 0
}

function errorResponseMessage(
    operation: string,
    response: FetchedResponse
): string {
    if (response.networkError !== null) {
        return sanitizeSnapshotMessage(
            `${operation} failed: ${response.networkError}`
        )
    }
    const detail = response.text.trim()
    return sanitizeSnapshotMessage(
        `Nomad API ${operation} failed with HTTP ${String(response.status)}${detail === '' ? '' : `: ${detail.slice(0, 200)}`}`
    )
}

function labelsMapOf(
    record: Record<string, unknown>
): Readonly<Record<string, string>> | null {
    const raw =
        asRecord(record['Labels']) ??
        asRecord(record['labels']) ??
        asRecord(record['Meta']) ??
        asRecord(record['meta'])
    if (raw === null) return null
    const out: Record<string, string> = {}
    for (const [key, value] of Object.entries(raw)) {
        if (typeof value === 'string') out[key] = value
    }
    return out
}

function snapshotRecordOf(
    body: Record<string, unknown>
): Record<string, unknown> {
    const nested =
        asRecord(body['snapshot']) ??
        asRecord(body['Snapshot']) ??
        asRecord(body['volume_snapshot'])
    return nested ?? body
}

function validateSnapshotObject(input: {
    readonly body: Record<string, unknown>
    readonly claims: WorkloadAssertionClaims
    readonly config: ResolvedConfig
    readonly resourceName: string
    readonly requireLabels: boolean
}): void {
    const record = snapshotRecordOf(input.body)
    const namespace =
        stringField(record, 'Namespace') ??
        stringField(record, 'namespace') ??
        stringField(input.body, 'Namespace') ??
        stringField(input.body, 'namespace')
    const expectedNamespace = input.config.namespace ?? 'default'
    if (namespace !== null && namespace !== expectedNamespace) {
        throw new NativeVolumeSnapshotError(
            'namespace_mismatch',
            `Nomad volume snapshot '${input.resourceName}' is in namespace '${namespace}', outside the bound namespace '${expectedNamespace}'`,
            409,
            {
                provider: 'nomad',
                dependency: 'NOMAD_NAMESPACE',
                manualPath: NOMAD_VOLUME_SNAPSHOT_MANUAL_PATH,
                expectedNamespace,
                actualNamespace: namespace,
            }
        )
    }
    const labels = labelsMapOf(record) ?? labelsMapOf(input.body)
    if (labels === null && !input.requireLabels) return
    assertSnapshotOwnership({
        existingLabels: labels,
        scope: snapshotScopeOf(input.claims),
        provider: 'nomad',
        resourceKind: 'volume_snapshot',
        resourceName: input.resourceName,
    })
}

type ParsedStatus = 'ready' | 'pending' | 'failed'

function parseStatus(record: Record<string, unknown>): {
    readonly status: ParsedStatus
    readonly message: string | null
} {
    const rawStatus =
        stringField(record, 'Status') ??
        stringField(record, 'status') ??
        stringField(record, 'State') ??
        stringField(record, 'state')
    const error =
        stringField(record, 'Error') ??
        stringField(record, 'error') ??
        stringField(record, 'LastError') ??
        stringField(record, 'last_error') ??
        asRecord(record['Error'])?.['message']
    const message =
        typeof error === 'string' && error.trim() !== '' ? error : null
    if (message !== null) return { status: 'failed', message }
    const normalized = (rawStatus ?? '').toLowerCase()
    if (
        [
            'ready',
            'complete',
            'completed',
            'available',
            'success',
            'succeeded',
        ].includes(normalized)
    ) {
        return { status: 'ready', message: null }
    }
    if (['failed', 'error', 'errored', 'invalid'].includes(normalized)) {
        return { status: 'failed', message: 'Nomad volume snapshot failed' }
    }
    return { status: 'pending', message: null }
}

function snapshotOutcomeOf(
    body: Record<string, unknown>,
    fallbackName: string
): NativeVolumeSnapshotOutcome {
    const record = snapshotRecordOf(body)
    const id =
        stringField(record, 'ID') ??
        stringField(record, 'Id') ??
        stringField(record, 'id') ??
        stringField(record, 'SnapshotID') ??
        stringField(record, 'snapshot_id') ??
        stringField(record, 'SnapshotName') ??
        stringField(record, 'snapshot_name')
    const name =
        stringField(record, 'Name') ??
        stringField(record, 'name') ??
        stringField(record, 'SnapshotName') ??
        stringField(record, 'snapshot_name') ??
        id ??
        fallbackName
    const uid =
        stringField(record, 'UID') ??
        stringField(record, 'Uid') ??
        stringField(record, 'uid') ??
        id
    const namespace =
        stringField(record, 'Namespace') ??
        stringField(record, 'namespace') ??
        null
    const parsed = parseStatus(record)
    const base = {
        externalNamespace: namespace,
        externalName: name,
        externalUid: uid,
        artifactRef: `nomad://volume-snapshot/${id ?? name}`,
        sizeBytes: parseBytes(
            record['SizeBytes'] ??
                record['size_bytes'] ??
                record['Size'] ??
                record['size']
        ),
        checksum:
            stringField(record, 'Checksum') ?? stringField(record, 'checksum'),
    }
    if (parsed.status === 'failed') {
        return {
            ...base,
            status: 'failed',
            message: parsed.message ?? 'Nomad volume snapshot failed',
        }
    }
    return {
        ...base,
        status: parsed.status,
        message:
            parsed.status === 'ready'
                ? 'Nomad volume snapshot is ready'
                : 'Nomad volume snapshot submitted; waiting for completion',
    }
}

function allocationUsesVolume(
    allocation: Record<string, unknown>,
    names: readonly string[]
): boolean {
    const wanted = new Set(names)
    const visit = (value: unknown): boolean => {
        if (Array.isArray(value)) return value.some(visit)
        const record = asRecord(value)
        if (record === null) return false
        for (const [key, entry] of Object.entries(record)) {
            if (
                wanted.has(key) &&
                (asRecord(entry) !== null || Array.isArray(entry))
            ) {
                return true
            }
            if (
                typeof entry === 'string' &&
                wanted.has(entry) &&
                /volume|claim|mount|source|name/i.test(key)
            ) {
                return true
            }
            if (visit(entry)) return true
        }
        return false
    }
    return visit(allocation)
}

function allocationRunning(allocation: Record<string, unknown>): boolean {
    const status =
        stringField(allocation, 'ClientStatus') ??
        stringField(allocation, 'client_status') ??
        stringField(allocation, 'Status') ??
        stringField(allocation, 'status')
    if (status === null) return true
    return status.toLowerCase() === 'running'
}

class NomadVolumeSnapshotAdapterImpl implements NomadVolumeSnapshotAdapterShape {
    private readonly fetchImpl: NomadVolumeSnapshotFetch
    private readonly env: NomadSnapshotEnvReader | undefined
    private readonly configOverrides: NomadVolumeSnapshotAdapterOptions['config']

    constructor(options: NomadVolumeSnapshotAdapterOptions = {}) {
        this.fetchImpl =
            options.fetchImpl ?? ((input, init) => fetch(input, init))
        this.env = options.env
        this.configOverrides = options.config
    }

    private envValue(key: string): string {
        const injected = this.env?.get(key)
        const value = injected ?? process.env[key] ?? ''
        return value.trim()
    }

    private resolveConfig(): Effect.Effect<Resolution> {
        return Effect.gen({ self: this }, function* () {
            const override = this.configOverrides ?? {}
            const rawAddress = (
                override.address ?? this.envValue('NOMAD_ADDR')
            ).trim()
            if (rawAddress === '') {
                return {
                    ok: false as const,
                    outcome: refusal(
                        'NOMAD_ADDR',
                        'Nomad volume snapshots are not configured: set NOMAD_ADDR (and NOMAD_TOKEN) or run the snapshot manually with `nomad volume snapshot`.'
                    ),
                }
            }
            let address: string
            try {
                const parsed = new URL(rawAddress)
                if (
                    (parsed.protocol !== 'http:' &&
                        parsed.protocol !== 'https:') ||
                    parsed.username !== '' ||
                    parsed.password !== ''
                ) {
                    throw new Error('invalid url')
                }
                address = parsed.toString().replace(/\/+$/, '')
            } catch {
                return {
                    ok: false as const,
                    outcome: refusal(
                        'NOMAD_ADDR',
                        `NOMAD_ADDR must be an absolute http/https URL without credentials (got '${rawAddress}')`
                    ),
                }
            }
            const token = (
                override.token ?? this.envValue('NOMAD_TOKEN')
            ).trim()
            if (token === '') {
                return {
                    ok: false as const,
                    outcome: refusal(
                        'NOMAD_TOKEN',
                        'Nomad volume snapshots are not configured: set NOMAD_TOKEN to a token allowed to manage volume snapshots in the bound namespace'
                    ),
                }
            }
            const hostVolume = (
                override.hostVolume ??
                this.envValue('NOMAD_VOLUME_SNAPSHOT_HOST_VOLUME')
            ).trim()
            if (hostVolume === '') {
                return {
                    ok: false as const,
                    outcome: refusal(
                        'nomad-host-volume',
                        'Nomad host volume/CSI snapshot target is not configured: set NOMAD_VOLUME_SNAPSHOT_HOST_VOLUME to the Nomad host volume (or configure a CSI snapshot-capable volume/plugin) for the workload, or take the snapshot manually with `nomad volume snapshot`'
                    ),
                }
            }
            let validatedHostVolume: string
            try {
                validatedHostVolume = validateNomadName(
                    hostVolume,
                    'NOMAD_VOLUME_SNAPSHOT_HOST_VOLUME'
                )
            } catch {
                return {
                    ok: false as const,
                    outcome: refusal(
                        'nomad-host-volume',
                        `NOMAD_VOLUME_SNAPSHOT_HOST_VOLUME '${hostVolume}' is not a valid Nomad volume name`
                    ),
                }
            }
            const namespaceRaw = (
                override.namespace ??
                this.envValue('NOMAD_NAMESPACE') ??
                ''
            ).trim()
            if (
                namespaceRaw !== '' &&
                (namespaceRaw.length > 128 ||
                    !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(namespaceRaw))
            ) {
                return {
                    ok: false as const,
                    outcome: refusal(
                        'NOMAD_NAMESPACE',
                        `Nomad namespace '${namespaceRaw}' is not valid`
                    ),
                }
            }
            const csiPlugin = (
                override.csiPlugin ??
                this.envValue('NOMAD_VOLUME_SNAPSHOT_CSI_PLUGIN')
            ).trim()
            return {
                ok: true as const,
                config: {
                    address,
                    token,
                    namespace: namespaceRaw === '' ? null : namespaceRaw,
                    hostVolume: validatedHostVolume,
                    csiPlugin: csiPlugin === '' ? null : csiPlugin,
                },
            }
        })
    }

    private pathWithNamespace(config: ResolvedConfig, path: string): string {
        if (config.namespace === null) return path
        return `${path}${path.includes('?') ? '&' : '?'}namespace=${encodeURIComponent(config.namespace)}`
    }

    private request(
        config: ResolvedConfig,
        method: 'GET' | 'POST' | 'DELETE',
        path: string,
        body?: Record<string, unknown>
    ): Effect.Effect<FetchedResponse> {
        const url = `${config.address}${this.pathWithNamespace(config, path)}`
        const init: RequestInit = {
            method,
            headers: {
                Accept: 'application/json',
                'X-Nomad-Token': config.token,
                ...(body === undefined
                    ? {}
                    : { 'Content-Type': 'application/json' }),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const response = await this.fetchImpl(url, init)
                return {
                    ok: response.ok,
                    status: response.status,
                    text: await response.text(),
                    networkError: null,
                }
            },
            catch: (error) => ({
                ok: false,
                status: 0,
                text: '',
                networkError:
                    error instanceof Error ? error.message : String(error),
            }),
        }).pipe(Effect.catch((error) => Effect.succeed(error)))
    }

    private parseRecord(
        response: FetchedResponse
    ): Record<string, unknown> | null {
        if (response.text.trim() === '') return null
        try {
            return asRecord(JSON.parse(response.text))
        } catch {
            return null
        }
    }

    private parseArray(response: FetchedResponse): unknown[] | null {
        if (response.text.trim() === '') return []
        try {
            const parsed: unknown = JSON.parse(response.text)
            if (Array.isArray(parsed)) return parsed
            const record = asRecord(parsed)
            if (record !== null && Array.isArray(record['items'])) {
                return record['items'] as unknown[]
            }
            return null
        } catch {
            return null
        }
    }

    private ensureEndpoint(
        config: ResolvedConfig
    ): Effect.Effect<NativeVolumeSnapshotOutcome | null> {
        return Effect.gen({ self: this }, function* () {
            const response = yield* this.request(
                config,
                'GET',
                '/v1/volume/snapshot'
            )
            if (response.ok) return null
            if (
                response.status === 404 ||
                response.status === 405 ||
                response.status === 501
            ) {
                return unsupportedEndpointOutcome(config)
            }
            return failed(
                errorResponseMessage('GET /v1/volume/snapshot', response)
            )
        })
    }

    private snapshotNameOf(input: NomadSnapshotBackupInput): string {
        if (
            input.snapshotRef !== undefined &&
            input.snapshotRef.trim() !== ''
        ) {
            return validateNomadName(input.snapshotRef, 'snapshotRef')
        }
        const scope = snapshotScopeOf(input.claims)
        const suffix =
            input.idempotencyKey !== undefined && input.idempotencyKey !== ''
                ? createHash('sha256')
                      .update(
                          canonicalJson({
                              scope,
                              volumeName: input.volumeName,
                              snapshotClass: input.snapshotClass ?? null,
                              idempotencyKey: input.idempotencyKey,
                          })
                      )
                      .digest('hex')
                      .slice(0, 8)
                : randomBytes(4).toString('hex')
        return validateNomadName(
            `snap-${shortId(scope.serviceId)}-${shortId(scope.deploymentId)}-${shortId(input.volumeName)}-${suffix}`,
            'snapshot name'
        )
    }

    private resolveSnapshotClass(
        requested: string | null | undefined
    ): Effect.Effect<string | null, NativeVolumeSnapshotError> {
        const value = (requested ?? '').trim()
        if (value === '') return Effect.succeed(null)
        if (
            value.length > 200 ||
            VOLUME_SNAPSHOT_CONTROL_CHAR_PATTERN.test(value)
        ) {
            return Effect.fail(
                new NativeVolumeSnapshotError(
                    'snapshot_class_invalid',
                    'snapshotClass must be at most 200 printable characters',
                    400,
                    {
                        provider: 'nomad',
                        dependency: null,
                        manualPath: NOMAD_VOLUME_SNAPSHOT_MANUAL_PATH,
                    }
                )
            )
        }
        return Effect.succeed(value)
    }

    backup(
        input: NomadSnapshotBackupInput
    ): ReturnType<NomadVolumeSnapshotAdapterShape['backup']> {
        return Effect.gen({ self: this }, function* () {
            const resolution = yield* this.resolveConfig()
            if (!resolution.ok) return resolution.outcome
            const config = resolution.config
            const volumeName = yield* attempt(() =>
                validateNomadName(input.volumeName, 'volumeName')
            )
            const snapshotClass = yield* this.resolveSnapshotClass(
                input.snapshotClass
            )
            const snapshotName = yield* attempt(() =>
                this.snapshotNameOf(input)
            )
            const supported = yield* this.ensureEndpoint(config)
            if (supported !== null) return supported
            const scope = snapshotScopeOf(input.claims)
            const labels = volumeSnapshotOwnershipLabels({
                scope,
                resourceKind: 'volume_snapshot',
                resourceName: snapshotName,
            })
            const payload: Record<string, unknown> = {
                Volume: volumeName,
                HostVolume: config.hostVolume,
                SnapshotName: snapshotName,
                ...(snapshotClass === null
                    ? {}
                    : { SnapshotClass: snapshotClass }),
                ...(config.csiPlugin === null
                    ? {}
                    : { PluginID: config.csiPlugin }),
                Labels: labels,
                Meta: labels,
            }
            const response = yield* this.request(
                config,
                'POST',
                '/v1/volume/snapshot',
                payload
            )
            if (
                response.status === 404 ||
                response.status === 405 ||
                response.status === 501
            ) {
                return unsupportedEndpointOutcome(config)
            }
            if (!response.ok) {
                return failed(
                    errorResponseMessage('POST /v1/volume/snapshot', response)
                )
            }
            const body = this.parseRecord(response)
            if (body === null) {
                return failed(
                    'Nomad API POST /v1/volume/snapshot returned invalid JSON'
                )
            }
            yield* attempt(() =>
                validateSnapshotObject({
                    body,
                    claims: input.claims,
                    config,
                    resourceName: snapshotName,
                    requireLabels:
                        response.status !== 201 && response.status !== 202,
                })
            )
            return snapshotOutcomeOf(body, snapshotName)
        })
    }

    restore(
        input: NomadSnapshotRestoreInput
    ): ReturnType<NomadVolumeSnapshotAdapterShape['restore']> {
        return Effect.gen({ self: this }, function* () {
            if (input.confirm !== true) {
                return yield* Effect.fail(
                    new NativeVolumeSnapshotError(
                        'confirmation_required',
                        'Volume restore requires confirm: true',
                        400,
                        {
                            provider: 'nomad',
                            dependency: null,
                            manualPath: NOMAD_VOLUME_SNAPSHOT_MANUAL_PATH,
                        }
                    )
                )
            }
            const resolution = yield* this.resolveConfig()
            if (!resolution.ok) return resolution.outcome
            const config = resolution.config
            const volumeName = yield* attempt(() =>
                validateNomadName(input.volumeName, 'volumeName')
            )
            const snapshotRef = yield* attempt(() =>
                validateNomadName(input.snapshotRef, 'snapshotRef')
            )
            const targetVolumeName = yield* attempt(() =>
                validateNomadName(input.targetVolumeName, 'targetVolumeName')
            )
            const supported = yield* this.ensureEndpoint(config)
            if (supported !== null) return supported
            const snapshotResponse = yield* this.request(
                config,
                'GET',
                `/v1/volume/snapshot/${encodeURIComponent(snapshotRef)}`
            )
            if (snapshotResponse.status === 404) {
                return yield* Effect.fail(
                    new NativeVolumeSnapshotError(
                        'volume_snapshot_not_found',
                        `Nomad volume snapshot '${snapshotRef}' was not found`,
                        404,
                        {
                            provider: 'nomad',
                            dependency: 'nomad-volume-snapshot',
                            manualPath: NOMAD_VOLUME_SNAPSHOT_MANUAL_PATH,
                        }
                    )
                )
            }
            if (
                snapshotResponse.status === 405 ||
                snapshotResponse.status === 501
            ) {
                return unsupportedEndpointOutcome(config)
            }
            if (!snapshotResponse.ok) {
                return failed(
                    errorResponseMessage(
                        'GET /v1/volume/snapshot',
                        snapshotResponse
                    )
                )
            }
            const snapshotBody = this.parseRecord(snapshotResponse)
            if (snapshotBody === null) {
                return failed(
                    'Nomad API GET /v1/volume/snapshot returned invalid JSON'
                )
            }
            yield* attempt(() =>
                validateSnapshotObject({
                    body: snapshotBody,
                    claims: input.claims,
                    config,
                    resourceName: snapshotRef,
                    requireLabels: true,
                })
            )
            const parsed = parseStatus(snapshotRecordOf(snapshotBody))
            if (parsed.status !== 'ready') {
                return yield* Effect.fail(
                    new NativeVolumeSnapshotError(
                        'volume_snapshot_not_ready',
                        `Nomad volume snapshot '${snapshotRef}' is ${parsed.status}`,
                        412,
                        {
                            provider: 'nomad',
                            dependency: 'nomad-volume-snapshot',
                            manualPath: NOMAD_VOLUME_SNAPSHOT_MANUAL_PATH,
                            snapshotRef,
                        }
                    )
                )
            }
            const allocationsResponse = yield* this.request(
                config,
                'GET',
                '/v1/allocations'
            )
            if (
                allocationsResponse.status === 404 ||
                allocationsResponse.status === 405 ||
                allocationsResponse.status === 501
            ) {
                return unsupportedEndpointOutcome(config)
            }
            if (!allocationsResponse.ok) {
                return failed(
                    errorResponseMessage(
                        'GET /v1/allocations',
                        allocationsResponse
                    )
                )
            }
            const allocations = this.parseArray(allocationsResponse)
            if (allocations === null) {
                return failed(
                    'Nomad API GET /v1/allocations returned invalid JSON'
                )
            }
            const busy = allocations
                .map(asRecord)
                .filter(
                    (alloc): alloc is Record<string, unknown> =>
                        alloc !== null &&
                        allocationRunning(alloc) &&
                        allocationUsesVolume(alloc, [
                            volumeName,
                            targetVolumeName,
                            config.hostVolume,
                        ])
                )
                .map(
                    (alloc) =>
                        stringField(alloc, 'Name') ??
                        stringField(alloc, 'ID') ??
                        'unknown'
                )
            if (busy.length > 0) {
                return yield* Effect.fail(
                    new NativeVolumeSnapshotError(
                        'volume_in_use',
                        `Volume '${targetVolumeName}' is in use by running allocation(s): ${busy.join(', ')}; stop the workload before restoring`,
                        409,
                        {
                            provider: 'nomad',
                            dependency: null,
                            manualPath:
                                'Stop the workload allocations mounting the target volume, wait for them to stop, then retry the restore.',
                            allocations: busy,
                            targetVolumeName,
                        }
                    )
                )
            }
            const scope = snapshotScopeOf(input.claims)
            const labels = volumeSnapshotOwnershipLabels({
                scope,
                resourceKind: 'volume_restore',
                resourceName: targetVolumeName,
            })
            const response = yield* this.request(
                config,
                'POST',
                '/v1/volume/restore',
                {
                    Volume: volumeName,
                    SnapshotID: snapshotRef,
                    TargetVolume: targetVolumeName,
                    HostVolume: config.hostVolume,
                    ...(config.csiPlugin === null
                        ? {}
                        : { PluginID: config.csiPlugin }),
                    Labels: labels,
                    Meta: labels,
                }
            )
            if (
                response.status === 404 ||
                response.status === 405 ||
                response.status === 501
            ) {
                return unsupportedEndpointOutcome(config)
            }
            if (!response.ok) {
                return failed(
                    errorResponseMessage('POST /v1/volume/restore', response)
                )
            }
            const body = this.parseRecord(response)
            if (body === null) {
                return failed(
                    'Nomad API POST /v1/volume/restore returned invalid JSON'
                )
            }
            yield* attempt(() =>
                validateSnapshotObject({
                    body,
                    claims: input.claims,
                    config,
                    resourceName: targetVolumeName,
                    requireLabels:
                        response.status !== 201 && response.status !== 202,
                })
            )
            return snapshotOutcomeOf(body, targetVolumeName)
        })
    }

    delete(
        input: NomadSnapshotDeleteInput
    ): ReturnType<NomadVolumeSnapshotAdapterShape['delete']> {
        return Effect.gen({ self: this }, function* () {
            const resolution = yield* this.resolveConfig()
            if (!resolution.ok) return resolution.outcome
            const config = resolution.config
            yield* attempt(() =>
                validateNomadName(input.volumeName, 'volumeName')
            )
            const snapshotRef = yield* attempt(() =>
                validateNomadName(input.snapshotRef, 'snapshotRef')
            )
            const expectedNamespace = config.namespace ?? 'default'
            if (
                input.externalNamespace !== undefined &&
                input.externalNamespace !== null &&
                input.externalNamespace !== expectedNamespace
            ) {
                return yield* Effect.fail(
                    new NativeVolumeSnapshotError(
                        'namespace_mismatch',
                        `Nomad volume snapshot namespace '${input.externalNamespace}' is outside the bound namespace '${expectedNamespace}'`,
                        409,
                        {
                            provider: 'nomad',
                            dependency: 'NOMAD_NAMESPACE',
                            manualPath: NOMAD_VOLUME_SNAPSHOT_MANUAL_PATH,
                        }
                    )
                )
            }
            const supported = yield* this.ensureEndpoint(config)
            if (supported !== null) return supported
            const snapshotPath = `/v1/volume/snapshot/${encodeURIComponent(snapshotRef)}`
            const current = yield* this.request(config, 'GET', snapshotPath)
            if (current.status === 404) {
                return {
                    status: 'ready',
                    externalNamespace: config.namespace,
                    externalName: snapshotRef,
                    externalUid: input.externalUid ?? null,
                    message:
                        'Nomad volume snapshot is already absent; delete is satisfied',
                }
            }
            if (current.status === 405 || current.status === 501) {
                return unsupportedEndpointOutcome(config)
            }
            if (!current.ok) {
                return failed(
                    errorResponseMessage('GET /v1/volume/snapshot', current)
                )
            }
            const body = this.parseRecord(current)
            if (body === null) {
                return failed(
                    'Nomad API GET /v1/volume/snapshot returned invalid JSON'
                )
            }
            yield* attempt(() =>
                validateSnapshotObject({
                    body,
                    claims: input.claims,
                    config,
                    resourceName: snapshotRef,
                    requireLabels: true,
                })
            )
            const record = snapshotRecordOf(body)
            const uid =
                stringField(record, 'ID') ??
                stringField(record, 'Id') ??
                stringField(record, 'id') ??
                stringField(record, 'UID') ??
                stringField(record, 'uid') ??
                input.externalUid ??
                null
            const removed = yield* this.request(config, 'DELETE', snapshotPath)
            if (removed.ok || removed.status === 404) {
                return {
                    status: 'ready',
                    externalNamespace:
                        stringField(record, 'Namespace') ??
                        stringField(record, 'namespace') ??
                        config.namespace,
                    externalName:
                        stringField(record, 'Name') ??
                        stringField(record, 'name') ??
                        snapshotRef,
                    externalUid: uid,
                    artifactRef: `nomad://volume-snapshot/${uid ?? snapshotRef}`,
                    message: 'Nomad volume snapshot deleted',
                }
            }
            if (removed.status === 405 || removed.status === 501) {
                return unsupportedEndpointOutcome(config)
            }
            return failed(
                errorResponseMessage('DELETE /v1/volume/snapshot', removed)
            )
        })
    }
}

export class NomadVolumeSnapshotAdapter extends Context.Service<
    NomadVolumeSnapshotAdapter,
    NomadVolumeSnapshotAdapterShape
>()('runtime/NomadVolumeSnapshotAdapter') {
    static readonly live = NomadVolumeSnapshotAdapterImpl
}
