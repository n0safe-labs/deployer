import { describe, expect, it } from 'vitest'

import {
    parseWorkloadEgressPolicy,
    renderWorkloadEgressJump,
    renderWorkloadEgressRules,
    resolveWorkloadEgress,
    WORKLOAD_EGRESS_POLICY_LABEL,
    WorkloadEgressRulesError,
    workloadEgressLabels,
    workloadEgressPolicy,
} from './workload-egress'

const argv = (commands: readonly { argv: readonly string[] }[]) =>
    commands.map((command) => command.argv.join(' '))

const base = {
    serviceName: 'deployer-orders-web',
    boundaryId: 'project-1',
    networkName: 'deployer-project-1',
    boundaryNetworkName: 'deployer-project-1',
    platformNetworkName: 'deployer-platform-overlay',
    interfaceName: 'eth1',
    boundarySubnet: '10.20.0.0/16',
    platformSubnet: '10.10.0.0/24',
    staticDestinations: ['203.0.113.0/24', '198.51.100.7'],
    dnsResolvers: ['10.20.0.53'],
}

describe('resolveWorkloadEgress', () => {
    it('none is engine-internal and its chain drops everything not intra-boundary/reply', () => {
        const plan = resolveWorkloadEgress({ ...base, mode: 'none' })
        expect(plan.internal).toBe(true)
        expect(plan.enforceable).toBe(true)
        const rules = argv(renderWorkloadEgressRules(plan).enable)
        expect(rules).toContain(
            `-A ${plan.chain} -m conntrack --ctstate RELATED,ESTABLISHED -j RETURN`
        )
        expect(rules).toContain(`-A ${plan.chain} -d 10.20.0.0/16 -j RETURN`)
        expect(rules).toContain(`-A ${plan.chain} -d 10.10.0.0/24 -j DROP`)
        expect(rules.at(-1)).toBe(`-A ${plan.chain} -j DROP`)
        // No DNS resolver and no static destination is allow-listed in `none`.
        expect(rules.some((rule) => rule.includes('--dport 53'))).toBe(false)
        expect(rules).not.toContain(
            `-A ${plan.chain} -d 203.0.113.0/24 -j RETURN`
        )
    })

    it('static allows reply, intra-boundary, DNS and destinations, then drops', () => {
        const plan = resolveWorkloadEgress({ ...base, mode: 'static' })
        const rules = argv(renderWorkloadEgressRules(plan).enable)
        expect(rules).toContain(
            `-A ${plan.chain} -m conntrack --ctstate RELATED,ESTABLISHED -j RETURN`
        )
        expect(rules).toContain(`-A ${plan.chain} -d 10.20.0.0/16 -j RETURN`)
        expect(rules).toContain(
            `-A ${plan.chain} -p udp --dport 53 -d 10.20.0.53/32 -j RETURN`
        )
        expect(rules).toContain(
            `-A ${plan.chain} -p tcp --dport 53 -d 10.20.0.53/32 -j RETURN`
        )
        expect(rules).toContain(
            `-A ${plan.chain} -d 198.51.100.7/32 -j RETURN`
        )
        expect(rules).toContain(`-A ${plan.chain} -d 203.0.113.0/24 -j RETURN`)
        // The drop is last in the filter chain: every allowed destination returns before it.
        expect(
            rules.filter((rule) => rule.includes(`-A ${plan.chain}`)).at(-1)
        ).toBe(`-A ${plan.chain} -j DROP`)
        expect(rules).toContain(
            `-t nat -A POSTROUTING -s 10.20.0.0/16 -o eth1 -j MASQUERADE`
        )
    })

    it('platform allows remaining egress but still drops new cross-project traffic', () => {
        const plan = resolveWorkloadEgress({ ...base, mode: 'platform' })
        expect(plan.internal).toBe(false)
        const rules = argv(renderWorkloadEgressRules(plan).enable)
        expect(rules).toContain(
            `-A ${plan.chain} -m conntrack --ctstate RELATED,ESTABLISHED -j RETURN`
        )
        expect(rules).toContain(`-A ${plan.chain} -d 10.10.0.0/24 -j DROP`)
        expect(
            rules.filter((rule) => rule.includes(`-A ${plan.chain}`)).at(-1)
        ).toBe(`-A ${plan.chain} -j RETURN`)
        expect(rules.some((rule) => rule.endsWith('-j DROP'))).toBe(true)
    })

    it('the cross-project drop is present for every mode', () => {
        for (const mode of ['platform', 'static', 'none'] as const) {
            const plan = resolveWorkloadEgress({ ...base, mode })
            expect(
                argv(renderWorkloadEgressRules(plan).enable)
            ).toContain(`-A ${plan.chain} -d 10.10.0.0/24 -j DROP`)
        }
    })

    it('platform without the platform subnet is refused, not allowed', () => {
        const plan = resolveWorkloadEgress({
            ...base,
            mode: 'platform',
            platformSubnet: null,
        })
        expect(plan.enforceable).toBe(false)
        expect(plan.unenforceableReason).toMatch(/cross-project/)
    })

    it('static without destinations or a boundary subnet is refused', () => {
        const noDestinations = resolveWorkloadEgress({
            ...base,
            mode: 'static',
            staticDestinations: [],
        })
        expect(noDestinations.enforceable).toBe(false)
        expect(noDestinations.unenforceableReason).toMatch(/destination/)
        const noBoundary = resolveWorkloadEgress({
            ...base,
            mode: 'static',
            boundarySubnet: null,
        })
        expect(noBoundary.enforceable).toBe(false)
        expect(noBoundary.unenforceableReason).toMatch(/boundary subnet/)
    })

    it('the chain is per workload, deterministic and short enough for iptables', () => {
        const first = resolveWorkloadEgress({ ...base, mode: 'none' })
        const second = resolveWorkloadEgress({ ...base, mode: 'none' })
        const sibling = resolveWorkloadEgress({
            ...base,
            mode: 'none',
            serviceName: 'deployer-orders-worker',
        })
        expect(first.chain).toBe(second.chain)
        expect(first.chain).not.toBe(sibling.chain)
        expect(first.chain.length).toBeLessThanOrEqual(28)
        expect(first.chain).toMatch(/^DEPLOYER-EG-[0-9a-f]{8}$/)
    })
})

