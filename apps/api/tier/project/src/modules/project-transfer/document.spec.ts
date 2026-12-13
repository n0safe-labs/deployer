import { describe, expect, it } from 'vitest'

import {
    PROJECT_TRANSFER_SCHEMA_VERSION,
    PROJECT_TRANSFER_SECRET_PLACEHOLDER,
} from '@deployer/project-contracts/modules/project-transfer/index'

import { ProjectInvalid } from '../project/domain/project/project.errors'

import {
    buildProjectTransferDocument,
    canonicalJson,
    checksumOf,
    parseProjectTransferContent,
    remapDomain,
    serializeProjectTransferDocument,
    type ProjectTransferSnapshot,
    type TransferServiceSnapshot,
} from './document'

const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const GROUP_ROOT = '22222222-2222-4222-8222-222222222222'
const GROUP_CHILD = '33333333-3333-4333-8333-333333333333'
const SERVICE_ID = '44444444-4444-4444-8444-444444444444'
const ENV_ID = '55555555-5555-4555-8555-555555555555'

function service(
    overrides: Partial<TransferServiceSnapshot> = {}
): TransferServiceSnapshot {
    return {
        id: SERVICE_ID,
        projectId: PROJECT_ID,
        groupId: GROUP_ROOT,
        parentId: null,
        name: 'api',
        description: 'The API',
        type: 'application',
        providerId: 'github',
        providerConfig: {
            sourceUrl: 'https://github.com/acme/api.git',
            branch: 'main',
            rootPath: './',
            buildContext: '.',
            autoSyncEnabled: false,
            webhookEnabled: false,
            authSecretRef: 'default',
            watchPaths: [],
        },
        builderId: 'manual',
        builderConfig: {
            strategy: 'rolling',
            networkMode: 'bridge',
            gracefulShutdownSeconds: 10,
            environment: {
                NODE_ENV: 'production',
                DATABASE_PASSWORD: 'hunter2',
            },
            volumes: [{ mountPath: '/data', name: 'api-data' }],
            volumeMounts: ['/cache:/cache:ro'],
        },
        port: 3000,
        processes: null,
        portMappings: null,
        sidecars: null,
        configFiles: null,
        replicas: 2,
        restartPolicy: null,
        resourceLimits: { memory: '512m', storage: '10g' },
        healthCheckPath: '/health',
        healthCheckInterval: 30,
        healthCheckTimeout: 10,
        healthCheckRetries: 3,
        healthCheckMethod: 'GET',
        healthCheckScheme: 'http',
        healthCheckHost: '127.0.0.1',
        healthCheckPort: null,
        healthCheckStartPeriod: 0,
        healthCheckExpectedStatus: null,
        healthCheckExpectedText: null,
        healthCheckCommand: null,
        deploymentRetention: null,
        traefikConfig: { http: { routers: {} } },
        customDomains: ['api.example.com'],
        network: null,
        implementsContract: null,
        preview: null,
        metadata: { tags: ['api'] },
        isActive: true,
        environmentVariables: {
            NODE_ENV: 'production',
            DATABASE_URL: 'postgres://app:secret@db:5432/app',
            DATABASE_PASSWORD: '••••••',
            API_TOKEN: 'tok_live_should_not_leak',
        },
        secretEnvironmentVariables: ['DATABASE_PASSWORD'],
        environmentVariableScopes: { NODE_ENV: 'runtime' },
        ...overrides,
    }
}

