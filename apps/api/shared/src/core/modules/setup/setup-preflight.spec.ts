import { describe, expect, it } from 'vitest'

import { runSetupPreflight, setupPreflightProbeFrom } from './setup-preflight'

const SELF = 'aaaaaaaaaaaa1111111111111111111111111111111111111111111111111111'
const PROJECT = 'com.docker.compose.project'

function portsOutcome(input: {
    containers: Parameters<typeof setupPreflightProbeFrom>[0]['containers']
    selfContainerId?: string
}) {
    const report = runSetupPreflight(
        setupPreflightProbeFrom({
            dockerVersion: '29.0.0',
            dockerObservable: true,
            alreadyInstalled: false,
            dataPath: '/tmp',
            now: new Date('2026-01-01T00:00:00Z'),
            ...input,
        })
    )
    return report.checks.find((check) => check.id === 'ports')
}

const ingress = {
    Id: 'bbbbbbbbbbbb2222222222222222222222222222222222222222222222222222',
    Names: ['/compose-traefik'],
    Labels: { [PROJECT]: 'compose' },
    Ports: [{ PublicPort: 80, Type: 'tcp' }],
}
const setup = {
    Id: SELF,
    Names: ['/compose-setup-dev'],
    Labels: { [PROJECT]: 'compose' },
    Ports: [],
}
const stranger = {
    Id: 'cccccccccccc3333333333333333333333333333333333333333333333333333',
    Names: ['/nginx'],
    Labels: { [PROJECT]: 'other' },
    Ports: [{ PublicPort: 80, Type: 'tcp' }],
}

describe('setup preflight: required ports', () => {
    it("does not count the stack's own ingress as a conflict", () => {
        const check = portsOutcome({
            containers: [setup, ingress],
            selfContainerId: SELF.slice(0, 12),
        })
        expect(check?.outcome).toBe('ok')
    })

    it('still fails on a container from another project holding the port', () => {
        const check = portsOutcome({
            containers: [setup, ingress, stranger],
            selfContainerId: SELF.slice(0, 12),
        })
        expect(check?.outcome).toBe('failed')
        expect(check?.detail).toContain('nginx')
        expect(check?.detail).not.toContain('compose-traefik')
    })

    it('forgives nothing when it cannot tell which container it runs in', () => {
        expect(portsOutcome({ containers: [setup, ingress] })?.outcome).toBe(
            'failed'
        )
        expect(
            portsOutcome({
                containers: [setup, ingress],
                selfContainerId: 'dddddddddddd',
            })?.outcome
        ).toBe('failed')
    })

    it("does not count the platform's OWN ingress as a conflict, even though it is created outside compose", () => {
        // Measured on a first prod install: the orchestrator starts a bootstrap
        // ingress through the Docker API (no compose-project label) that binds
        // :80 to serve the wizard, and the check then demanded that port back.
        const bootstrap = {
            Id: 'eeeeeeeeeeee4444444444444444444444444444444444444444444444444444',
            Names: ['/deployer-traefik'],
            Labels: {
                'deployer.managed': 'true',
                'deployer.bootstrap': 'true',
            },
            Ports: [{ PublicPort: 80, Type: 'tcp' }],
        }
        const check = portsOutcome({
            containers: [setup, bootstrap],
            selfContainerId: SELF.slice(0, 12),
        })
        expect(check?.outcome).toBe('ok')

        // The marker is the ONLY reason it is forgiven: the same container
        // without it is a stranger holding :80.
        expect(
            portsOutcome({
                containers: [setup, { ...bootstrap, Labels: {} }],
                selfContainerId: SELF.slice(0, 12),
            })?.outcome
        ).toBe('failed')
    })

    it('forgives nothing for a container started outside compose', () => {
        const bare = { ...setup, Labels: {} }
        expect(
            portsOutcome({
                containers: [bare, ingress],
                selfContainerId: SELF.slice(0, 12),
            })?.outcome
        ).toBe('failed')
    })
})