describe('renderWorkloadEgressJump', () => {
    it('prefers a resolved task address and is idempotent through -C', () => {
        const plan = resolveWorkloadEgress({ ...base, mode: 'static' })
        const jump = renderWorkloadEgressJump(plan.chain, {
            kind: 'source',
            value: '10.20.0.17',
        })
        expect(jump.argv).toEqual([
            '-I',
            'DOCKER-USER',
            '1',
            '-s',
            '10.20.0.17/32',
            '-j',
            plan.chain,
        ])
        expect(jump.ifMissing).toEqual([
            '-C',
            'DOCKER-USER',
            '-s',
            '10.20.0.17/32',
            '-j',
            plan.chain,
        ])
    })

    it('accepts the boundary-subnet fallback', () => {
        const plan = resolveWorkloadEgress({ ...base, mode: 'static' })
        expect(
            renderWorkloadEgressJump(plan.chain, {
                kind: 'source',
                value: '10.20.0.0/16',
            }).argv
        ).toEqual([
            '-I',
            'DOCKER-USER',
            '1',
            '-s',
            '10.20.0.0/16',
            '-j',
            plan.chain,
        ])
    })
})

describe('validation', () => {
    it('rejects a chain that is not DEPLOYER-EG-<hex>', () => {
        expect(() =>
            resolveWorkloadEgress({
                ...base,
                mode: 'static',
                chain: '-A INPUT',
            })
        ).toThrow(WorkloadEgressRulesError)
    })

    it('rejects arbitrary CIDRs, hostnames and interface names', () => {
        expect(() =>
            resolveWorkloadEgress({
                ...base,
                mode: 'static',
                staticDestinations: ['example.com'],
            })
        ).toThrow(/IPv4/)
        expect(() =>
            resolveWorkloadEgress({
                ...base,
                mode: 'static',
                boundarySubnet: '10.20.0.0/33',
            })
        ).toThrow(/prefix/)
        expect(() =>
            resolveWorkloadEgress({
                ...base,
                mode: 'platform',
                interfaceName: 'eth0 -j ACCEPT',
            })
        ).toThrow(/interface/)
        expect(() =>
            renderWorkloadEgressJump('DEPLOYER-EG-00000000', {
                kind: 'source',
                value: 'not an address',
            })
        ).toThrow(/IPv4/)
    })
})

describe('policy labels', () => {
    it('round-trips the validated policy', () => {
        const plan = resolveWorkloadEgress({ ...base, mode: 'static' })
        const policy = workloadEgressPolicy(plan)
        const labels = workloadEgressLabels(policy)
        expect(labels['deployer.egress.mode']).toBe('static')
        expect(labels['deployer.egress.chain']).toBe(plan.chain)
        const parsed = parseWorkloadEgressPolicy(labels)
        expect(parsed.ok).toBe(true)
        if (parsed.ok) expect(parsed.policy).toEqual(policy)
    })

    it('refuses a malformed or tampered policy label', () => {
        expect(
            parseWorkloadEgressPolicy({
                [WORKLOAD_EGRESS_POLICY_LABEL]: '{not json',
            }).ok
        ).toBe(false)

        const plan = resolveWorkloadEgress({ ...base, mode: 'static' })
        const policy = workloadEgressPolicy(plan)
        expect(
            parseWorkloadEgressPolicy({
                [WORKLOAD_EGRESS_POLICY_LABEL]: JSON.stringify({
                    ...policy,
                    chain: 'DEPLOYER-EG-ffffffff',
                }),
            }).ok
        ).toBe(false)
        expect(
            parseWorkloadEgressPolicy({
                [WORKLOAD_EGRESS_POLICY_LABEL]: JSON.stringify({
                    ...policy,
                    mode: 'platform',
                    staticDestinations: ['bad host'],
                }),
            }).ok
        ).toBe(false)
    })
})