function snapshot(): ProjectTransferSnapshot {
    return {
        project: {
            id: PROJECT_ID,
            name: 'Shop',
            description: 'The shop',
            baseDomain: 'example.com',
            network: null,
            settings: {
                autoCleanupDays: 7,
                webhookSecret: 'whsec_live_should_not_leak',
            },
        },
        groups: [
            {
                id: GROUP_ROOT,
                parentId: null,
                projectId: PROJECT_ID,
                name: 'Shop',
                slug: 'shop',
                description: null,
                reserved: false,
                settings: [
                    {
                        key: 'runtime.volumes',
                        value: ['/data'],
                        enforced: false,
                        envKind: null,
                    },
                    {
                        key: 'integrations.credentials',
                        value: { password: 'group-password' },
                        enforced: false,
                        envKind: null,
                    },
                ],
                allows: [],
                environments: [],
                blueprint: null,
            },
            {
                id: GROUP_CHILD,
                parentId: GROUP_ROOT,
                projectId: null,
                name: 'Services',
                slug: 'services',
                description: 'Backend services',
                reserved: false,
                settings: [],
                allows: [],
                environments: [
                    {
                        name: 'production',
                        kind: 'stable',
                        order: 0,
                        enforced: false,
                    },
                ],
                blueprint: {
                    stack: null,
                    primitive: null,
                    builder: 'manual',
                    runnerKind: null,
                    tier: null,
                    owner: null,
                },
            },
        ],
        environments: [
            {
                id: ENV_ID,
                name: 'production',
                kind: 'stable',
                description: null,
                rules: null,
                trigger: null,
                domainConfig: null,
                deploymentConfig: null,
                metadata: null,
                requireApproval: false,
            },
        ],
        environmentVariables: [
            {
                environmentId: ENV_ID,
                key: 'LOG_LEVEL',
                value: 'info',
                isSecret: false,
                isPreview: false,
                description: null,
            },
            {
                environmentId: ENV_ID,
                key: 'STRIPE_SECRET',
                value: 'sk_live_should_not_leak',
                isSecret: true,
                isPreview: false,
                description: null,
            },
        ],
        services: [service()],
        schedules: [
            {
                id: '66666666-6666-4666-8666-666666666666',
                serviceId: SERVICE_ID,
                name: 'nightly',
                enabled: true,
                scheduleKind: 'cron',
                expression: '0 2 * * *',
                timezone: 'UTC',
                overlap: 'skip',
                command: 'node jobs/nightly.js',
                steps: null,
                retries: 1,
                timeoutSeconds: 600,
                ttlSeconds: 3600,
            },
        ],
        projectDomains: [
            {
                id: '77777777-7777-4777-8777-777777777777',
                domain: 'example.com',
                isPrimary: true,
                allowedSubdomains: ['api', 'www'],
                verificationMethod: 'txt_record',
            },
        ],
        serviceDomains: [
            {
                id: '88888888-8888-4888-8888-888888888888',
                serviceId: SERVICE_ID,
                projectDomainId: '77777777-7777-4777-8777-777777777777',
                domain: 'example.com',
                subdomain: 'api',
                basePath: null,
                isPrimary: true,
                sslEnabled: true,
                sslProvider: 'letsencrypt',
            },
        ],
        deploymentRules: [],
        environmentLinks: [
            {
                serviceId: SERVICE_ID,
                environmentId: ENV_ID,
                isEnabled: true,
                overrides: null,
            },
        ],
        dependencies: [],
    }
}

