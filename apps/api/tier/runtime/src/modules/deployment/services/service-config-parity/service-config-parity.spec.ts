import { describe, expect, it } from 'vitest'

import {
    resolveDeploymentRequest,
    type SavedServiceConfig,
} from '../deployment-request-resolution/deployment-request-resolution'

import {
    SERVICE_CONFIG_PARITY,
    storedServiceConfigKeys,
} from './service-config-parity'

/**
 * PROJ-040 parity spec.
 *
 * The saved service config is the single source a deploy reads, so the parity
 * table is either true or the item is not done:
 *  1. every stored key (service DTO + provider config + runner config) is
 *     classified — a new field cannot be added without a verdict;
 *  2. every `plan` field provably changes the resolved plan;
 *  3. every field listed as consumed elsewhere stays out of it (so a claim
 *     cannot rot into a lie, and a new reader forces the table to be updated);
 *  4. every `pending` field names the roadmap item that owns it.
 */

const baseline = (): SavedServiceConfig => ({
    providerId: 'github',
    providerConfig: {
        providerAppId: '',
        sourceUrl: 'https://github.com/saved/repo',
        branch: 'release',
        rootPath: '/app',
        buildContext: './service',
        dockerfilePath: 'docker/Dockerfile',
        image: '',
        autoSyncEnabled: true,
        webhookEnabled: true,
        authSecretRef: 'default',
    },
    builderId: 'manual',
    builderConfig: {
        strategy: 'rolling',
        networkMode: 'overlay',
        gracefulShutdownSeconds: 30,
        startCommand: 'bun run start',
        args: ['--port', '8080'],
        ports: [8080],
        volumeMounts: ['/data:/app/data'],
        secretRefs: ['env:API_TOKEN'],
    },
    port: 8080,
    replicas: 2,
    restartPolicy: { condition: 'on-failure', maxAttempts: 3 },
    processes: [{ name: 'web', role: 'web', replicas: 1 }],
    portMappings: [{ containerPort: 9090, protocol: 'tcp' }],
    healthCheckPath: '/ready',
    healthCheckInterval: 15,
    healthCheckTimeout: 5,
    healthCheckRetries: 4,
    healthCheckMethod: 'GET',
    healthCheckScheme: 'http',
    healthCheckHost: 'localhost',
    healthCheckPort: 8080,
    healthCheckStartPeriod: 10,
    healthCheckExpectedStatus: 200,
    healthCheckExpectedText: 'ok',
    healthCheckCommand: 'curl -f localhost',
    environmentVariables: { API_TOKEN: 'super-secret' },
    resourceLimits: { cpu: '0.5', memory: '512m' },
    metadata: null,
})

/** The resolved plan, canonicalised: everything deploy reads from the service. */
function planOf(service: SavedServiceConfig): string {
    const resolved = resolveDeploymentRequest({ service })
    return JSON.stringify({
        source: resolved.source,
        builder: resolved.builder,
        runner: resolved.runner,
        runtimeRunnerOptions: resolved.runtimeRunnerOptions,
        lifecycleCommands: resolved.lifecycleCommands,
        securityScan: resolved.securityScan,
        effectiveConfig: resolved.effectiveConfig,
    })
}

function withField(
    key: string,
    value: unknown,
    service: SavedServiceConfig = baseline()
): SavedServiceConfig {
    return { ...service, [key]: value }
}

function withNested(
    section: 'providerConfig' | 'builderConfig',
    key: string,
    value: unknown
): SavedServiceConfig {
    const service = baseline()
    const config = service[section] ?? {}
    return {
        ...service,
        [section]: { ...config, [key]: value },
    }
}

/** A static service with every static option set, so each field can be varied alone. */
function staticService(): SavedServiceConfig {
    return {
        ...baseline(),
        builderId: 'static',
        builderConfig: {
            strategy: 'recreate',
            networkMode: 'bridge',
            gracefulShutdownSeconds: 30,
            buildCommand: 'true',
            outputDir: 'dist',
            indexFile: 'index.html',
            errorPage: '404.html',
            buildImage: 'node:22-alpine',
            spaFallback: true,
            trailingSlash: 'ignore',
            cleanUrls: false,
            cacheControl: {
                default: 'public, max-age=0, must-revalidate',
                assets: 'public, max-age=31536000, immutable',
            },
            headers: { 'X-Frame-Options': 'DENY' },
            redirects: [{ from: '/old', to: '/new', status: 301 }],
        },
    }
}

