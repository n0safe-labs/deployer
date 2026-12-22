import { createHash, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import { Context, Effect } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import { NativeVolumeSnapshotError } from '../../../runtime-app/runtime-app.native-volume-snapshots.errors'
import {
    KUBERNETES_VOLUME_SNAPSHOT_MANUAL_PATH,
    VOLUME_SNAPSHOT_CONTROL_CHAR_PATTERN,
    asRecord,
    assertSnapshotOwnership,
    canonicalJson,
    sanitizeSnapshotMessage,
    shortId,
    snapshotScopeOf,
    stringField,
    validateKubernetesName,
    validateKubernetesNamespace,
    volumeSnapshotOwnershipLabels,
} from '../../../runtime-app/runtime-app.native-volume-snapshots.rules'

import type { NativeVolumeSnapshotOutcome } from '../../../runtime-app/runtime-app.native-volume-snapshots.port'

export type KubernetesVolumeSnapshotFetch = (
    input: string,
    init?: RequestInit & { readonly tls?: { readonly ca?: string } }
) => Promise<Response>

export type KubernetesSnapshotEnvReader = {
    readonly get: (key: string) => string | undefined
}

export type KubernetesVolumeSnapshotAdapterOptions = {
    readonly fetchImpl?: KubernetesVolumeSnapshotFetch
    readonly env?: KubernetesSnapshotEnvReader
    readonly config?: {
        readonly apiUrl?: string
        readonly token?: string
        readonly caCert?: string | null
        readonly caFile?: string | null
        readonly namespace?: string
        readonly storageClass?: string | null
        readonly snapshotClass?: string | null
        readonly restoreStorage?: string
    }
}

export type KubernetesSnapshotBackupInput = {
    readonly claims: WorkloadAssertionClaims
    readonly volumeName: string
    readonly snapshotClass?: string | null
    readonly idempotencyKey?: string
    readonly snapshotRef?: string
}

export type KubernetesSnapshotRestoreInput = {
    readonly claims: WorkloadAssertionClaims
    readonly volumeName: string
    readonly snapshotClass?: string | null
    readonly snapshotRef: string
    readonly targetVolumeName: string
    readonly confirm: boolean
}

export type KubernetesSnapshotDeleteInput = {
    readonly claims: WorkloadAssertionClaims
    readonly volumeName: string
    readonly snapshotRef: string
    readonly externalUid?: string | null
    readonly externalNamespace?: string | null
}

export type KubernetesVolumeSnapshotAdapterShape = {
    readonly backup: (
        input: KubernetesSnapshotBackupInput
    ) => Effect.Effect<NativeVolumeSnapshotOutcome, NativeVolumeSnapshotError>
    readonly restore: (
        input: KubernetesSnapshotRestoreInput
    ) => Effect.Effect<NativeVolumeSnapshotOutcome, NativeVolumeSnapshotError>
    readonly delete: (
        input: KubernetesSnapshotDeleteInput
    ) => Effect.Effect<NativeVolumeSnapshotOutcome, NativeVolumeSnapshotError>
}

type ResolvedConfig = {
    readonly apiUrl: string
    readonly token: string
    readonly ca: string | null
    readonly namespace: string
    readonly storageClass: string | null
    readonly defaultSnapshotClass: string | null
    readonly restoreStorage: string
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

const SNAPSHOT_API_GROUP = 'snapshot.storage.k8s.io/v1'

function refusal(
    dependency: string,
    message: string,
    manualPath = KUBERNETES_VOLUME_SNAPSHOT_MANUAL_PATH
): NativeVolumeSnapshotOutcome {
    return {
        status: 'refused',
        refusal: {
            code: 'k8s_volume_snapshot_unavailable',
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
                          provider: 'kubernetes',
                          dependency: null,
                          manualPath: KUBERNETES_VOLUME_SNAPSHOT_MANUAL_PATH,
                      }
                  ),
    })
}