describe('project export document', () => {
    it('never carries a secret value, only the required-secret placeholder', () => {
        const document = buildProjectTransferDocument({ snapshot: snapshot() })
        const serialized = JSON.stringify(document)

        expect(serialized).not.toContain('hunter2')
        expect(serialized).not.toContain('sk_live_should_not_leak')
        expect(serialized).not.toContain('whsec_live_should_not_leak')
        expect(serialized).not.toContain('group-password')
        expect(serialized).not.toContain('secret@db')
        expect(serialized).not.toContain('tok_live_should_not_leak')

        expect(document.requiredSecrets).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    resource: 'service',
                    key: 'DATABASE_PASSWORD',
                    value: PROJECT_TRANSFER_SECRET_PLACEHOLDER,
                }),
                expect.objectContaining({
                    resource: 'environment',
                    key: 'STRIPE_SECRET',
                    value: PROJECT_TRANSFER_SECRET_PLACEHOLDER,
                }),
                expect.objectContaining({
                    resource: 'project',
                    key: 'settings.webhookSecret',
                }),
            ])
        )
        expect(document.services[0]?.environment.secrets).toEqual([
            {
                key: 'DATABASE_PASSWORD',
                value: PROJECT_TRANSFER_SECRET_PLACEHOLDER,
            },
            {
                key: 'API_TOKEN',
                value: PROJECT_TRANSFER_SECRET_PLACEHOLDER,
            },
        ])
        // A non-secret value is portable.
        expect(document.services[0]?.environment.values.NODE_ENV).toBe(
            'production'
        )
    })

    it('splits volumes out of the runner config and drops fields no runner reads', () => {
        const document = buildProjectTransferDocument({ snapshot: snapshot() })
        const service = document.services[0]

        expect(service?.volumes).toEqual([
            { mountPath: '/data', name: 'api-data' },
        ])
        expect(service?.legacyVolumeMounts).toEqual(['/cache:/cache:ro'])
        expect(service?.builder.config).not.toHaveProperty('volumes')
        expect(service?.builder.config).not.toHaveProperty('volumeMounts')
        expect(service?.runtime.resourceLimits).not.toHaveProperty('storage')
        expect(service?.runtime.traefikConfig).toBeNull()
    })

    it('carries a version and a checksum over its canonical contents', () => {
        const document = buildProjectTransferDocument({ snapshot: snapshot() })

        expect(document.schemaVersion).toBe(PROJECT_TRANSFER_SCHEMA_VERSION)
        expect(document.checksum).toMatch(/^sha256:[a-f0-9]{64}$/)
        const { checksum, ...rest } = document
        expect(checksum).toBe(checksumOf(rest))
        expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(
            '{"a":{"c":3,"d":2},"b":1}'
        )
    })

    it('parses back from JSON and YAML and refuses a tampered checksum', () => {
        const document = buildProjectTransferDocument({ snapshot: snapshot() })
        const json = serializeProjectTransferDocument(document, 'json')
        const yaml = serializeProjectTransferDocument(document, 'yaml')

        expect(json.filename).toBe('shop.project.json')
        expect(yaml.filename).toBe('shop.project.yaml')
        expect(parseProjectTransferContent(json.content)).toMatchObject({
            schemaVersion: PROJECT_TRANSFER_SCHEMA_VERSION,
            project: { name: 'Shop' },
        })
        expect(parseProjectTransferContent(yaml.content)).toMatchObject({
            project: { name: 'Shop' },
        })

        const tampered = JSON.parse(json.content) as {
            project: { name: string }
        }
        tampered.project.name = 'Someone else'
        expect(() =>
            parseProjectTransferContent(JSON.stringify(tampered))
        ).toThrow(ProjectInvalid)
    })

    it('refuses an unsupported version before writing anything', () => {
        const document = buildProjectTransferDocument({ snapshot: snapshot() })
        const raw = JSON.parse(
            serializeProjectTransferDocument(document, 'json').content
        ) as Record<string, unknown>
        raw.schemaVersion = 'deployer.project-export/v99'

        expect(() => parseProjectTransferContent(JSON.stringify(raw))).toThrow(
            /Unsupported document version/
        )
    })

    it('rejects a document that names a group or service parent it does not contain', () => {
        const document = buildProjectTransferDocument({ snapshot: snapshot() })
        const raw = JSON.parse(
            serializeProjectTransferDocument(document, 'json').content
        ) as Record<string, unknown> & {
            groups: { key: string; parentKey: string | null }[]
            checksum: string
        }
        raw.groups[1] = { ...raw.groups[1]!, parentKey: 'missing' }
        const { checksum: _checksum, ...rest } = raw
        raw.checksum = checksumOf(rest)

        expect(() => parseProjectTransferContent(JSON.stringify(raw))).toThrow(
            /parent that is not in the document/
        )
    })

    it('remaps only the leftmost label of a domain', () => {
        expect(remapDomain('api.example.com', 'copy')).toBe(
            'api-copy.example.com'
        )
        expect(remapDomain('example.com', 'copy')).toBe('example-copy.com')
        expect(remapDomain('api.example.com', undefined)).toBe(
            'api.example.com'
        )
    })
})
