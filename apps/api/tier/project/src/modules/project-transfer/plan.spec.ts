import { describe, expect, it } from 'vitest'

import type { ProjectTransferDocument } from '@deployer/project-contracts/modules/project-transfer/index'

import { ProjectConflict } from '../project/domain/project/project.errors'

import {
    buildProjectTransferDocument,
    sealProjectTransferDocument,
    serializeProjectTransferDocument,
    type ProjectTransferSnapshot,
} from './document'
import {
    decideName,
    planImport,
    selectServices,
    type ExistingTargetNames,
} from './plan'

const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const GROUP_ROOT = '22222222-2222-4222-8222-222222222222'
const GROUP_CHILD = '33333333-3333-4333-8333-333333333333'
const SERVICE_ID = '44444444-4444-4444-8444-444444444444'
const CHILD_SERVICE_ID = '55555555-5555-4555-8555-555555555555'
const ENV_ID = '66666666-6666-4666-8666-666666666666'

function document(): ProjectTransferDocument {
    const snapshot: ProjectTransferSnapshot = {
        project: {
            id: PROJECT_ID,
            name: 'Shop',
            description: null,
            baseDomain: 'example.com',
            network: null,
            settings: {},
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
                settings: [],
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
                description: null,
                reserved: false,
                settings: [],
                allows: [],
                environments: [],
                blueprint: null,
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
        environmentVariables: [],
        services: [
            {
                id: SERVICE_ID,
                projectId: PROJECT_ID,
                groupId: GROUP_CHILD,
                parentId: null,
                name: 'api',
                description: null,
                type: 'application',
                providerId: 'github',
                providerConfig: null,
                builderId: 'manual',
                builderConfig: null,
                port: 3000,
                processes: null,
                portMappings: null,
                sidecars: null,
                configFiles: null,
                replicas: 1,
                restartPolicy: null,
                resourceLimits: null,
                healthCheckPath: null,
                healthCheckInterval: null,
                healthCheckTimeout: null,
                healthCheckRetries: null,
                healthCheckMethod: 'GET',
                healthCheckScheme: 'http',
                healthCheckHost: null,
                healthCheckPort: null,
                healthCheckStartPeriod: null,
                healthCheckExpectedStatus: null,
                healthCheckExpectedText: null,
                healthCheckCommand: null,
                deploymentRetention: null,
                traefikConfig: null,
                customDomains: [],
                network: null,
                implementsContract: null,
                preview: null,
                metadata: null,
                isActive: true,
                environmentVariables: { NODE_ENV: 'production' },
                secretEnvironmentVariables: null,
                environmentVariableScopes: null,
            },
            {
                id: CHILD_SERVICE_ID,
                projectId: PROJECT_ID,
                groupId: GROUP_CHILD,
                parentId: SERVICE_ID,
                name: 'worker',
                description: null,
                type: 'worker',
                providerId: 'github',
                providerConfig: null,
                builderId: 'manual',
                builderConfig: null,
                port: null,
                processes: null,
                portMappings: null,
                sidecars: null,
                configFiles: null,
                replicas: 1,
                restartPolicy: null,
                resourceLimits: null,
                healthCheckPath: null,
                healthCheckInterval: null,
                healthCheckTimeout: null,
                healthCheckRetries: null,
                healthCheckMethod: 'GET',
                healthCheckScheme: 'http',
                healthCheckHost: null,
                healthCheckPort: null,
                healthCheckStartPeriod: null,
                healthCheckExpectedStatus: null,
                healthCheckExpectedText: null,
                healthCheckCommand: null,
                deploymentRetention: null,
                traefikConfig: null,
                customDomains: [],
                network: null,
                implementsContract: null,
                preview: null,
                metadata: null,
                isActive: true,
                environmentVariables: null,
                secretEnvironmentVariables: null,
                environmentVariableScopes: null,
            },
        ],
        schedules: [
            {
                id: '77777777-7777-4777-8777-777777777777',
                serviceId: SERVICE_ID,
                name: 'nightly',
                enabled: true,
                scheduleKind: 'cron',
                expression: '0 2 * * *',
                timezone: 'UTC',
                overlap: 'skip',
                command: 'node jobs/nightly.js',
                steps: null,
                retries: 0,
                timeoutSeconds: 600,
                ttlSeconds: 3600,
            },
        ],
        projectDomains: [],
        serviceDomains: [],
        deploymentRules: [],
        environmentLinks: [
            {
                serviceId: SERVICE_ID,
                environmentId: ENV_ID,
                isEnabled: true,
                overrides: null,
            },
        ],
        dependencies: [
            {
                serviceId: CHILD_SERVICE_ID,
                dependsOnServiceId: SERVICE_ID,
                isRequired: true,
            },
        ],
    }
    return buildProjectTransferDocument({ snapshot })
}

function existing(
    overrides: Partial<ExistingTargetNames> = {}
): ExistingTargetNames {
    return {
        groupSlugsByParent: new Map([
            ['project-root', new Set(['services', 'shop-2'])],
        ]),
        serviceNames: new Set(['api']),
        scheduleNamesByService: new Map([['api', new Set(['nightly'])]]),
        domainNames: new Set(),
        environmentNames: new Set(['production']),
        ...overrides,
    }
}

describe('project import plan', () => {
    it('reuses the project root and existing environments, and remaps ids to document keys', () => {
        const plan = planImport({
            document: document(),
            existing: existing(),
            policy: 'rename',
        })

        expect(plan.groups.get(GROUP_ROOT)).toMatchObject({
            action: 'reuse',
        })
        expect(plan.groups.get(GROUP_CHILD)).toMatchObject({
            action: 'rename',
            slug: 'services-2',
        })
        expect(plan.environments.get('production')).toMatchObject({
            action: 'reuse',
        })
        // The source ids remain opaque keys; a rename is the only name change.
        expect(plan.services.get(SERVICE_ID)).toMatchObject({
            action: 'rename',
            name: 'api-2',
        })
        expect(plan.services.get(CHILD_SERVICE_ID)).toMatchObject({
            action: 'create',
            name: 'worker',
        })
        expect(plan.schedules.get(`${SERVICE_ID}.nightly`)).toMatchObject({
            action: 'rename',
            name: 'nightly-2',
        })
    })

    it('fails the plan when the policy is fail and a name is taken', () => {
        expect(() =>
            planImport({
                document: document(),
                existing: existing(),
                policy: 'fail',
            })
        ).toThrow(ProjectConflict)
    })

    it('reports conflicts instead of throwing when the caller is only previewing', () => {
        const plan = planImport({
            document: document(),
            existing: existing(),
            policy: 'fail',
            allowFail: true,
        })

        expect(plan.services.get(SERVICE_ID)?.action).toBe('fail')
    })

    it('skips a conflicting service and its subtree under the skip policy', () => {
        const plan = planImport({
            document: document(),
            existing: existing(),
            policy: 'skip',
        })

        expect(plan.services.get(SERVICE_ID)?.action).toBe('skip')
        // The child has no name conflict and is still planned; the executor
        // refuses a child whose parent was skipped.
        expect(plan.services.get(CHILD_SERVICE_ID)?.action).toBe('create')
    })

    it('keeps a suffix per parent so two renamed siblings differ', () => {
        const first = decideName({
            desired: 'api',
            taken: new Set(['api', 'api-2']),
            policy: 'rename',
        })
        expect(first).toMatchObject({ action: 'rename', name: 'api-3' })
    })
})

describe('clone selection', () => {
    it('round-trips the serialized document and keeps a child with its parent', () => {
        const source = document()
        const serialized = serializeProjectTransferDocument(source, 'json')
        const parsed = JSON.parse(serialized.content) as ProjectTransferDocument
        const resealed = sealProjectTransferDocument(parsed)

        expect(resealed.schemaVersion).toBe(source.schemaVersion)
        expect(resealed.services.map((service) => service.name)).toEqual([
            'api',
            'worker',
        ])
        expect(
            resealed.services.find((service) => service.name === 'worker')
                ?.parentKey
        ).toBe(SERVICE_ID)
    })

    it('selects a service and its descendants only', () => {
        const onlyWorker = selectServices(document(), {
            serviceIds: [CHILD_SERVICE_ID],
        })
        expect(onlyWorker.services.map((service) => service.name)).toEqual([
            'worker',
        ])
        expect(onlyWorker.groups.map((group) => group.key).sort()).toEqual(
            [GROUP_ROOT, GROUP_CHILD].sort()
        )

        const wholeTree = selectServices(document(), {
            serviceIds: [SERVICE_ID],
        })
        expect(wholeTree.services.map((service) => service.name)).toEqual([
            'api',
            'worker',
        ])
        expect(wholeTree.services[1]?.parentKey).toBe(SERVICE_ID)
    })
})
