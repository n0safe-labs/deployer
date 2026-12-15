import { describe, expect, it } from 'vitest'

import {
    buildHttpProbeCommand,
    commandMatchesDeclaration,
    containerProbeUrlAllowed,
    healthLatencyMs,
    parseHttpStatus,
    probeMessage,
    probeStatusOfHealth,
    selectProbeContainer,
    shellQuote,
} from './node-probe.rules'

import type { ContainerLogSummary } from '../../../../network/doors/docker-engine/docker-engine'


const SERVICE_ID = '11111111-1111-4111-8111-111111111111'

function container(
    overrides: Partial<ContainerLogSummary> = {}
): ContainerLogSummary {
    return {
        id: 'c1',
        names: ['platform-api.1.abc'],
        labels: {
            'deployer.service_id': SERVICE_ID,
            'deployer.environment': 'production',
            'com.docker.swarm.service.name': 'platform-api',
        },
        running: true,
        ...overrides,
    }
}

describe('the container selector', () => {
    it('selects the service container, preferring a running one', () => {
        const stopped = container({ id: 'old', running: false })
        const running = container({ id: 'new', running: true })
        expect(
            selectProbeContainer([stopped, running], {
                serviceId: SERVICE_ID,
            })?.id
        ).toBe('new')
    })

    it('narrows by environment when the caller knows it', () => {
        const qa = container({
            id: 'qa',
            labels: {
                'deployer.service_id': SERVICE_ID,
                'deployer.environment': 'qa',
            },
        })
        const prod = container({ id: 'prod' })
        expect(
            selectProbeContainer([qa, prod], {
                serviceId: SERVICE_ID,
                environment: 'qa',
            })?.id
        ).toBe('qa')
        expect(
            selectProbeContainer([qa, prod], {
                serviceId: SERVICE_ID,
                environment: 'production',
            })?.id
        ).toBe('prod')
    })

    it('never selects another service or a container with no platform label', () => {
        expect(
            selectProbeContainer(
                [
                    container({ id: 'other', labels: {} }),
                    container({
                        id: 'different',
                        labels: { 'deployer.service_id': 'someone-else' },
                    }),
                ],
                { serviceId: SERVICE_ID }
            )
        ).toBeNull()
    })
})

describe('the container-local URL guard', () => {
    it('allows loopback, private addresses and service names: that is the point', () => {
        for (const url of [
            'http://127.0.0.1:3000/health',
            'http://10.0.0.7:8080/health',
            'http://[::1]:3000/health',
            'https://platform-api/health',
        ]) {
            expect(containerProbeUrlAllowed(new URL(url)), url).toBe(true)
        }
    })

    it('refuses the metadata endpoints, credentials, query, fragment and traversal', () => {
        for (const url of [
            'http://169.254.169.254/latest/meta-data',
            'http://metadata.google.internal/computeMetadata/v1',
            'http://user:pass@127.0.0.1/health',
            'http://127.0.0.1/health?token=secret',
            'http://127.0.0.1/health#fragment',
            // URL normalises `..` away before the guard sees it; an encoded
            // space is a path the shell probe must still refuse.
            'http://127.0.0.1/he%20alth',
            'ftp://127.0.0.1/health',
        ]) {
            expect(containerProbeUrlAllowed(new URL(url)), url).toBe(false)
        }
    })
})

describe('the HTTP probe command', () => {
    it('uses wget spider for a plain GET and touches no file', () => {
        const command = buildHttpProbeCommand({
            url: 'http://127.0.0.1:3000/health',
            method: 'GET',
            expectedStatus: null,
            expectedText: null,
        })
        expect(command).toContain('wget --no-verbose --tries=1 --spider')
        expect(command).not.toContain('deployer-probe.body')
    })

    it('uses curl and prints the status marker when a status is expected', () => {
        const command = buildHttpProbeCommand({
            url: 'http://127.0.0.1:3000/health',
            method: 'POST',
            expectedStatus: 204,
            expectedText: null,
        })
        expect(command).toContain('-X POST')
        expect(command).toContain('DEPLOYER_PROBE_STATUS')
        expect(command).toContain('[ "$code" = \'204\' ]')
    })

    it('quotes an expected body so it cannot break out of the shell', () => {
        const command = buildHttpProbeCommand({
            url: 'http://127.0.0.1/health',
            method: 'GET',
            expectedStatus: 200,
            expectedText: "ok'; rm -rf /",
        })
        expect(command).toContain("grep -Fq 'ok'\\''; rm -rf /'")
        expect(shellQuote("a'b")).toBe("'a'\\''b'")
    })

    it('reads only the last status marker', () => {
        expect(
            parseHttpStatus(
                'DEPLOYER_PROBE_STATUS:503\nDEPLOYER_PROBE_STATUS:200\n'
            )
        ).toBe(200)
        expect(parseHttpStatus('no marker')).toBeNull()
        expect(parseHttpStatus('DEPLOYER_PROBE_STATUS:999')).toBeNull()
    })
})

describe('the health verdict', () => {
    it('only re-runs a command the container declares', () => {
        expect(
            commandMatchesDeclaration(
                'wget -q --spider http://x',
                'wget -q --spider http://x'
            )
        ).toBe(true)
        expect(
            commandMatchesDeclaration('wget -q --spider http://x', 'rm -rf /')
        ).toBe(false)
        expect(commandMatchesDeclaration(null, 'rm -rf /')).toBe(false)
    })

    it('maps Docker health without inventing a healthy for none', () => {
        expect(probeStatusOfHealth('healthy')).toBe('healthy')
        expect(probeStatusOfHealth('unhealthy')).toBe('unhealthy')
        expect(probeStatusOfHealth('starting')).toBe('starting')
        expect(probeStatusOfHealth('none')).toBe('unknown')
    })

    it('measures the healthcheck duration only when Docker recorded both ends', () => {
        expect(
            healthLatencyMs({
                start: '2026-12-08T12:00:00.000Z',
                end: '2026-12-08T12:00:00.120Z',
            })
        ).toBe(120)
        expect(healthLatencyMs({ start: null, end: null })).toBeNull()
        expect(
            healthLatencyMs({
                start: '2026-12-08T12:00:01.000Z',
                end: '2026-12-08T12:00:00.000Z',
            })
        ).toBeNull()
    })

    it('never puts command output into the message', () => {
        const message = probeMessage({
            mode: 'command',
            status: 'unhealthy',
            exitCode: 7,
            timedOut: false,
            httpStatus: null,
        })
        expect(message).toBe('probe exited 7')
        expect(
            probeMessage({
                mode: 'http',
                status: 'healthy',
                exitCode: 0,
                timedOut: false,
                httpStatus: 200,
            })
        ).toBe('status 200')
    })
})