function withStatic(key: string, value: unknown): SavedServiceConfig {
    const service = staticService()
    return {
        ...service,
        builderConfig: {
            ...(service.builderConfig ?? {}),
            [key]: value,
        },
    }
}

/** A Kubernetes/Nomad service; the runner must be explicit for its options to reach the plan. */
function withRunnerOption(
    builderId: 'kubernetes' | 'nomad',
    key: string,
    value: unknown
): SavedServiceConfig {
    const service = baseline()
    return {
        ...service,
        builderId,
        builderConfig: {
            ...(service.builderConfig ?? {}),
            [key]: value,
        },
    }
}

const baselinePlan = planOf(baseline())

/** A mutation for every field whose verdict is `plan`. */
const PLAN_CASES: Readonly<Record<string, () => SavedServiceConfig>> = {
    providerId: () => withField('providerId', 'gitlab'),
    builderId: () => withField('builderId', 'compose'),
    port: () => withField('port', 8081),
    replicas: () => withField('replicas', 3),
    restartPolicy: () =>
        withField('restartPolicy', { condition: 'any', maxAttempts: 5 }),
    processes: () =>
        withField('processes', [{ name: 'web', role: 'web', replicas: 2 }]),
    portMappings: () =>
        withField('portMappings', [{ containerPort: 9091, protocol: 'tcp' }]),
    sidecars: () =>
        withField('sidecars', [
            { name: 'exporter', image: 'oliver006/redis_exporter:v1' },
        ]),
    configFiles: () =>
        withField('configFiles', [
            {
                name: 'redis.conf',
                target: '/etc/redis/redis.conf',
                content: 'maxmemory 256mb\n',
            },
        ]),
    patches: () =>
        withField('patches', [
            { path: 'Dockerfile', content: 'FROM alpine:3.20\n' },
        ]),
    resourceLimits: () =>
        withField('resourceLimits', { cpu: '1', memory: '1g' }),
    healthCheckPath: () => withField('healthCheckPath', '/healthz'),
    healthCheckInterval: () => withField('healthCheckInterval', 16),
    healthCheckTimeout: () => withField('healthCheckTimeout', 6),
    healthCheckRetries: () => withField('healthCheckRetries', 5),
    healthCheckMethod: () => withField('healthCheckMethod', 'POST'),
    healthCheckScheme: () => withField('healthCheckScheme', 'https'),
    healthCheckHost: () => withField('healthCheckHost', 'probe.local'),
    healthCheckPort: () => withField('healthCheckPort', 8081),
    healthCheckStartPeriod: () => withField('healthCheckStartPeriod', 11),
    healthCheckExpectedStatus: () =>
        withField('healthCheckExpectedStatus', 204),
    healthCheckExpectedText: () =>
        withField('healthCheckExpectedText', 'ready'),
    healthCheckCommand: () =>
        withField('healthCheckCommand', 'wget -qO- localhost'),
    'providerConfig.sourceUrl': () =>
        withNested(
            'providerConfig',
            'sourceUrl',
            'https://github.com/other/repo'
        ),
    'providerConfig.branch': () =>
        withNested('providerConfig', 'branch', 'main'),
    'providerConfig.rootPath': () =>
        withNested('providerConfig', 'rootPath', '/srv'),
    'providerConfig.buildContext': () =>
        withNested('providerConfig', 'buildContext', './other'),
    'providerConfig.dockerfilePath': () =>
        withNested('providerConfig', 'dockerfilePath', 'Dockerfile.release'),
    'providerConfig.image': () =>
        withNested('providerConfig', 'image', 'ghcr.io/acme/app:1.2.3'),
    'providerConfig.watchPaths': () =>
        withNested('providerConfig', 'watchPaths', ['apps/api/**']),
    'builderConfig.strategy': () =>
        withNested('builderConfig', 'strategy', 'canary'),
    'builderConfig.placement': () =>
        withNested('builderConfig', 'placement', {
            constraints: ['node.role==worker'],
            strategy: 'spread',
        }),
    'builderConfig.updateConfig': () =>
        withNested('builderConfig', 'updateConfig', {
            parallelism: 2,
            delayMs: 1000,
            monitorMs: 5000,
            order: 'start-first',
            failureAction: 'rollback',
            maxFailureRatio: 0.25,
        }),
    'builderConfig.gracefulShutdownSeconds': () =>
        withNested('builderConfig', 'gracefulShutdownSeconds', 45),
    'builderConfig.strategyOptions': () =>
        withNested('builderConfig', 'strategyOptions', {
            canaryPauseSeconds: 30,
        }),
    'builderConfig.autoSleep': () =>
        withNested('builderConfig', 'autoSleep', {
            enabled: true,
            idleSeconds: 60,
        }),
    'builderConfig.autoscaling': () =>
        withNested('builderConfig', 'autoscaling', {
            enabled: true,
            minReplicas: 2,
            maxReplicas: 8,
            targetCpuPercent: 70,
            cooldownSeconds: 120,
        }),
    'builderConfig.securityScan': () =>
        withNested('builderConfig', 'securityScan', {
            enabled: true,
            severityThreshold: 'critical',
            failOnScannerError: false,
        }),
    'builderConfig.builder': () =>
        withNested('builderConfig', 'builder', 'nixpacks'),
    'builderConfig.startCommand': () =>
        withNested('builderConfig', 'startCommand', 'bun run serve'),
    'builderConfig.args': () =>
        withNested('builderConfig', 'args', ['--port', '9090']),
    'builderConfig.ports': () => withNested('builderConfig', 'ports', [9090]),
    'builderConfig.volumeMounts': () =>
        withNested('builderConfig', 'volumeMounts', ['/cache:/app/cache']),
    'builderConfig.secretRefs': () =>
        withNested('builderConfig', 'secretRefs', ['env:OTHER_TOKEN']),
    'builderConfig.networkMode': () =>
        withNested('builderConfig', 'networkMode', 'host'),
    'builderConfig.preDeployCommand': () =>
        withNested('builderConfig', 'preDeployCommand', 'bun run migrate'),
    'builderConfig.preDeploySnapshot': () =>
        withNested('builderConfig', 'preDeploySnapshot', true),
    'builderConfig.requirePreDeployMigration': () =>
        withNested('builderConfig', 'requirePreDeployMigration', true),
    'builderConfig.postDeployCommand': () =>
        withNested('builderConfig', 'postDeployCommand', 'bun run notify'),
    'builderConfig.namespace': () =>
        withRunnerOption('kubernetes', 'namespace', 'workloads'),
    'builderConfig.deploymentName': () =>
        withRunnerOption('kubernetes', 'deploymentName', 'web'),
    'builderConfig.serviceAccountName': () =>
        withRunnerOption('kubernetes', 'serviceAccountName', 'workloads'),
    'builderConfig.jobName': () => withRunnerOption('nomad', 'jobName', 'web'),
    'builderConfig.datacenter': () =>
        withRunnerOption('nomad', 'datacenter', 'eu'),
    'builderConfig.nomadNamespace': () =>
        withRunnerOption('nomad', 'nomadNamespace', 'prod'),
    'builderConfig.buildCommand': () => withStatic('buildCommand', 'false'),
    'builderConfig.outputDir': () => withStatic('outputDir', 'out'),
    'builderConfig.indexFile': () => withStatic('indexFile', 'app.html'),
    'builderConfig.errorPage': () => withStatic('errorPage', 'missing.html'),
    'builderConfig.buildImage': () =>
        withStatic('buildImage', 'node:20-alpine'),
    'builderConfig.spaFallback': () => withStatic('spaFallback', false),
    'builderConfig.trailingSlash': () => withStatic('trailingSlash', 'always'),
    'builderConfig.cleanUrls': () => withStatic('cleanUrls', true),
    'builderConfig.cacheControl': () =>
        withStatic('cacheControl', { default: 'no-store' }),
    'builderConfig.headers': () =>
        withStatic('headers', { 'X-Robots-Tag': 'noindex' }),
    'builderConfig.redirects': () =>
        withStatic('redirects', [{ from: '/old', to: '/newer', status: 308 }]),
    'builderConfig.buildResources': () =>
        withNested('builderConfig', 'buildResources', {
            timeoutSeconds: 900,
            cpuCores: 2,
            memoryMiB: 1024,
        }),
}

