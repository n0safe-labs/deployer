import { IMPORT_VALUE_PLACEHOLDER } from '../util'

import type { ConfigService, DeployerConfig } from '../../schema'

/**
 * The project-manifest shape the BFF feeds to svc-project `manifest.plan`.
 *
 * `deployer.yaml` (the import format) stores projects/groups/services; the
 * project manifest stores ONE project with a flat service list. This function
 * is the pure bridge. It deliberately returns a plain object (not a
 * `DeployerManifest` type) because this package does not depend on the project
 * contracts; the caller parses the value with `deployerManifestSchema`.
 */
export type ImportManifestDocument = {
    readonly apiVersion: 'deployer/v1'
    readonly kind: 'Project'
    readonly project: {
        readonly name: string
        readonly description?: string
    }
    readonly groups: readonly {
        readonly name: string
        readonly parent?: string
        readonly description?: string
    }[]
    readonly services: readonly {
        readonly name: string
        readonly group?: string
        readonly type?: 'application' | 'worker' | 'database'
        readonly description?: string
        readonly provider: {
            readonly id: string
            readonly config: Record<string, unknown>
        }
        readonly builder: {
            readonly id: string
            readonly config?: Record<string, unknown>
        }
        readonly port?: number
        readonly env?: Record<string, string | { readonly sync: false }>
        readonly health?: {
            readonly path?: string
            readonly interval?: number
            readonly timeout?: number
            readonly retries?: number
        }
        readonly resourceLimits?: {
            readonly memory?: string
            readonly cpu?: string
            readonly storage?: string
        }
    }[]
}

function gitProviderId(
    repository: string
): 'github' | 'gitlab' | 'gitea' | 'bitbucket' | 'manual' {
    if (/github\.com/i.test(repository)) return 'github'
    if (/gitlab/i.test(repository)) return 'gitlab'
    if (/bitbucket/i.test(repository)) return 'bitbucket'
    if (/gitea/i.test(repository)) return 'gitea'
    return 'manual'
}

function providerFor(source: ConfigService['source']): {
    id: string
    config: Record<string, unknown>
} {
    if (source.type === 'image') {
        return {
            id: 'container-registry',
            config: {
                sourceUrl: source.image,
                branch: 'main',
                rootPath: '/',
                buildContext: '.',
                image: source.image,
                autoSyncEnabled: false,
                webhookEnabled: false,
                authSecretRef: 'none',
                watchPaths: [],
            },
        }
    }
    return {
        id: gitProviderId(source.repository),
        config: {
            ...(source.providerAppId === undefined
                ? {}
                : { providerAppId: source.providerAppId }),
            sourceUrl: source.repository,
            branch: source.branch ?? 'main',
            rootPath: '/',
            buildContext: '.',
            ...(source.dockerfilePath === undefined
                ? {}
                : { dockerfilePath: source.dockerfilePath }),
            autoSyncEnabled: true,
            webhookEnabled: false,
            authSecretRef: 'default',
            watchPaths: [],
        },
    }
}

function builderFor(service: ConfigService): {
    id: string
    config?: Record<string, unknown>
} {
    if (service.builder === 'static') {
        return { id: 'static', config: { strategy: 'recreate' } }
    }
    if (service.builder === 'compose') {
        return {
            id: 'compose',
            config: {
                strategy: 'rolling',
                networkMode: 'overlay',
                gracefulShutdownSeconds: 10,
            },
        }
    }
    const manualBuilder =
        service.builder === 'dockerfile' ||
        service.builder === 'nixpacks' ||
        service.builder === 'railpack' ||
        service.builder === 'buildpack'
            ? service.builder
            : undefined
    return {
        id: 'manual',
        config: {
            strategy: 'rolling',
            ...(manualBuilder === undefined ? {} : { builder: manualBuilder }),
        },
    }
}

function envFor(
    service: ConfigService
): Record<string, string | { sync: false }> | undefined {
    if (service.environmentVariables === undefined) return undefined
    const env: Record<string, string | { sync: false }> = {}
    for (const variable of service.environmentVariables) {
        env[variable.key] =
            variable.secret || variable.value === IMPORT_VALUE_PLACEHOLDER
                ? { sync: false }
                : variable.value
    }
    return env
}

/**
 * Convert the validated import file into the single-project manifest shape the
 * project service plans and applies. Multi-project files are not accepted by
 * that surface; the caller must select a project first, so this uses the first
 * project and callers should reject a file with more than one.
 */
export function importConfigToManifest(
    config: DeployerConfig
): ImportManifestDocument {
    const project = config.projects[0]
    if (project === undefined) {
        throw new Error('the generated config has no project')
    }
    const groups = project.groups.map((group) => ({
        name: group.name,
        ...(group.parent === undefined || group.parent === null
            ? {}
            : { parent: group.parent }),
        ...(group.description === undefined || group.description === null
            ? {}
            : { description: group.description }),
    }))
    const services = project.groups.flatMap((group) =>
        group.services.map((service) => {
            const env = envFor(service)
            const health = service.healthCheck
            const resourceLimits = service.resources
            return {
                name: service.name,
                group: group.name,
                type: service.kind,
                ...(service.description === undefined ||
                service.description === null
                    ? {}
                    : { description: service.description }),
                provider: providerFor(service.source),
                builder: builderFor(service),
                ...(service.port === undefined ? {} : { port: service.port }),
                ...(env === undefined ? {} : { env }),
                ...(health?.path === undefined
                    ? {}
                    : {
                          health: {
                              path: health.path,
                              ...(health.intervalSeconds === undefined
                                  ? {}
                                  : { interval: health.intervalSeconds }),
                              ...(health.timeoutSeconds === undefined
                                  ? {}
                                  : { timeout: health.timeoutSeconds }),
                              ...(health.retries === undefined
                                  ? {}
                                  : { retries: health.retries }),
                          },
                      }),
                ...(resourceLimits === undefined
                    ? {}
                    : {
                          resourceLimits: {
                              ...(resourceLimits.memory === undefined
                                  ? {}
                                  : { memory: resourceLimits.memory }),
                              ...(resourceLimits.cpu === undefined
                                  ? {}
                                  : { cpu: resourceLimits.cpu }),
                              ...(resourceLimits.storage === undefined
                                  ? {}
                                  : { storage: resourceLimits.storage }),
                          },
                      }),
            }
        })
    )
    return {
        apiVersion: 'deployer/v1',
        kind: 'Project',
        project: {
            name: project.name,
            ...(project.description === undefined
                ? {}
                : { description: project.description }),
        },
        groups,
        services,
    }
}
