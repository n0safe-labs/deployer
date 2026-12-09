import { describe, expect, it } from 'vitest'

import {
    clusterDraftFrom,
    clusterStatusView,
    defaultClusterOf,
    runnerDraftFrom,
    secretRefList,
    validateClusterDraft,
    validateRunnerDraft,
    type KubernetesClusterDraft,
    type KubernetesClusterSummary,
    type KubernetesRunnerDraft,
} from './kubernetes-model'

function cluster(
    over: Partial<KubernetesClusterSummary> = {}
): KubernetesClusterSummary {
    return {
        id: 'cluster-1',
        name: 'production',
        apiUrl: 'https://k8s.example.com',
        namespace: 'deployer',
        authMode: 'token',
        hasToken: true,
        hasCaCert: false,
        routeBaseUrl: null,
        ingressClass: null,
        gatewayName: null,
        gatewayNamespace: null,
        storageClass: null,
        defaultCluster: false,
        status: 'ready',
        lastError: null,
        lastCheckedAt: null,
        ...over,
    }
}

function draft(
    over: Partial<KubernetesClusterDraft> = {}
): KubernetesClusterDraft {
    return {
        ...clusterDraftFrom(null),
        name: 'staging',
        apiUrl: 'https://staging.example.com',
        token: 'secret',
        ...over,
    }
}

function runnerDraft(
    over: Partial<KubernetesRunnerDraft> = {}
): KubernetesRunnerDraft {
    return {
        ...runnerDraftFrom(null),
        deploymentName: 'web',
        ...over,
    }
}

describe('clusterDraftFrom', () => {
    it('starts an empty draft with safe defaults', () => {
        expect(clusterDraftFrom(null)).toMatchObject({
            id: null,
            name: '',
            namespace: 'default',
            authMode: 'token',
            token: '',
            caCert: '',
            defaultCluster: false,
        })
    })

    it('copies the saved cluster but never a secret', () => {
        const draftValue = clusterDraftFrom(
            cluster({
                authMode: 'service-account',
                hasToken: true,
                defaultCluster: true,
                ingressClass: 'nginx',
                storageClass: 'fast',
            })
        )
        expect(draftValue).toMatchObject({
            id: 'cluster-1',
            name: 'production',
            authMode: 'service-account',
            ingressClass: 'nginx',
            storageClass: 'fast',
            defaultCluster: true,
            token: '',
            caCert: '',
        })
    })
})

describe('validateClusterDraft', () => {
    it('accepts a valid new token cluster', () => {
        expect(validateClusterDraft(draft())).toEqual({})
    })

    it('requires a name, API URL and namespace', () => {
        const errors = validateClusterDraft({
            ...draft(),
            name: '  ',
            apiUrl: '',
            namespace: 'Bad Namespace',
        })
        expect(errors.name).toBeDefined()
        expect(errors.apiUrl).toBeDefined()
        expect(errors.namespace).toBeDefined()
    })

    it('refuses an API URL with credentials or a non-http scheme', () => {
        expect(
            validateClusterDraft(
                draft({ apiUrl: 'https://user:pass@k8s.example.com' })
            ).apiUrl
        ).toMatch(/without credentials/)
        expect(
            validateClusterDraft(draft({ apiUrl: 'ftp://k8s.example.com' }))
                .apiUrl
        ).toMatch(/without credentials/)
        expect(
            validateClusterDraft(draft({ apiUrl: 'http://k8s.example.com' }))
                .apiUrl
        ).toBeUndefined()
    })

    it('requires a token on create only, and not for service-account', () => {
        expect(validateClusterDraft(draft({ token: '' })).token).toBeDefined()
        expect(
            validateClusterDraft(draft({ id: 'cluster-1', token: '' })).token
        ).toBeUndefined()
        expect(
            validateClusterDraft(
                draft({ authMode: 'service-account', token: '' })
            ).token
        ).toBeUndefined()
    })

    it('keeps ingress and storage classes optional but validates them when set', () => {
        expect(validateClusterDraft(draft())).toEqual({})
        expect(
            validateClusterDraft(
                draft({ ingressClass: 'Bad Class', storageClass: 'Bad Class' })
            )
        ).toMatchObject({
            ingressClass: expect.any(String),
            storageClass: expect.any(String),
        })
    })

    it('allows only one default cluster', () => {
        const existing = [cluster({ defaultCluster: true })]
        expect(
            validateClusterDraft(draft({ defaultCluster: true }), existing)
                .defaultCluster
        ).toBeDefined()
        expect(
            validateClusterDraft(
                draft({
                    id: 'cluster-1',
                    defaultCluster: true,
                }),
                existing
            ).defaultCluster
        ).toBeUndefined()
    })

    it('refuses a duplicate cluster name', () => {
        expect(
            validateClusterDraft(draft({ name: 'PRODUCTION' }), [cluster()])
                .name
        ).toMatch(/already uses this name/)
    })

    it('requires both gateway fields together', () => {
        expect(
            validateClusterDraft(draft({ gatewayName: 'public-gateway' }))
                .gatewayName
        ).toBeDefined()
        expect(
            validateClusterDraft(
                draft({
                    gatewayName: 'public-gateway',
                    gatewayNamespace: 'gateway-system',
                })
            )
        ).toEqual({})
    })
})