/** Fields that must be irrelevant to the plan (their consumer is elsewhere). */
const NOT_PLAN_CASES: Readonly<Record<string, () => SavedServiceConfig>> = {
    name: () => withField('name', 'renamed'),
    description: () => withField('description', 'renamed'),
    environmentVariables: () =>
        withField('environmentVariables', { API_TOKEN: 'another', EXTRA: '1' }),
    metadata: () => withField('metadata', { resources: { cpus: 4 } }),
    isActive: () => withField('isActive', false),
    deploymentRetention: () =>
        withField('deploymentRetention', { maxSuccessfulDeployments: 20 }),
    customDomains: () => withField('customDomains', ['app.example.com']),
    'providerConfig.autoSyncEnabled': () =>
        withNested('providerConfig', 'autoSyncEnabled', false),
    'providerConfig.webhookEnabled': () =>
        withNested('providerConfig', 'webhookEnabled', false),
    'providerConfig.providerAppId': () =>
        withNested('providerConfig', 'providerAppId', 'app_123'),
    'providerConfig.authSecretRef': () =>
        withNested('providerConfig', 'authSecretRef', 'platform-github'),
    'builderConfig.environmentStrategies': () =>
        withNested('builderConfig', 'environmentStrategies', {
            production: 'canary',
        }),
    'builderConfig.environmentAutoSleep': () =>
        withNested('builderConfig', 'environmentAutoSleep', {
            production: { enabled: false },
        }),
    'builderConfig.buildArgs': () =>
        withNested('builderConfig', 'buildArgs', { VERSION: '2' }),
    'builderConfig.buildSecrets': () =>
        withNested('builderConfig', 'buildSecrets', ['NPM_TOKEN']),
}

