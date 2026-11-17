/**
 * Swarm secrets and configs as product objects: create, list, rotate and mount
 * them on a running service.
 *
 * The engine's secret is immutable — "rotate" is therefore create-a-new-version,
 * repoint every service that mounted the old name, then drop the old object when
 * nothing references it. Secret DATA never leaves this service: the engine does
 * not return it on list/inspect and no response here adds it.
 */
import { Context, Effect } from 'effect'

import { DockerEngine, type DockerError } from '@deployer/docker'
import type {
    SwarmDataKind,
    SwarmDataMountBodyInput,
    SwarmDataRotateBodyInput,
    SwarmDataSummary,
    SwarmDataUnmountBodyInput,
} from '@deployer/runtime-contracts'

import { RuntimeInvalid, RuntimeNotFound } from '../../../../core/runtime.errors'

/** A `Secrets`/`Configs` entry as the engine returns it (only the fields we read). */
type MountedRef = { name?: unknown; id?: unknown }

const VERSION_SUFFIX = /-v(\d+)$/u

/** `api-token-v3` -> `api-token`. A name that is not versioned is its own base. */
export function swarmDataBaseName(name: string): string {
    return name.replace(VERSION_SUFFIX, '')
}

/**
 * The next name a rotation may use: the highest version among `existing` for
 * this base, plus one. Pure so a spec can pin it — a rotation that reused a name
 * would silently keep the old value mounted.
 */
export function nextSwarmDataName(
    name: string,
    existing: readonly string[]
): string {
    const base = swarmDataBaseName(name)
    const highest = existing.reduce((max, candidate) => {
        if (candidate !== base && swarmDataBaseName(candidate) !== base) {
            return max
        }
        const match = VERSION_SUFFIX.exec(candidate)
        return match ? Math.max(max, Number(match[1])) : max
    }, 0)
    return `${base}-v${String(highest + 1)}`
}

/** The mounted references of one kind in a service spec, defensive about shape. */
function readMountedRefs(spec: unknown, kind: SwarmDataKind): MountedRef[] {
    const containerSpec = record(record(record(spec)?.TaskTemplate)?.ContainerSpec)
    const refs = containerSpec?.[kind === 'secret' ? 'Secrets' : 'Configs']
    if (!Array.isArray(refs)) return []
    return refs.filter(
        (ref): ref is Record<string, unknown> =>
            typeof ref === 'object' && ref !== null
    ).map((ref) =>
        kind === 'secret'
            ? { name: ref.SecretName, id: ref.SecretID }
            : { name: ref.ConfigName, id: ref.ConfigID }
    )
}

function record(value: unknown): Record<string, unknown> | undefined {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : undefined
}

function nameOf(ref: MountedRef): string | undefined {
    return typeof ref.name === 'string' ? ref.name : undefined
}

function idOf(ref: MountedRef): string | undefined {
    return typeof ref.id === 'string' ? ref.id : undefined
}

/**
 * A copy of `spec` whose references to `source` are repointed to `target`.
 *
 * The ID is DROPPED, not copied: the engine resolves a reference by id first, so
 * keeping the old id would keep mounting the rotated-away object.
 */
export function repointServiceSpec(
    spec: unknown,
    kind: SwarmDataKind,
    source: { name: string; id?: string },
    target: string
): { spec: Record<string, unknown>; changed: boolean } {
    const root = record(spec) ?? {}
    const taskTemplate = record(root.TaskTemplate) ?? {}
    const containerSpec = record(taskTemplate.ContainerSpec) ?? {}
    const key = kind === 'secret' ? 'Secrets' : 'Configs'
    const refs: unknown[] = Array.isArray(containerSpec[key])
        ? containerSpec[key]
        : []
    const nameKey = kind === 'secret' ? 'SecretName' : 'ConfigName'
    const idKey = kind === 'secret' ? 'SecretID' : 'ConfigID'

    let changed = false
    const next = refs.map((ref) => {
        const value = record(ref)
        if (!value) return ref
        const matches =
            value[nameKey] === source.name ||
            (source.id !== undefined && value[idKey] === source.id)
        if (!matches) return ref
        changed = true
        const { [idKey]: _dropped, ...rest } = value
        return { ...rest, [nameKey]: target }
    })
    if (!changed) return { spec: root, changed }

    return {
        spec: {
            ...root,
            TaskTemplate: {
                ...taskTemplate,
                ContainerSpec: { ...containerSpec, [key]: next },
            },
        },
        changed,
    }
}

const describe = (error: DockerError): string =>
    'reason' in error && typeof error.reason === 'string'
        ? error.reason
        : 'resource' in error && typeof error.resource === 'string'
          ? `${error.resource} not found`
          : error.message

