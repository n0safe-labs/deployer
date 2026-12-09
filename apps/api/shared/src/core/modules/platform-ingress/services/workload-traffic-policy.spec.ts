import { describe, expect, it } from 'vitest'

import {
    DEFAULT_TRAFFIC_POLICY_SERVER_TRANSPORT,
    DEFAULT_TRAFFIC_POLICY_TLS_OPTION,
    assertTrafficPolicyClaimable,
    capabilityReport,
    planWorkloadTrafficPolicy,
    traefikTrafficPolicyDocument,
    type RuntimeKind,
    type WorkloadTrafficPolicyInput,
} from './workload-traffic-policy'

const RUNTIMES: readonly RuntimeKind[] = [
    'docker',
    'swarm',
    'kubernetes',
    'nomad',
    'compose',
]

function plan(overrides: Partial<WorkloadTrafficPolicyInput> = {}) {
    return planWorkloadTrafficPolicy({
        runtimeKind: 'docker',
        stance: 'deny-all',
        mutualTls: false,
        material: { edgeCaFile: false, workloadCert: false },
        ...overrides,
    })
}

describe('workload traffic policy', () => {
    it('enforces deny-all as the ingress-wide default deny on every runtime', () => {
        for (const runtimeKind of RUNTIMES) {
            const policy = plan({ runtimeKind, stance: 'deny-all' })
            expect(policy.concerns.stance).toEqual({
                enforced: true,
                mechanism: 'traefik-ingress-default-deny',
                reason: null,
            })
            expect(policy.state).toBe('enforced')
            expect(policy.claimable).toBe(true)
            expect(assertTrafficPolicyClaimable(policy)).toBeNull()
        }
    })

    it('reports allow-inside as a routing default, never as an mTLS claim', () => {
        const policy = plan({ stance: 'allow-inside' })
        expect(policy.concerns.stance).toEqual({
            enforced: true,
            mechanism: 'traefik-ingress-default-allow',
            reason: null,
        })
        expect(policy.concerns.edgeMtls.enforced).toBe(false)
        expect(policy.concerns.workloadMtls.enforced).toBe(false)
        expect(policy.mutualTls).toBe(false)
        expect(policy.state).toBe('enforced')
        expect(policy.claimable).toBe(true)
    })

    it('enforces edge mTLS on every runtime when a client CA is installed', () => {
        for (const runtimeKind of RUNTIMES) {
            const policy = plan({
                runtimeKind,
                mutualTls: true,
                material: { edgeCaFile: true, workloadCert: false },
            })
            expect(policy.concerns.edgeMtls).toEqual({
                enforced: true,
                mechanism: 'traefik-tls-client-auth',
                reason: null,
            })
        }
    })

    it('refuses edge mTLS with a precise reason when no client CA exists', () => {
        for (const runtimeKind of RUNTIMES) {
            const policy = plan({
                runtimeKind,
                mutualTls: true,
                material: { edgeCaFile: false, workloadCert: true },
            })
            expect(policy.concerns.edgeMtls.enforced).toBe(false)
            expect(policy.concerns.edgeMtls.reason).toContain('client CA file')
        }
    })

    it('enforces workload mTLS only on Kubernetes with a workload certificate', () => {
        const kubernetes = plan({
            runtimeKind: 'kubernetes',
            mutualTls: true,
            material: { edgeCaFile: true, workloadCert: true },
        })
        expect(kubernetes.concerns.workloadMtls).toEqual({
            enforced: true,
            mechanism: 'workload-identity-mtls',
            reason: null,
        })

        for (const runtimeKind of [
            'docker',
            'swarm',
            'nomad',
            'compose',
        ] as const) {
            const policy = plan({
                runtimeKind,
                mutualTls: true,
                material: { edgeCaFile: true, workloadCert: true },
            })
            expect(policy.concerns.workloadMtls.enforced).toBe(false)
            expect(policy.concerns.workloadMtls.reason).toContain(runtimeKind)
            expect(policy.concerns.workloadMtls.reason).toContain(
                'no workload identity or certificate injection'
            )
        }

        const missingCertificate = plan({
            runtimeKind: 'kubernetes',
            mutualTls: true,
            material: { edgeCaFile: true, workloadCert: false },
        })
        expect(missingCertificate.concerns.workloadMtls.enforced).toBe(false)
        expect(missingCertificate.concerns.workloadMtls.reason).toContain(
            'workload certificate'
        )
    })

    it('summarises only the requested policy in state and claimable', () => {
        const fullyEnforced = plan({
            runtimeKind: 'kubernetes',
            mutualTls: true,
            material: { edgeCaFile: true, workloadCert: true },
        })
        expect(fullyEnforced.state).toBe('enforced')
        expect(fullyEnforced.claimable).toBe(true)
        expect(assertTrafficPolicyClaimable(fullyEnforced)).toBeNull()

        const edgeOnly = plan({
            runtimeKind: 'docker',
            mutualTls: true,
            material: { edgeCaFile: true, workloadCert: false },
        })
        expect(edgeOnly.state).toBe('partial')
        expect(edgeOnly.claimable).toBe(false)

        const noIdentity = plan({
            runtimeKind: 'docker',
            mutualTls: true,
        })
        expect(noIdentity.state).toBe('partial')
        expect(noIdentity.claimable).toBe(false)

        const noMtlsRequested = plan({ mutualTls: false })
        expect(noMtlsRequested.state).toBe('enforced')
        expect(noMtlsRequested.claimable).toBe(true)
    })

    it('returns a fail-closed refusal naming the runtime and every missing leg', () => {
        const refusal = assertTrafficPolicyClaimable(
            plan({ runtimeKind: 'docker', mutualTls: true })
        )
        expect(refusal).not.toBeNull()
        expect(refusal).toContain('docker')
        expect(refusal).toContain('client CA file')
        expect(refusal).toContain('no workload identity')

        const edgeMissing = assertTrafficPolicyClaimable(
            plan({
                runtimeKind: 'kubernetes',
                mutualTls: true,
                material: { edgeCaFile: false, workloadCert: true },
            })
        )
        expect(edgeMissing).toContain('client CA file')
        expect(edgeMissing).not.toContain('no workload identity')
    })

    it('builds the exact Traefik fragments that are enforceable', () => {
        const policy = plan({
            runtimeKind: 'kubernetes',
            mutualTls: true,
            material: { edgeCaFile: true, workloadCert: true },
        })
        expect(
            traefikTrafficPolicyDocument(policy, {
                edgeCaFiles: [
                    '/etc/traefik/client-ca/ca.pem',
                    '/etc/traefik/client-ca/root.pem',
                ],
                forwardingTimeouts: {
                    responseHeaderTimeout: '30s',
                    dialTimeout: '5s',
                },
            })
        ).toEqual({
            tls: {
                options: {
                    [DEFAULT_TRAFFIC_POLICY_TLS_OPTION]: {
                        clientAuth: {
                            caFiles: [
                                '/etc/traefik/client-ca/ca.pem',
                                '/etc/traefik/client-ca/root.pem',
                            ],
                            clientAuthType: 'RequireAndVerifyClientCert',
                        },
                    },
                },
            },
            http: {
                serversTransport: {
                    [DEFAULT_TRAFFIC_POLICY_SERVER_TRANSPORT]: {
                        forwardingTimeouts: {
                            responseHeaderTimeout: '30s',
                            dialTimeout: '5s',
                        },
                    },
                },
            },
        })
    })

    it('uses deterministic custom names and only emits defined timeouts', () => {
        const policy = plan({
            runtimeKind: 'swarm',
            mutualTls: true,
            material: { edgeCaFile: true, workloadCert: false },
        })
        expect(
            traefikTrafficPolicyDocument(policy, {
                edgeCaFiles: ['/etc/traefik/client-ca/ca.pem'],
                tlsOptionName: 'boundary-clients',
                serverTransportName: 'tr-api',
                forwardingTimeouts: {
                    responseHeaderTimeout: '15s',
                    idleConnTimeout: '90s',
                },
            })
        ).toEqual({
            tls: {
                options: {
                    'boundary-clients': {
                        clientAuth: {
                            caFiles: ['/etc/traefik/client-ca/ca.pem'],
                            clientAuthType: 'RequireAndVerifyClientCert',
                        },
                    },
                },
            },
            http: {
                serversTransport: {
                    'tr-api': {
                        forwardingTimeouts: {
                            responseHeaderTimeout: '15s',
                            idleConnTimeout: '90s',
                        },
                    },
                },
            },
        })
    })

    it('omits fragments instead of emitting placeholders', () => {
        const unsupported = plan({
            runtimeKind: 'docker',
            mutualTls: true,
            material: { edgeCaFile: false, workloadCert: false },
        })
        expect(
            traefikTrafficPolicyDocument(unsupported, {
                edgeCaFiles: ['/etc/traefik/client-ca/ca.pem'],
            })
        ).toEqual({})

        // CA material exists, but the caller gave no mounted path: no fake CA.
        const noCaPath = plan({
            runtimeKind: 'kubernetes',
            mutualTls: true,
            material: { edgeCaFile: true, workloadCert: true },
        })
        expect(traefikTrafficPolicyDocument(noCaPath)).toEqual({})

        // Mutual TLS is off: edge client auth is not a fragment to publish.
        const notRequested = plan({
            runtimeKind: 'kubernetes',
            mutualTls: false,
            material: { edgeCaFile: true, workloadCert: true },
        })
        expect(
            traefikTrafficPolicyDocument(notRequested, {
                edgeCaFiles: ['/etc/traefik/client-ca/ca.pem'],
            })
        ).toEqual({})

        // Timeouts are independent of the identity claim.
        expect(
            traefikTrafficPolicyDocument(notRequested, {
                forwardingTimeouts: { responseHeaderTimeout: '30s' },
            })
        ).toEqual({
            http: {
                serversTransport: {
                    [DEFAULT_TRAFFIC_POLICY_SERVER_TRANSPORT]: {
                        forwardingTimeouts: { responseHeaderTimeout: '30s' },
                    },
                },
            },
        })
    })

    it('capability report is serializable and carries no secrets or paths', () => {
        const policy = plan({
            runtimeKind: 'docker',
            stance: 'allow-inside',
            mutualTls: true,
            material: { edgeCaFile: false, workloadCert: false },
        })
        const report = capabilityReport(policy)
        expect(report).toEqual({
            runtime: 'docker',
            stance: 'allow-inside',
            mutualTls: true,
            state: 'partial',
            claimable: false,
            concerns: policy.concerns,
        })
        expect(report).not.toHaveProperty('material')
        expect(JSON.parse(JSON.stringify(report))).toEqual(report)
        expect(JSON.stringify(report)).not.toContain('/etc/')
        expect(JSON.stringify(report)).not.toContain('BEGIN CERTIFICATE')
    })
})
