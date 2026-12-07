import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

import {
    POD_PRIMARY_CONTAINER_NAME,
    composeModelSchema,
    type ComposeModel,
    type ComposeServiceModel,
    type ServiceConfigFile,
    type ServiceSidecar,
} from '@deployer/contracts-entities'

/** `512m`, `1g` → bytes; unparseable values are left out instead of guessed. */
function parseMemoryBytes(value: string | undefined): number | undefined {
    if (!value) return undefined
    const match = /^(\d+(?:\.\d+)?)\s*([kmg])?$/i.exec(value.trim())
    if (!match) return undefined
    const amount = Number(match[1])
    if (!Number.isFinite(amount) || amount <= 0) return undefined
    const unit = (match[2] ?? '').toLowerCase()
    const multiplier =
        unit === 'g'
            ? 1024 ** 3
            : unit === 'm'
              ? 1024 ** 2
              : unit === 'k'
                ? 1024
                : 1
    return Math.trunc(amount * multiplier)
}

/** `0.5` → the fractional CPU count the compose model carries. */
function parseCpuCount(value: string | undefined): number | undefined {
    if (!value) return undefined
    const amount = Number(value.trim())
    return Number.isFinite(amount) && amount > 0 ? amount : undefined
}

/** The per-deployment directory config files are written into before the bind mount. */
export function podConfigDirectory(
    workspaceDir: string,
    deploymentId: string
): string {
    return path.join(
        workspaceDir,
        `deployment-${deploymentId}`,
        '.deployer-pod-config'
    )
}

/**
 * Write every config file to the per-deployment directory. The returned map is
 * `mount target → host path`; the compose model binds that path read-only.
 */
export async function writePodConfigFiles(
    directory: string,
    files: readonly ServiceConfigFile[]
): Promise<ReadonlyMap<string, string>> {
    await mkdir(directory, { recursive: true })
    const sources = new Map<string, string>()
    for (const [index, file] of files.entries()) {
        // `name` is validated as a safe filename fragment by the schema.
        const source = path.join(directory, `${String(index)}-${file.name}`)
        await writeFile(source, file.content, { encoding: 'utf8', mode: 0o444 })
        sources.set(file.target, source)
    }
    return sources
}

/**
 * A service declared as a pod is rendered as a compose model instead of read
 * from a file: the primary container plus each sidecar are services on the
 * shared `default` network (the composer then attaches the platform overlay),
 * with no `depends_on` so they start together. Every config file is a
 * read-only bind mount in every container of the pod.
 */
export function buildPodComposeModel(input: {
    image: string
    sidecars: readonly ServiceSidecar[]
    configSources: ReadonlyMap<string, string>
    primaryEnvironment: readonly string[]
    primaryCommand: readonly string[]
}): ComposeModel {
    const mountsFor = (): ComposeServiceModel['mounts'] =>
        [...input.configSources.entries()].map(([target, source]) => ({
            type: 'bind' as const,
            source,
            target,
            readOnly: true,
        }))

    const services: ComposeServiceModel[] = [
        {
            name: POD_PRIMARY_CONTAINER_NAME,
            image: input.image,
            env: [...input.primaryEnvironment],
            profiles: [],
            command: [],
            args: [...input.primaryCommand],
            labels: {},
            dependsOn: [],
            networks: ['default'],
            ports: [],
            mounts: mountsFor(),
            healthcheck: null,
            deploy: {
                replicas: 1,
                updateOrder: 'start-first',
                failureAction: 'rollback',
                constraints: [],
                preferences: [],
                restartCondition: 'any',
            },
            secretRefs: [],
            configRefs: [],
        },
        ...input.sidecars.map((sidecar): ComposeServiceModel => {
            const cpuLimit = parseCpuCount(sidecar.cpu)
            const memoryLimitBytes = parseMemoryBytes(sidecar.memory)
            return {
                name: sidecar.name,
                image: sidecar.image,
                env: Object.entries(sidecar.env ?? {}).map(
                    ([key, value]) => `${key}=${value}`
                ),
                profiles: [],
                command: [...(sidecar.command ?? [])],
                args: [...(sidecar.args ?? [])],
                labels: {},
                dependsOn: [],
                networks: ['default'],
                ports: [],
                mounts: mountsFor(),
                healthcheck: null,
                deploy: {
                    replicas: 1,
                    updateOrder: 'start-first',
                    failureAction: 'rollback',
                    constraints: [],
                    preferences: [],
                    restartCondition: 'any',
                    ...(cpuLimit === undefined ? {} : { cpuLimit }),
                    ...(memoryLimitBytes === undefined
                        ? {}
                        : { memoryLimitBytes }),
                },
                secretRefs: [],
                configRefs: [],
            }
        }),
    ]

    return composeModelSchema.parse({
        services,
        networks: {},
        secrets: {},
        configs: {},
        volumes: {},
    })
}