const toRuntimeError =
    (kind: SwarmDataKind, name: string) =>
    (error: DockerError | RuntimeNotFound) =>
        error._tag === 'RuntimeNotFound'
            ? error
            : error._tag === 'DockerNotFound'
              ? new RuntimeNotFound({
                    reason: `Swarm ${kind} '${name}' not found`,
                })
              : new RuntimeInvalid({ reason: describe(error) })

export type SwarmDataServiceShape = {
    readonly list: (
        kind: SwarmDataKind
    ) => Effect.Effect<SwarmDataSummary[], unknown, DockerEngine>
    readonly create: (input: {
        kind: SwarmDataKind
        name: string
        data: string
        labels?: Record<string, string>
    }) => Effect.Effect<SwarmDataSummary, unknown, DockerEngine>
    readonly remove: (
        kind: SwarmDataKind,
        name: string
    ) => Effect.Effect<void, unknown, DockerEngine>
    readonly rotate: (
        input: SwarmDataRotateBodyInput
    ) => Effect.Effect<
        { name: string; updatedServices: string[]; removedOld: boolean },
        unknown,
        DockerEngine
    >
    readonly mount: (
        input: SwarmDataMountBodyInput
    ) => Effect.Effect<
        { serviceName: string; mounted: string[] },
        unknown,
        DockerEngine
    >
    readonly unmount: (
        input: SwarmDataUnmountBodyInput
    ) => Effect.Effect<
        { serviceName: string; mounted: string[] },
        unknown,
        DockerEngine
    >
}

export class SwarmDataService extends Context.Service<
    SwarmDataService,
    SwarmDataServiceShape
>()('runtime/SwarmDataService') {
    static readonly live = class SwarmDataServiceImpl implements SwarmDataServiceShape {
        list = (kind: SwarmDataKind) =>
            Effect.gen(function* () {
                const docker = yield* DockerEngine
                const rows =
                    kind === 'secret'
                        ? yield* docker.swarmSecrets.list()
                        : yield* docker.swarmConfigs.list()
                return rows.map((row): SwarmDataSummary => ({
                    id: row.ID,
                    kind,
                    name: row.Spec.Name,
                    labels: row.Spec.Labels,
                    createdAt: row.CreatedAt,
                    updatedAt: row.UpdatedAt,
                }))
            })

        create = (input: {
            kind: SwarmDataKind
            name: string
            data: string
            labels?: Record<string, string>
        }) =>
            Effect.gen(function* () {
                const docker = yield* DockerEngine
                const options = {
                    name: input.name,
                    data: input.data,
                    labels: {
                        'deployer.managed': 'true',
                        ...input.labels,
                    },
                }
                const row =
                    input.kind === 'secret'
                        ? yield* docker.swarmSecrets.create(options)
                        : yield* docker.swarmConfigs.create(options)
                return {
                    id: row.ID,
                    kind: input.kind,
                    name: row.Spec.Name,
                    labels: row.Spec.Labels,
                    createdAt: row.CreatedAt,
                    updatedAt: row.UpdatedAt,
                }
            }).pipe(Effect.mapError(toRuntimeError(input.kind, input.name)))

        remove = (kind: SwarmDataKind, name: string) =>
            Effect.gen(function* () {
                const docker = yield* DockerEngine
                if (kind === 'secret') {
                    yield* docker.swarmSecrets.remove(name)
                } else {
                    yield* docker.swarmConfigs.remove(name)
                }
            }).pipe(Effect.mapError(toRuntimeError(kind, name)))

        rotate = (input: SwarmDataRotateBodyInput) =>
            Effect.gen(function* () {
                const docker = yield* DockerEngine
                const rows =
                    input.kind === 'secret'
                        ? yield* docker.swarmSecrets.list()
                        : yield* docker.swarmConfigs.list()
                const names = rows.map((row) => row.Spec.Name)
                if (!names.includes(input.name)) {
                    return yield* new RuntimeNotFound({
                        reason: `Swarm ${input.kind} '${input.name}' not found`,
                    })
                }
                const target = nextSwarmDataName(input.name, names)
                const created =
                    input.kind === 'secret'
                        ? yield* docker.swarmSecrets.create({
                              name: target,
                              data: input.data,
                              labels: { 'deployer.managed': 'true' },
                          })
                        : yield* docker.swarmConfigs.create({
                              name: target,
                              data: input.data,
                              labels: { 'deployer.managed': 'true' },
                          })

                const services = yield* docker.swarmServices.list()
                const updatedServices: string[] = []
                for (const service of services) {
                    const { spec, changed } = repointServiceSpec(
                        service.Spec,
                        input.kind,
                        { name: input.name },
                        target
                    )
                    if (!changed) continue
                    yield* docker.swarmServices.update(
                        service.Spec.Name,
                        service.Version.Index,
                        spec as never,
                        false
                    )
                    updatedServices.push(service.Spec.Name)
                }

                // The old object can only be dropped once no service still names
                // it; a failure here is the engine telling us exactly that.
                const stillMounted = (yield* docker.swarmServices.list()).some(
                    (service) =>
                        readMountedRefs(service.Spec, input.kind).some(
                            (ref) => nameOf(ref) === input.name
                        )
                )
                if (!stillMounted) {
                    if (input.kind === 'secret') {
                        yield* docker.swarmSecrets.remove(input.name)
                    } else {
                        yield* docker.swarmConfigs.remove(input.name)
                    }
                }
                return {
                    name: created.Spec.Name,
                    updatedServices,
                    removedOld: !stillMounted,
                }
            }).pipe(Effect.mapError(toRuntimeError(input.kind, input.name)))

        mount = (input: SwarmDataMountBodyInput) =>
            Effect.gen(function* () {
                const docker = yield* DockerEngine
                const service = yield* docker.swarmServices.inspect(
                    input.serviceName
                )
                const { spec, mounted } = writeMount(
                    service.Spec,
                    input,
                    'mount'
                )
                yield* docker.swarmServices.update(
                    input.serviceName,
                    service.Version.Index,
                    spec as never,
                    false
                )
                return { serviceName: input.serviceName, mounted }
            }).pipe(Effect.mapError(toRuntimeError(input.kind, input.name)))

        unmount = (input: SwarmDataUnmountBodyInput) =>
            Effect.gen(function* () {
                const docker = yield* DockerEngine
                const service = yield* docker.swarmServices.inspect(
                    input.serviceName
                )
                const { spec, mounted } = writeMount(
                    service.Spec,
                    { ...input, kind: input.kind },
                    'unmount'
                )
                yield* docker.swarmServices.update(
                    input.serviceName,
                    service.Version.Index,
                    spec as never,
                    false
                )
                return { serviceName: input.serviceName, mounted }
            }).pipe(Effect.mapError(toRuntimeError(input.kind, input.name)))
    }
}