function parseQuantityToBytes(raw: unknown): number {
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
        return Math.trunc(raw)
    }
    if (typeof raw !== 'string') return 0
    const match =
        /^([0-9]+(?:\.[0-9]+)?)(Ki|Mi|Gi|Ti|Pi|Ei|K|M|G|T|P|E)?$/.exec(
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
        P: 1_000_000_000_000_000,
        E: 1_000_000_000_000_000_000,
        Ki: 1024,
        Mi: 1024 ** 2,
        Gi: 1024 ** 3,
        Ti: 1024 ** 4,
        Pi: 1024 ** 5,
        Ei: 1024 ** 6,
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
        `Kubernetes API ${operation} failed with HTTP ${String(response.status)}${detail === '' ? '' : `: ${detail.slice(0, 200)}`}`
    )
}

function labelsOf(
    body: Record<string, unknown>
): Readonly<Record<string, string>> | null {
    const metadata = asRecord(body.metadata)
    const labels = asRecord(metadata?.labels)
    if (labels === null) return null
    const out: Record<string, string> = {}
    for (const [key, value] of Object.entries(labels)) {
        if (typeof value === 'string') out[key] = value
    }
    return out
}

function validateSnapshotObject(input: {
    readonly body: Record<string, unknown>
    readonly claims: WorkloadAssertionClaims
    readonly namespace: string
    readonly resourceName: string
    readonly requireLabels: boolean
}): void {
    const metadata = asRecord(input.body.metadata)
    const namespace = stringField(metadata, 'namespace')
    if (namespace !== null && namespace !== input.namespace) {
        throw new NativeVolumeSnapshotError(
            'namespace_mismatch',
            `VolumeSnapshot '${input.resourceName}' is in namespace '${namespace}', outside the bound namespace '${input.namespace}'`,
            409,
            {
                provider: 'kubernetes',
                dependency: 'KUBERNETES_NAMESPACE',
                manualPath: KUBERNETES_VOLUME_SNAPSHOT_MANUAL_PATH,
                expectedNamespace: input.namespace,
                actualNamespace: namespace,
            }
        )
    }
    const labels = labelsOf(input.body)
    if (labels === null && !input.requireLabels) {
        // A create response may omit labels in minimal servers; we sent ours.
        return
    }
    assertSnapshotOwnership({
        existingLabels: labels,
        scope: snapshotScopeOf(input.claims),
        provider: 'kubernetes',
        resourceKind: 'volumesnapshot',
        resourceName: input.resourceName,
    })
}

function snapshotOutcomeOf(
    body: Record<string, unknown>,
    config: ResolvedConfig,
    fallbackName: string
): NativeVolumeSnapshotOutcome {
    const metadata = asRecord(body.metadata)
    const status = asRecord(body.status)
    const error = asRecord(status?.error)
    const errorMessage = stringField(error, 'message')
    const name = stringField(metadata, 'name') ?? fallbackName
    const namespace = stringField(metadata, 'namespace') ?? config.namespace
    const uid = stringField(metadata, 'uid')
    const readyToUse = status?.readyToUse === true
    const base = {
        externalNamespace: namespace,
        externalName: name,
        externalUid: uid,
        artifactRef: `k8s://${namespace}/volumesnapshot/${name}`,
        sizeBytes: parseQuantityToBytes(status?.restoreSize),
        checksum: null,
    }
    if (errorMessage !== null) {
        return { ...base, status: 'failed', message: errorMessage }
    }
    return {
        ...base,
        status: readyToUse ? 'ready' : 'pending',
        message: readyToUse
            ? 'VolumeSnapshot is ready'
            : 'VolumeSnapshot created; waiting for the CSI driver',
    }
}

function pvcOutcomeOf(
    body: Record<string, unknown>,
    config: ResolvedConfig,
    fallbackName: string
): NativeVolumeSnapshotOutcome {
    const metadata = asRecord(body.metadata)
    const status = asRecord(body.status)
    const name = stringField(metadata, 'name') ?? fallbackName
    const namespace = stringField(metadata, 'namespace') ?? config.namespace
    const uid = stringField(metadata, 'uid')
    const capacityRaw = asRecord(status?.capacity)?.['storage']
    const phase = stringField(status, 'phase')
    const bound = phase === 'Bound'
    return {
        status: bound ? 'ready' : 'pending',
        externalNamespace: namespace,
        externalName: name,
        externalUid: uid,
        artifactRef: `k8s://${namespace}/persistentvolumeclaim/${name}`,
        sizeBytes: parseQuantityToBytes(capacityRaw),
        checksum: null,
        message: bound
            ? 'PersistentVolumeClaim restored from VolumeSnapshot'
            : 'PersistentVolumeClaim restore created; waiting for provisioning',
    }
}