describe('clusterStatusView', () => {
    it('maps known statuses to a word and tone', () => {
        expect(clusterStatusView('ready')).toEqual({
            word: 'Ready',
            tone: 'live',
            known: true,
        })
        expect(clusterStatusView('unreachable')).toEqual({
            word: 'Unreachable',
            tone: 'fault',
            known: true,
        })
    })

    it('keeps an unknown or missing status visible', () => {
        expect(clusterStatusView('quarantined')).toEqual({
            word: 'quarantined',
            tone: 'idle',
            known: false,
        })
        expect(clusterStatusView(null)).toEqual({
            word: 'Unknown',
            tone: 'idle',
            known: false,
        })
    })
})

describe('runnerDraftFrom', () => {
    it('flattens the saved runner options into form strings', () => {
        expect(
            runnerDraftFrom({
                clusterId: 'cluster-1',
                namespace: 'workloads',
                deploymentName: 'web',
                ingress: { host: 'web.example.com', className: 'nginx' },
                gateway: { name: 'public', namespace: 'gw' },
                storageClass: 'fast',
                secretRefs: ['app-env', 'db-env'],
                autoscaling: {
                    minReplicas: 2,
                    maxReplicas: 6,
                    targetCpuUtilization: 75,
                },
            })
        ).toEqual({
            clusterId: 'cluster-1',
            namespace: 'workloads',
            deploymentName: 'web',
            ingressHost: 'web.example.com',
            ingressClassName: 'nginx',
            gatewayName: 'public',
            gatewayNamespace: 'gw',
            storageClass: 'fast',
            secretRefs: 'app-env, db-env',
            minReplicas: '2',
            maxReplicas: '6',
            targetCpuUtilization: '75',
        })
    })
})

describe('validateRunnerDraft', () => {
    it('accepts minimal options with blank optional fields', () => {
        expect(validateRunnerDraft(runnerDraft())).toEqual({})
    })

    it('validates namespace and deployment name', () => {
        const errors = validateRunnerDraft(
            runnerDraft({ namespace: '', deploymentName: 'Bad Name' })
        )
        expect(errors.namespace).toBeDefined()
        expect(errors.deploymentName).toBeDefined()
    })

    it('validates an ingress host without a scheme or path', () => {
        expect(
            validateRunnerDraft(
                runnerDraft({ ingressHost: 'https://web.example.com/path' })
            ).ingressHost
        ).toBeDefined()
        expect(
            validateRunnerDraft(runnerDraft({ ingressHost: 'web.example.com' }))
                .ingressHost
        ).toBeUndefined()
    })

    it('requires a host when a gateway is configured', () => {
        const errors = validateRunnerDraft(
            runnerDraft({
                gatewayName: 'public',
                gatewayNamespace: 'gateway-system',
            })
        )
        expect(errors.ingressHost).toBeDefined()
    })

    it('parses secret refs from commas and newlines and refuses a bad name', () => {
        expect(secretRefList(' app-env,\ndb-env, ,app-env\ncache ')).toEqual([
            'app-env',
            'db-env',
            'cache',
        ])
        expect(validateRunnerDraft(runnerDraft()).secretRefs).toBeUndefined()
        expect(
            validateRunnerDraft(
                runnerDraft({ secretRefs: 'app-env, Bad Secret' })
            ).secretRefs
        ).toMatch(/not a valid Secret name/)
    })

    it('requires max > min replicas and a bounded CPU target', () => {
        expect(
            validateRunnerDraft(
                runnerDraft({ minReplicas: '3', maxReplicas: '3' })
            ).maxReplicas
        ).toMatch(/greater than min/)
        expect(
            validateRunnerDraft(
                runnerDraft({ minReplicas: '-1', maxReplicas: '0' })
            )
        ).toMatchObject({
            minReplicas: expect.any(String),
            maxReplicas: expect.any(String),
        })
        expect(
            validateRunnerDraft(
                runnerDraft({ maxReplicas: '5', targetCpuUtilization: '0' })
            ).targetCpuUtilization
        ).toBeDefined()
    })
})

describe('defaultClusterOf', () => {
    it('finds the default row', () => {
        expect(
            defaultClusterOf([
                cluster({ id: 'a' }),
                cluster({ id: 'b', defaultCluster: true }),
            ])?.id
        ).toBe('b')
        expect(defaultClusterOf([cluster()])).toBeNull()
    })
})