/** Adds (or drops) one reference and returns the names still mounted at that path. */
function writeMount(
    spec: unknown,
    input: SwarmDataMountBodyInput | SwarmDataUnmountBodyInput,
    mode: 'mount' | 'unmount'
): { spec: Record<string, unknown>; mounted: string[] } {
    const root = record(spec) ?? {}
    const taskTemplate = record(root.TaskTemplate) ?? {}
    const containerSpec = record(taskTemplate.ContainerSpec) ?? {}
    const key = input.kind === 'secret' ? 'Secrets' : 'Configs'
    const nameKey = input.kind === 'secret' ? 'SecretName' : 'ConfigName'
    const refs: unknown[] = Array.isArray(containerSpec[key])
        ? containerSpec[key]
        : []

    const withoutTarget = refs.filter(
        (ref) =>
            nameOf(readRef(ref, input.kind)) !== input.name
    )
    const next =
        mode === 'mount'
            ? [
                  ...withoutTarget,
                  buildRef(input as SwarmDataMountBodyInput),
              ]
            : withoutTarget

    return {
        spec: {
            ...root,
            TaskTemplate: {
                ...taskTemplate,
                ContainerSpec: { ...containerSpec, [key]: next },
            },
        },
        mounted: next
            .map((ref: unknown) =>
                nameOf(readRef(ref, input.kind))
            )
            .filter((name): name is string => name !== undefined),
    }
}

function readRef(ref: unknown, kind: SwarmDataKind): MountedRef {
    const value = record(ref) ?? {}
    return kind === 'secret'
        ? { name: value.SecretName, id: value.SecretID }
        : { name: value.ConfigName, id: value.ConfigID }
}

function buildRef(input: SwarmDataMountBodyInput): Record<string, unknown> {
    const file = {
        Name: input.target ?? input.name,
        ...(input.kind === 'secret' && input.uid !== undefined
            ? { UID: input.uid }
            : {}),
        ...(input.kind === 'secret' && input.gid !== undefined
            ? { GID: input.gid }
            : {}),
        ...(input.mode !== undefined ? { Mode: input.mode } : {}),
    }
    return input.kind === 'secret'
        ? { SecretName: input.name, File: file }
        : { ConfigName: input.name, File: file }
}