class KubernetesVolumeSnapshotAdapterImpl implements KubernetesVolumeSnapshotAdapterShape {
    private readonly fetchImpl: KubernetesVolumeSnapshotFetch
    private readonly env: KubernetesSnapshotEnvReader | undefined
    private readonly configOverrides: KubernetesVolumeSnapshotAdapterOptions['config']

    constructor(options: KubernetesVolumeSnapshotAdapterOptions = {}) {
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
            const apiUrl = (
                override.apiUrl ?? this.envValue('KUBERNETES_API_URL')
            ).trim()
            if (apiUrl === '') {
                return {
                    ok: false as const,
                    outcome: refusal(
                        'KUBERNETES_API_URL',
                        'Kubernetes volume snapshots are not configured: set KUBERNETES_API_URL (and KUBERNETES_TOKEN) or configure a bound Kubernetes cluster; otherwise use the kubectl path.'
                    ),
                }
            }
            let parsedUrl: URL
            try {
                parsedUrl = new URL(apiUrl)
            } catch {
                return {
                    ok: false as const,
                    outcome: refusal(
                        'KUBERNETES_API_URL',
                        `KUBERNETES_API_URL must be an absolute http/https URL (got '${apiUrl}')`
                    ),
                }
            }
            if (
                (parsedUrl.protocol !== 'http:' &&
                    parsedUrl.protocol !== 'https:') ||
                parsedUrl.username !== '' ||
                parsedUrl.password !== ''
            ) {
                return {
                    ok: false as const,
                    outcome: refusal(
                        'KUBERNETES_API_URL',
                        'KUBERNETES_API_URL must be an absolute http/https URL without credentials'
                    ),
                }
            }
            const token = (
                override.token ?? this.envValue('KUBERNETES_TOKEN')
            ).trim()
            if (token === '') {
                return {
                    ok: false as const,
                    outcome: refusal(
                        'KUBERNETES_TOKEN',
                        'Kubernetes volume snapshots are not configured: set KUBERNETES_TOKEN to a service-account token allowed to manage snapshot.storage.k8s.io in the bound namespace'
                    ),
                }
            }
            const rawNamespace = (
                override.namespace ??
                this.envValue('KUBERNETES_NAMESPACE') ??
                ''
            ).trim()
            if (rawNamespace === '') {
                return {
                    ok: false as const,
                    outcome: refusal(
                        'kubernetes-namespace',
                        'A bound Kubernetes namespace is required for volume snapshots: set KUBERNETES_NAMESPACE to the workload namespace'
                    ),
                }
            }
            let namespace: string
            try {
                namespace = validateKubernetesNamespace(rawNamespace)
            } catch (error) {
                return {
                    ok: false as const,
                    outcome: refusal(
                        'KUBERNETES_NAMESPACE',
                        error instanceof Error
                            ? error.message
                            : 'Kubernetes namespace is invalid'
                    ),
                }
            }
            const caFile =
                override.caFile ?? this.envValue('KUBERNETES_CA_FILE')
            let ca =
                (
                    override.caCert ?? this.envValue('KUBERNETES_CA_CERT')
                ).trim() || null
            if (ca === null && caFile !== '') {
                const loaded = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await readFile(caFile, 'utf8')
                        signal.throwIfAborted()
                        return result
                    },
                    catch: () => null,
                }).pipe(Effect.catch(() => Effect.succeed(null)))
                if (loaded === null) {
                    return {
                        ok: false as const,
                        outcome: refusal(
                            'KUBERNETES_CA_FILE',
                            `Kubernetes CA file '${caFile}' could not be read`
                        ),
                    }
                }
                ca = loaded.trim() === '' ? null : loaded
            }
            const storageClassRaw = (
                override.storageClass ??
                this.envValue('KUBERNETES_STORAGE_CLASS')
            ).trim()
            const snapshotClassRaw = (
                override.snapshotClass ??
                this.envValue('KUBERNETES_VOLUME_SNAPSHOT_CLASS')
            ).trim()
            const restoreStorage = (
                override.restoreStorage ??
                this.envValue('KUBERNETES_VOLUME_RESTORE_STORAGE') ??
                '1Gi'
            ).trim()
            return {
                ok: true as const,
                config: {
                    apiUrl: parsedUrl.toString().replace(/\/+$/, ''),
                    token,
                    ca,
                    namespace,
                    storageClass:
                        storageClassRaw === '' ? null : storageClassRaw,
                    defaultSnapshotClass:
                        snapshotClassRaw === '' ? null : snapshotClassRaw,
                    restoreStorage:
                        restoreStorage === '' ? '1Gi' : restoreStorage,
                },
            }
        })
    }

    private request(
        config: ResolvedConfig,
        method: 'GET' | 'POST' | 'DELETE',
        path: string,
        body?: Record<string, unknown>
    ): Effect.Effect<FetchedResponse> {
        const url = `${config.apiUrl}${path}`
        const init: RequestInit & { readonly tls?: { readonly ca?: string } } =
            {
                method,
                headers: {
                    Accept: 'application/json',
                    Authorization: `Bearer ${config.token}`,
                    ...(body === undefined
                        ? {}
                        : { 'Content-Type': 'application/json' }),
                },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                ...(config.ca === null ? {} : { tls: { ca: config.ca } }),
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

    private ensureCrd(
        config: ResolvedConfig
    ): Effect.Effect<NativeVolumeSnapshotOutcome | null, never, never> {
        return Effect.gen({ self: this }, function* () {
            const response = yield* this.request(
                config,
                'GET',
                `/apis/${SNAPSHOT_API_GROUP}`
            )
            if (response.ok) return null
            if (response.status === 404 || response.status === 405) {
                return refusal(
                    'k8s-volume-snapshot',
                    'The Kubernetes VolumeSnapshot API (snapshot.storage.k8s.io/v1 VolumeSnapshot CRD) is not available in this cluster; install the VolumeSnapshot CRD and a CSI snapshot driver, or take the snapshot manually with kubectl'
                )
            }
            return failed(
                errorResponseMessage(
                    'GET /apis/snapshot.storage.k8s.io/v1',
                    response
                )
            )
        })
    }

    private resolveSnapshotClass(
        config: ResolvedConfig,
        requested: string | null | undefined
    ): Effect.Effect<
        string | NativeVolumeSnapshotOutcome,
        NativeVolumeSnapshotError
    > {
        const candidate = (
            requested ??
            config.defaultSnapshotClass ??
            ''
        ).trim()
        if (candidate === '') {
            return Effect.succeed(
                refusal(
                    'kubernetes-storage-class',
                    'No VolumeSnapshotClass is configured: provide snapshotClass or set KUBERNETES_VOLUME_SNAPSHOT_CLASS to the CSI snapshot class for the bound storage class',
                    KUBERNETES_VOLUME_SNAPSHOT_MANUAL_PATH
                )
            )
        }
        if (
            candidate.length > 200 ||
            VOLUME_SNAPSHOT_CONTROL_CHAR_PATTERN.test(candidate)
        ) {
            return Effect.fail(
                new NativeVolumeSnapshotError(
                    'snapshot_class_invalid',
                    'snapshotClass must be at most 200 printable characters',
                    400,
                    {
                        provider: 'kubernetes',
                        dependency: 'KUBERNETES_VOLUME_SNAPSHOT_CLASS',
                        manualPath: KUBERNETES_VOLUME_SNAPSHOT_MANUAL_PATH,
                    }
                )
            )
        }
        return Effect.succeed(candidate)
    }

    private snapshotNameOf(input: KubernetesSnapshotBackupInput): string {
        if (
            input.snapshotRef !== undefined &&
            input.snapshotRef.trim() !== ''
        ) {
            return validateKubernetesName(input.snapshotRef, 'snapshotRef')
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
        return validateKubernetesName(
            `snap-${shortId(scope.serviceId)}-${shortId(scope.deploymentId)}-${shortId(input.volumeName)}-${suffix}`,
            'snapshot name'
        )
    }

    backup(
        input: KubernetesSnapshotBackupInput
    ): ReturnType<KubernetesVolumeSnapshotAdapterShape['backup']> {
        return Effect.gen({ self: this }, function* () {
            const resolution = yield* this.resolveConfig()
            if (!resolution.ok) return resolution.outcome
            const config = resolution.config
            const volumeName = yield* attempt(() =>
                validateKubernetesName(input.volumeName, 'volumeName')
            )
            const snapshotClassResolved = yield* this.resolveSnapshotClass(
                config,
                input.snapshotClass
            )
            if (typeof snapshotClassResolved !== 'string') {
                return snapshotClassResolved
            }
            const snapshotClass = snapshotClassResolved
            const snapshotName = yield* attempt(() =>
                this.snapshotNameOf(input)
            )
            const crd = yield* this.ensureCrd(config)
            if (crd !== null) return crd
            const scope = snapshotScopeOf(input.claims)
            const labels = volumeSnapshotOwnershipLabels({
                scope,
                resourceKind: 'volumesnapshot',
                resourceName: snapshotName,
            })
            const manifest: Record<string, unknown> = {
                apiVersion: 'snapshot.storage.k8s.io/v1',
                kind: 'VolumeSnapshot',
                metadata: {
                    name: snapshotName,
                    namespace: config.namespace,
                    labels,
                },
                spec: {
                    source: { persistentVolumeClaimName: volumeName },
                    volumeSnapshotClassName: snapshotClass,
                },
            }
            const path = `/apis/${SNAPSHOT_API_GROUP}/namespaces/${encodeURIComponent(config.namespace)}/volumesnapshots`
            let response = yield* this.request(config, 'POST', path, manifest)
            if (
                !response.ok &&
                (response.status === 404 || response.status === 405)
            ) {
                return refusal(
                    'k8s-volume-snapshot',
                    'Kubernetes API does not expose volumesnapshots: the VolumeSnapshot CRD (snapshot.storage.k8s.io/v1) or its CSI driver is unavailable; install the CRD/driver or take the snapshot manually with kubectl'
                )
            }
            if (response.status === 409) {
                const existing = yield* this.request(
                    config,
                    'GET',
                    `${path}/${encodeURIComponent(snapshotName)}`
                )
                if (!existing.ok) {
                    return failed(
                        errorResponseMessage('GET volumesnapshot', existing)
                    )
                }
                response = existing
            }
            if (!response.ok) {
                return failed(
                    errorResponseMessage('POST volumesnapshots', response)
                )
            }
            const body = this.parseRecord(response)
            if (body === null) {
                return failed(
                    'Kubernetes API POST volumesnapshots returned invalid JSON'
                )
            }
            yield* attempt(() =>
                validateSnapshotObject({
                    body,
                    claims: input.claims,
                    namespace: config.namespace,
                    resourceName: snapshotName,
                    requireLabels:
                        response.text.trim() !== '' && response.status !== 201,
                })
            )
            return snapshotOutcomeOf(body, config, snapshotName)
        })
    }

    restore(
        input: KubernetesSnapshotRestoreInput
    ): ReturnType<KubernetesVolumeSnapshotAdapterShape['restore']> {
        return Effect.gen({ self: this }, function* () {
            if (input.confirm !== true) {
                return yield* Effect.fail(
                    new NativeVolumeSnapshotError(
                        'confirmation_required',
                        'Volume restore requires confirm: true',
                        400,
                        {
                            provider: 'kubernetes',
                            dependency: null,
                            manualPath: KUBERNETES_VOLUME_SNAPSHOT_MANUAL_PATH,
                        }
                    )
                )
            }
            const resolution = yield* this.resolveConfig()
            if (!resolution.ok) return resolution.outcome
            const config = resolution.config
            const volumeName = yield* attempt(() =>
                validateKubernetesName(input.volumeName, 'volumeName')
            )
            const snapshotRef = yield* attempt(() =>
                validateKubernetesName(input.snapshotRef, 'snapshotRef')
            )
            const targetVolumeName = yield* attempt(() =>
                validateKubernetesName(
                    input.targetVolumeName,
                    'targetVolumeName'
                )
            )
            const scope = snapshotScopeOf(input.claims)
            const crd = yield* this.ensureCrd(config)
            if (crd !== null) return crd
            const snapshotPath = `/apis/${SNAPSHOT_API_GROUP}/namespaces/${encodeURIComponent(config.namespace)}/volumesnapshots/${encodeURIComponent(snapshotRef)}`
            const snapshotResponse = yield* this.request(
                config,
                'GET',
                snapshotPath
            )
            if (snapshotResponse.status === 404) {
                return yield* Effect.fail(
                    new NativeVolumeSnapshotError(
                        'volume_snapshot_not_found',
                        `VolumeSnapshot '${snapshotRef}' was not found in namespace '${config.namespace}'`,
                        404,
                        {
                            provider: 'kubernetes',
                            dependency: 'k8s-volume-snapshot',
                            manualPath: KUBERNETES_VOLUME_SNAPSHOT_MANUAL_PATH,
                        }
                    )
                )
            }
            if (!snapshotResponse.ok) {
                return failed(
                    errorResponseMessage('GET volumesnapshot', snapshotResponse)
                )
            }
            const snapshotBody = this.parseRecord(snapshotResponse)
            if (snapshotBody === null) {
                return failed(
                    'Kubernetes API GET volumesnapshot returned invalid JSON'
                )
            }
            yield* attempt(() =>
                validateSnapshotObject({
                    body: snapshotBody,
                    claims: input.claims,
                    namespace: config.namespace,
                    resourceName: snapshotRef,
                    requireLabels: true,
                })
            )
            const snapshotStatus = asRecord(snapshotBody.status)
            if (snapshotStatus?.readyToUse !== true) {
                return yield* Effect.fail(
                    new NativeVolumeSnapshotError(
                        'volume_snapshot_not_ready',
                        `VolumeSnapshot '${snapshotRef}' is not readyToUse`,
                        412,
                        {
                            provider: 'kubernetes',
                            dependency: 'k8s-volume-snapshot',
                            manualPath: KUBERNETES_VOLUME_SNAPSHOT_MANUAL_PATH,
                            snapshotRef,
                        }
                    )
                )
            }

            const podsResponse = yield* this.request(
                config,
                'GET',
                `/api/v1/namespaces/${encodeURIComponent(config.namespace)}/pods`
            )
            if (!podsResponse.ok) {
                return failed(errorResponseMessage('GET pods', podsResponse))
            }
            const podsBody = this.parseRecord(podsResponse)
            const items = Array.isArray(podsBody?.['items'])
                ? (podsBody['items'] as unknown[])
                : []
            const busyPods: string[] = []
            for (const item of items) {
                const pod = asRecord(item)
                if (pod === null) continue
                const spec = asRecord(pod.spec)
                const volumes = Array.isArray(spec?.volumes)
                    ? (spec.volumes as unknown[])
                    : []
                const usesTarget = volumes.some((entry) => {
                    const volume = asRecord(entry)
                    const claim = asRecord(volume?.persistentVolumeClaim)
                    return (
                        stringField(claim, 'claimName') === targetVolumeName ||
                        stringField(claim, 'claimName') === volumeName
                    )
                })
                if (!usesTarget) continue
                const status = asRecord(pod.status)
                const phase = stringField(status, 'phase')
                const running =
                    phase === null ||
                    (phase !== 'Succeeded' && phase !== 'Failed')
                if (running) {
                    const metadata = asRecord(pod.metadata)
                    const podName = stringField(metadata, 'name')
                    if (podName !== null) busyPods.push(podName)
                    else busyPods.push('unknown')
                }
            }
            if (busyPods.length > 0) {
                return yield* Effect.fail(
                    new NativeVolumeSnapshotError(
                        'volume_in_use',
                        `Volume '${targetVolumeName}' is in use by running pod(s): ${busyPods.join(', ')}; stop the workload before restoring`,
                        409,
                        {
                            provider: 'kubernetes',
                            dependency: null,
                            manualPath:
                                'Stop the workload pods mounting the target volume, wait for them to exit, then retry the restore.',
                            pods: busyPods,
                            targetVolumeName,
                        }
                    )
                )
            }

            const pvcPath = `/api/v1/namespaces/${encodeURIComponent(config.namespace)}/persistentvolumeclaims/${encodeURIComponent(targetVolumeName)}`
            const existingPvc = yield* this.request(config, 'GET', pvcPath)
            if (existingPvc.ok) {
                return yield* Effect.fail(
                    new NativeVolumeSnapshotError(
                        'volume_restore_target_exists',
                        `PersistentVolumeClaim '${targetVolumeName}' already exists in namespace '${config.namespace}'`,
                        409,
                        {
                            provider: 'kubernetes',
                            dependency: null,
                            manualPath:
                                'Choose a new targetVolumeName or delete the existing PVC after stopping its pods, then retry the restore.',
                            targetVolumeName,
                        }
                    )
                )
            }
            if (existingPvc.status !== 404) {
                return failed(errorResponseMessage('GET pvc', existingPvc))
            }

            const labels = volumeSnapshotOwnershipLabels({
                scope,
                resourceKind: 'volume_restore',
                resourceName: targetVolumeName,
            })
            const pvcManifest: Record<string, unknown> = {
                apiVersion: 'v1',
                kind: 'PersistentVolumeClaim',
                metadata: {
                    name: targetVolumeName,
                    namespace: config.namespace,
                    labels,
                },
                spec: {
                    accessModes: ['ReadWriteOnce'],
                    ...(config.storageClass === null
                        ? {}
                        : { storageClassName: config.storageClass }),
                    resources: {
                        requests: { storage: config.restoreStorage },
                    },
                    dataSource: {
                        apiGroup: 'snapshot.storage.k8s.io',
                        kind: 'VolumeSnapshot',
                        name: snapshotRef,
                    },
                },
            }
            const createPath = `/api/v1/namespaces/${encodeURIComponent(config.namespace)}/persistentvolumeclaims`
            const created = yield* this.request(
                config,
                'POST',
                createPath,
                pvcManifest
            )
            if (created.status === 409) {
                return yield* Effect.fail(
                    new NativeVolumeSnapshotError(
                        'volume_restore_target_exists',
                        `PersistentVolumeClaim '${targetVolumeName}' already exists in namespace '${config.namespace}'`,
                        409,
                        {
                            provider: 'kubernetes',
                            dependency: null,
                            manualPath:
                                'Choose a new targetVolumeName or delete the existing PVC after stopping its pods, then retry the restore.',
                            targetVolumeName,
                        }
                    )
                )
            }
            if (!created.ok) {
                return failed(errorResponseMessage('POST pvc', created))
            }
            const pvcBody = this.parseRecord(created)
            if (pvcBody === null) {
                return failed(
                    'Kubernetes API POST persistentvolumeclaims returned invalid JSON'
                )
            }
            yield* attempt(() =>
                validateSnapshotObject({
                    body: pvcBody,
                    claims: input.claims,
                    namespace: config.namespace,
                    resourceName: targetVolumeName,
                    requireLabels: false,
                })
            )
            return pvcOutcomeOf(pvcBody, config, targetVolumeName)
        })
    }

    delete(
        input: KubernetesSnapshotDeleteInput
    ): ReturnType<KubernetesVolumeSnapshotAdapterShape['delete']> {
        return Effect.gen({ self: this }, function* () {
            const resolution = yield* this.resolveConfig()
            if (!resolution.ok) return resolution.outcome
            const config = resolution.config
            yield* attempt(() =>
                validateKubernetesName(input.volumeName, 'volumeName')
            )
            const snapshotRef = yield* attempt(() =>
                validateKubernetesName(input.snapshotRef, 'snapshotRef')
            )
            if (
                input.externalNamespace !== undefined &&
                input.externalNamespace !== null &&
                input.externalNamespace !== config.namespace
            ) {
                return yield* Effect.fail(
                    new NativeVolumeSnapshotError(
                        'namespace_mismatch',
                        `VolumeSnapshot namespace '${input.externalNamespace}' is outside the bound namespace '${config.namespace}'`,
                        409,
                        {
                            provider: 'kubernetes',
                            dependency: 'KUBERNETES_NAMESPACE',
                            manualPath: KUBERNETES_VOLUME_SNAPSHOT_MANUAL_PATH,
                        }
                    )
                )
            }
            const crd = yield* this.ensureCrd(config)
            if (crd !== null) return crd
            const snapshotPath = `/apis/${SNAPSHOT_API_GROUP}/namespaces/${encodeURIComponent(config.namespace)}/volumesnapshots/${encodeURIComponent(snapshotRef)}`
            const current = yield* this.request(config, 'GET', snapshotPath)
            if (current.status === 404) {
                return {
                    status: 'ready',
                    externalNamespace: config.namespace,
                    externalName: snapshotRef,
                    externalUid: input.externalUid ?? null,
                    message:
                        'VolumeSnapshot is already absent; delete is satisfied',
                }
            }
            if (current.status === 405) {
                return refusal(
                    'k8s-volume-snapshot',
                    'Kubernetes API does not expose volumesnapshots: the VolumeSnapshot CRD is unavailable'
                )
            }
            if (!current.ok) {
                return failed(
                    errorResponseMessage('GET volumesnapshot', current)
                )
            }
            const body = this.parseRecord(current)
            if (body === null) {
                return failed(
                    'Kubernetes API GET volumesnapshot returned invalid JSON'
                )
            }
            yield* attempt(() =>
                validateSnapshotObject({
                    body,
                    claims: input.claims,
                    namespace: config.namespace,
                    resourceName: snapshotRef,
                    requireLabels: true,
                })
            )
            const metadata = asRecord(body.metadata)
            const uid = stringField(metadata, 'uid')
            if (uid === null) {
                return yield* Effect.fail(
                    new NativeVolumeSnapshotError(
                        'volume_snapshot_uid_missing',
                        `VolumeSnapshot '${snapshotRef}' has no metadata.uid; refusing an unconditional delete`,
                        412,
                        {
                            provider: 'kubernetes',
                            dependency: 'k8s-volume-snapshot',
                            manualPath: KUBERNETES_VOLUME_SNAPSHOT_MANUAL_PATH,
                        }
                    )
                )
            }
            if (
                input.externalUid !== undefined &&
                input.externalUid !== null &&
                input.externalUid !== '' &&
                input.externalUid !== uid
            ) {
                return yield* Effect.fail(
                    new NativeVolumeSnapshotError(
                        'volume_snapshot_uid_mismatch',
                        `VolumeSnapshot '${snapshotRef}' UID changed (expected '${input.externalUid}', got '${uid}'); refusing to delete a replaced resource`,
                        409,
                        {
                            provider: 'kubernetes',
                            dependency: 'k8s-volume-snapshot',
                            manualPath: KUBERNETES_VOLUME_SNAPSHOT_MANUAL_PATH,
                            expectedUid: input.externalUid,
                            actualUid: uid,
                        }
                    )
                )
            }
            const removed = yield* this.request(
                config,
                'DELETE',
                snapshotPath,
                {
                    propagationPolicy: 'Background',
                    preconditions: { uid },
                }
            )
            if (removed.ok || removed.status === 404) {
                return {
                    status: 'ready',
                    externalNamespace: config.namespace,
                    externalName: snapshotRef,
                    externalUid: uid,
                    artifactRef: `k8s://${config.namespace}/volumesnapshot/${snapshotRef}`,
                    message: 'VolumeSnapshot deleted',
                }
            }
            if (removed.status === 405) {
                return refusal(
                    'k8s-volume-snapshot',
                    'Kubernetes API does not support VolumeSnapshot deletion (CRD unavailable)'
                )
            }
            if (removed.status === 409) {
                return yield* Effect.fail(
                    new NativeVolumeSnapshotError(
                        'volume_snapshot_uid_mismatch',
                        `VolumeSnapshot '${snapshotRef}' delete precondition failed; the resource was replaced`,
                        409,
                        {
                            provider: 'kubernetes',
                            dependency: 'k8s-volume-snapshot',
                            manualPath: KUBERNETES_VOLUME_SNAPSHOT_MANUAL_PATH,
                            expectedUid: uid,
                        }
                    )
                )
            }
            return failed(
                errorResponseMessage('DELETE volumesnapshot', removed)
            )
        })
    }
}

export class KubernetesVolumeSnapshotAdapter extends Context.Service<
    KubernetesVolumeSnapshotAdapter,
    KubernetesVolumeSnapshotAdapterShape
>()('runtime/KubernetesVolumeSnapshotAdapter') {
    static readonly live = KubernetesVolumeSnapshotAdapterImpl
}

export { parseQuantityToBytes }
