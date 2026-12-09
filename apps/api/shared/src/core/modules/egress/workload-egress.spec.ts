import { describe, expect, it } from 'vitest'

import {
    renderWorkloadEgressRules,
    resolveWorkloadEgress,
} from './workload-egress'

const argv = (commands: readonly { argv: readonly string[] }[]) =>
    commands.map((command) => command.argv.join(' '))

const base = {
    networkName: 'deployer-project-1',
    interfaceName: 'eth1',
    subnet: '10.20.0.0/16',
    selector: { kind: 'interface' as const, value: 'dkre-1234' },
}

describe('resolveWorkloadEgress', () => {
    it('none is engine-internal and drops anything forwarded', () => {
        const plan = resolveWorkloadEgress({ ...base, mode: 'none' })
        expect(plan.internal).toBe(true)
        expect(plan.enforceable).toBe(true)
        expect(argv(renderWorkloadEgressRules(plan).enable)).toContain(
            `-A ${plan.chain} -j DROP`
        )
        expect(argv(renderWorkloadEgressRules(plan).enable)).not.toContainEqual(
            expect.stringContaining('--ctstate')
        )
    })

    it('platform names the configured interface and leaves Docker in charge', () => {
        const plan = resolveWorkloadEgress({ ...base, mode: 'platform' })
        expect(plan.internal).toBe(false)
        const rules = argv(renderWorkloadEgressRules(plan).enable)
        expect(rules).toContain(
            `-I DOCKER-USER 1 -i dkre-1234 -j ${plan.chain}`
        )
        expect(rules).toContain(`-A ${plan.chain} -o eth1 -j RETURN`)
        expect(rules).toContain(`-A ${plan.chain} -j RETURN`)
        // Docker's default NAT still runs; no DROP is appended in platform mode.
        expect(rules.some((rule) => rule.endsWith('-j DROP'))).toBe(false)
    })

    it('static allows only the named destinations and DNS, then drops', () => {
        const plan = resolveWorkloadEgress({
            ...base,
            mode: 'static',
            staticDestinations: ['203.0.113.0/24', '198.51.100.7'],
            dnsResolvers: ['10.20.0.53'],
        })
        const rules = argv(renderWorkloadEgressRules(plan).enable)
        expect(rules).toContain(
            `-A ${plan.chain} -p udp --dport 53 -d 10.20.0.53 -j RETURN`
        )
        expect(rules).toContain(`-A ${plan.chain} -d 203.0.113.0/24 -j RETURN`)
        expect(rules).toContain(`-A ${plan.chain} -d 198.51.100.7 -j RETURN`)
        // The drop is last in the filter chain: every allowed destination returns before it.
        expect(
            rules.filter((rule) => rule.includes(`-A ${plan.chain}`)).at(-1)
        ).toBe(`-A ${plan.chain} -j DROP`)
        expect(rules).toContain(
            `-t nat -A POSTROUTING -s 10.20.0.0/16 -o eth1 -j MASQUERADE`
        )
    })

    it('static without a selector is not enforceable', () => {
        const plan = resolveWorkloadEgress({
            mode: 'static',
            networkName: 'deployer-project-2',
            staticDestinations: ['203.0.113.0/24'],
            selector: null,
        })
        expect(plan.enforceable).toBe(false)
        expect(plan.unenforceableReason).toMatch(/scope/)
    })

    it('static without destinations is not enforceable', () => {
        const plan = resolveWorkloadEgress({
            ...base,
            mode: 'static',
            staticDestinations: [],
        })
        expect(plan.enforceable).toBe(false)
        expect(plan.unenforceableReason).toMatch(/destination/)
    })

    it('a source selector scopes an overlay plan by CIDR, not interface', () => {
        const plan = resolveWorkloadEgress({
            mode: 'static',
            networkName: 'deployer-project-3',
            subnet: '10.30.0.0/16',
            staticDestinations: ['203.0.113.0/24'],
            selector: { kind: 'source', value: '10.30.0.0/16' },
        })
        const rules = argv(renderWorkloadEgressRules(plan).enable)
        expect(rules).toContain(
            `-I DOCKER-USER 1 -s 10.30.0.0/16 -j ${plan.chain}`
        )
    })

    it('disable removes the jump and the chain', () => {
        const plan = resolveWorkloadEgress({ ...base, mode: 'static' })
        const disable = argv(renderWorkloadEgressRules(plan).disable)
        expect(disable).toContain(
            `-D DOCKER-USER -i dkre-1234 -j ${plan.chain}`
        )
        expect(disable).toContain(`-F ${plan.chain}`)
        expect(disable).toContain(`-X ${plan.chain}`)
    })

    it('the chain name is deterministic and short enough for iptables', () => {
        const first = resolveWorkloadEgress({ ...base, mode: 'none' })
        const second = resolveWorkloadEgress({ ...base, mode: 'none' })
        expect(first.chain).toBe(second.chain)
        expect(first.chain.length).toBeLessThanOrEqual(28)
        expect(first.chain).toMatch(/^DEPLOYER-EG-[0-9a-f]{8}$/)
    })
})