describe('service config parity (PROJ-040)', () => {
    it('classifies every stored service/provider/runner config key', () => {
        expect([...Object.keys(SERVICE_CONFIG_PARITY)].sort()).toEqual(
            storedServiceConfigKeys()
        )
    })

    it('gives every verdict a reason and every pending field an owner', () => {
        for (const [key, verdict] of Object.entries(SERVICE_CONFIG_PARITY)) {
            switch (verdict.kind) {
                case 'plan':
                case 'deploy-other':
                case 'project':
                    expect(verdict.readBy.trim(), key).not.toBe('')
                    break
                case 'refused':
                    expect(verdict.reason.trim(), key).not.toBe('')
                    break
                case 'pending':
                    expect(verdict.item, key).toMatch(
                        /^(PROJ|DEPLOY|CLUSTER|SEC|WEB|FEAT|IDEA)-\d+$/
                    )
                    expect(verdict.reason.trim(), key).not.toBe('')
                    break
            }
        }
    })

    it('resolves every field it declares as a deploy input', () => {
        for (const [key, mutate] of Object.entries(PLAN_CASES)) {
            expect(SERVICE_CONFIG_PARITY[key]?.kind, key).toBe('plan')
            expect(planOf(mutate()), key).not.toBe(baselinePlan)
        }
    })

    it('leaves the plan untouched for fields whose consumer is elsewhere', () => {
        for (const [key, mutate] of Object.entries(NOT_PLAN_CASES)) {
            expect(SERVICE_CONFIG_PARITY[key]?.kind, key).not.toBe('plan')
            expect(planOf(mutate()), key).toBe(baselinePlan)
        }
    })

    it('declares every plan field a differential case (no unproven gain)', () => {
        const proven = new Set(Object.keys(PLAN_CASES))
        const declared = Object.entries(SERVICE_CONFIG_PARITY)
            .filter(([, verdict]) => verdict.kind === 'plan')
            .map(([key]) => key)
        for (const key of declared) {
            // The container objects are proven through their nested keys.
            if (key === 'providerConfig' || key === 'builderConfig') continue
            expect(
                proven.has(key),
                `${key} is declared plan but not proven`
            ).toBe(true)
        }
    })

    it('resolves a Bitbucket provider to the Bitbucket source arm', () => {
        const resolved = resolveDeploymentRequest({
            service: {
                ...baseline(),
                providerId: 'bitbucket',
                providerConfig: {
                    ...baseline().providerConfig,
                    sourceUrl: 'https://bitbucket.org/acme/repo.git',
                },
            },
        })
        expect(resolved.source.sourceType).toBe('bitbucket')
    })
})
