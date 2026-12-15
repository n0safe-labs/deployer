import { describe, expect, it } from 'vitest'

import {
    planWorkloadTrafficPolicy,
    type WorkloadTrafficPolicyInput,
} from '../workload-traffic-policy/workload-traffic-policy'

import {
    toTrafficPolicyReportView,
    workloadIdentityOf,
    type TrafficPolicyReportScope,
    type TrafficPolicyReportView,
} from './traffic-policy-report'

const GROUP_ID = '11111111-1111-1111-1111-111111111111'
const SERVICE_ID = '22222222-2222-2222-2222-222222222222'

function plan(overrides: Partial<WorkloadTrafficPolicyInput> = {}) {
    return planWorkloadTrafficPolicy({
        runtimeKind: 'docker',
        stance: 'deny-all',
        mutualTls: false,
        material: { edgeCaFile: false, workloadCert: false },
        ...overrides,
    })
}

function groupScope(
    overrides: Partial<
        Extract<TrafficPolicyReportScope, { scopeKind: 'group' }>
    > = {}
) {
    return {
        envKind: 'production',
        scopeKind: 'group',
        groupId: GROUP_ID,
        ...overrides,
    } as const
}

describe('traffic policy report mapper', () => {
    it('maps a fully enforced Kubernetes policy to a report row', () => {
        const view = toTrafficPolicyReportView(
            plan({
                runtimeKind: 'kubernetes',
                stance: 'deny-all',
                mutualTls: true,
                material: { edgeCaFile: true, workloadCert: true },
            }),
            groupScope()
        )
        expect(view).toEqual({
            envKind: 'production',
            scopeKind: 'group',
            groupId: GROUP_ID,
            serviceId: null,
            runtimeKind: 'kubernetes',
            stance: 'deny-all',
            mutualTls: true,
            ingressEnforced: true,
            workloadIdentity: 'workload-mtls',
            enforcementState: 'enforced',
            reason: null,
        })
    })

    it('records edge-only mTLS as partial, not as mutual TLS', () => {
        const view = toTrafficPolicyReportView(
            plan({
                runtimeKind: 'docker',
                mutualTls: true,
                material: { edgeCaFile: true, workloadCert: false },
            }),
            groupScope()
        )
        expect(view.workloadIdentity).toBe('edge-mtls')
        expect(view.enforcementState).toBe('partial')
        expect(view.reason).toContain('docker')
        expect(view.reason).toContain('no workload identity')
    })

    it('records a requested but unenforceable identity as unsupported with the refusal', () => {
        const view = toTrafficPolicyReportView(
            plan({
                runtimeKind: 'swarm',
                mutualTls: true,
                material: { edgeCaFile: false, workloadCert: false },
            }),
            groupScope()
        )
        expect(view.workloadIdentity).toBe('unsupported')
        expect(view.enforcementState).toBe('partial')
        expect(view.reason).toContain('client CA file')
        expect(view.reason).toContain('swarm')
        expect(view.reason).toContain('no workload identity')
    })

    it('records an unrequested mutual TLS as none with no refusal', () => {
        const view = toTrafficPolicyReportView(
            plan({ stance: 'allow-inside', mutualTls: false }),
            groupScope()
        )
        expect(view.workloadIdentity).toBe('none')
        expect(view.enforcementState).toBe('enforced')
        expect(view.ingressEnforced).toBe(true)
        expect(view.reason).toBeNull()
        expect(view.mutualTls).toBe(false)
    })

    it('keeps the workload identity when only the edge leg is missing', () => {
        const view = toTrafficPolicyReportView(
            plan({
                runtimeKind: 'kubernetes',
                mutualTls: true,
                material: { edgeCaFile: false, workloadCert: true },
            }),
            groupScope()
        )
        expect(view.workloadIdentity).toBe('workload-mtls')
        expect(view.enforcementState).toBe('partial')
        expect(view.reason).toContain('client CA file')
    })

    it('supports service scope and trims the environment kind', () => {
        const view = toTrafficPolicyReportView(
            plan({
                runtimeKind: 'kubernetes',
                mutualTls: true,
                material: { edgeCaFile: true, workloadCert: true },
            }),
            {
                envKind: '  production  ',
                scopeKind: 'service',
                serviceId: SERVICE_ID,
                groupId: GROUP_ID,
            }
        )
        expect(view).toMatchObject({
            envKind: 'production',
            scopeKind: 'service',
            groupId: GROUP_ID,
            serviceId: SERVICE_ID,
        })
    })

    it('refuses an incomplete scope instead of writing an invalid row', () => {
        expect(() =>
            toTrafficPolicyReportView(plan(), {
                envKind: 'production',
                scopeKind: 'group',
                groupId: '   ',
            })
        ).toThrow('group id')
        expect(() =>
            toTrafficPolicyReportView(plan(), {
                envKind: '',
                scopeKind: 'group',
                groupId: GROUP_ID,
            })
        ).toThrow('env kind')
        expect(() =>
            toTrafficPolicyReportView(plan(), {
                envKind: 'production',
                scopeKind: 'service',
                serviceId: '   ',
            })
        ).toThrow('service id')
    })

    it('is JSON-serializable and carries no paths or material', () => {
        const view = toTrafficPolicyReportView(
            plan({
                runtimeKind: 'docker',
                mutualTls: true,
                material: { edgeCaFile: true, workloadCert: false },
            }),
            groupScope()
        ) satisfies TrafficPolicyReportView
        expect(JSON.parse(JSON.stringify(view))).toEqual(view)
        expect(JSON.stringify(view)).not.toContain('/etc/')
        expect(JSON.stringify(view)).not.toContain('edgeCaFile')
    })

    it('names the strongest identity the plan actually enforces', () => {
        expect(workloadIdentityOf(plan({ mutualTls: false }))).toBe('none')
        expect(
            workloadIdentityOf(
                plan({
                    runtimeKind: 'kubernetes',
                    mutualTls: true,
                    material: { edgeCaFile: true, workloadCert: true },
                })
            )
        ).toBe('workload-mtls')
        expect(
            workloadIdentityOf(
                plan({
                    mutualTls: true,
                    material: { edgeCaFile: true, workloadCert: false },
                })
            )
        ).toBe('edge-mtls')
        expect(workloadIdentityOf(plan({ mutualTls: true }))).toBe(
            'unsupported'
        )
    })
})
