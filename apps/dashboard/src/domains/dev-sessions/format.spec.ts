import { describe, expect, it } from 'vitest'

import {
    buildDevSessionCommands,
    capabilityAttribution,
    devSessionCapabilityAllowsStart,
    devSessionRefusalFromError,
    devSessionStateMark,
    formatDurationMs,
    formatExpiresIn,
    formatHeartbeatFreshness,
    formatSessionAge,
    isLiveDevSessionState,
    isTerminalDevSessionState,
} from './format'

import type { DevSessionCapability } from './types'

const NOW = new Date('2026-12-13T12:00:00.000Z')

function capability(
    patch: Partial<DevSessionCapability> = {}
): DevSessionCapability {
    return {
        serviceId: 'svc-1',
        environment: 'development',
        kind: 'development',
        enabled: true,
        allowDeployment: false,
        allowPreview: false,
        allowDevSession: true,
        enabledBy: null,
        enabledAt: null,
        updatedBy: null,
        updatedAt: '2026-12-01T09:00:00.000Z',
        ...patch,
    }
}

describe('formatDurationMs', () => {
    it('formats sub-minute, minute, hour and day spans', () => {
        expect(formatDurationMs(0)).toBe('0s')
        expect(formatDurationMs(45_000)).toBe('45s')
        expect(formatDurationMs(125_000)).toBe('2m 5s')
        expect(formatDurationMs(3_723_000)).toBe('1h 2m')
        expect(formatDurationMs(90_061_000)).toBe('1d 1h')
    })

    it('clamps negative and non-finite spans to 0s', () => {
        expect(formatDurationMs(-5)).toBe('0s')
        expect(formatDurationMs(Number.POSITIVE_INFINITY)).toBe('0s')
    })
})

describe('age / expiry / heartbeat against an injected now', () => {
    it('ages a started session and says so before it starts', () => {
        expect(formatSessionAge('2026-12-13T11:58:55.000Z', NOW)).toBe('1m 5s')
        expect(formatSessionAge(null, NOW)).toBe('Not started yet')
    })

    it('counts TTL down and reports a passed expiry', () => {
        expect(formatExpiresIn('2026-12-13T13:00:00.000Z', NOW)).toBe('1h 0m')
        expect(formatExpiresIn('2026-12-13T11:00:00.000Z', NOW)).toBe('Expired')
        expect(formatExpiresIn(null, NOW)).toBe('Not recorded')
    })

    it('reports heartbeat freshness, or its absence', () => {
        expect(formatHeartbeatFreshness('2026-12-13T11:59:30.000Z', NOW)).toBe(
            '30s ago'
        )
        expect(formatHeartbeatFreshness(null, NOW)).toBe('No heartbeat yet')
    })
})

describe('session state marks', () => {
    it('maps every state to a word and a tone', () => {
        expect(devSessionStateMark('running')).toEqual({
            tone: 'live',
            word: 'Running',
        })
        expect(devSessionStateMark('provisioning').tone).toBe('motion')
        expect(devSessionStateMark('failed')).toEqual({
            tone: 'fault',
            word: 'Failed',
        })
        expect(devSessionStateMark('stopped').word).toBe('Stopped')
    })

    it('splits live from terminal states', () => {
        expect(isLiveDevSessionState('running')).toBe(true)
        expect(isLiveDevSessionState('stopping')).toBe(false)
        expect(isTerminalDevSessionState('expired')).toBe(true)
        expect(isTerminalDevSessionState('running')).toBe(false)
    })
})

describe('capability', () => {
    it('allows start only when enabled and allowDevSession', () => {
        expect(devSessionCapabilityAllowsStart(capability())).toBe(true)
        expect(
            devSessionCapabilityAllowsStart(capability({ enabled: false }))
        ).toBe(false)
        expect(
            devSessionCapabilityAllowsStart(
                capability({ allowDevSession: false })
            )
        ).toBe(false)
        expect(devSessionCapabilityAllowsStart(null)).toBe(false)
        expect(devSessionCapabilityAllowsStart(undefined)).toBe(false)
    })

    it('attributes enablement, then falls back to the last update', () => {
        expect(
            capabilityAttribution(
                capability({
                    enabledBy: 'ada@example.com',
                    enabledAt: '2026-12-01T09:00:00.000Z',
                })
            )
        ).toBe('Enabled by ada@example.com at 2026-12-01T09:00:00.000Z')
        expect(
            capabilityAttribution(
                capability({
                    updatedBy: 'grace@example.com',
                    updatedAt: '2026-12-02T09:00:00.000Z',
                })
            )
        ).toBe('Updated by grace@example.com at 2026-12-02T09:00:00.000Z')
        expect(capabilityAttribution(capability())).toBeNull()
        expect(capabilityAttribution(null)).toBeNull()
    })
})

describe('developer commands', () => {
    it('builds attach and heartbeat from non-secret data only', () => {
        const commands = buildDevSessionCommands({
            id: 'devsess-1',
            environmentSuffix: 'dev-abc123',
        })
        expect(commands.attach).toBe(
            'devsession attach devsess-1 --env dev-abc123'
        )
        expect(commands.heartbeat).toBe(
            'devsession heartbeat devsess-1 --token <token>'
        )
    })

    it('never interpolates a token: the placeholder is literal', () => {
        // The builder signature takes no token field at all; even a session
        // object carrying extra fields cannot leak one into the commands.
        const session = {
            id: 'devsess-1',
            environmentSuffix: 'dev-abc123',
            token: 'super-secret-value',
        }
        const commands = buildDevSessionCommands(session)
        expect(commands.attach).not.toContain('super-secret-value')
        expect(commands.heartbeat).not.toContain('super-secret-value')
        expect(commands.heartbeat).toContain('<token>')
    })
})

describe('devSessionRefusalFromError', () => {
    it('maps dev_sessions_unsupported and passes the reason through', () => {
        const refusal = devSessionRefusalFromError({
            code: 'dev_sessions_unsupported',
            data: { reason: 'node has no exec path' },
        })
        expect(refusal).toEqual({
            code: 'dev_sessions_unsupported',
            text: 'This runtime cannot isolate a development workload',
            reason: 'node has no exec path',
        })
    })

    it('maps development_not_enabled with its exact text', () => {
        const refusal = devSessionRefusalFromError({
            data: { code: 'development_not_enabled' },
        })
        expect(refusal?.code).toBe('development_not_enabled')
        expect(refusal?.text).toBe(
            'Development is not enabled for this service. An operator must turn it on per service.'
        )
        expect(refusal?.reason).toBeNull()
    })

    it('maps environment_forbids_deployment with its exact text', () => {
        const refusal = devSessionRefusalFromError(
            new Error('environment_forbids_deployment')
        )
        expect(refusal?.text).toBe('This environment forbids deployments.')
    })

    it('retains the code for the remaining typed refusals', () => {
        for (const code of [
            'environment_not_found',
            'dev_session_not_found',
            'dev_session_token_expired',
            'dev_session_token_revoked',
            'dev_session_provisioning_failed',
            'service_not_found',
        ] as const) {
            const refusal = devSessionRefusalFromError({ code })
            expect(refusal?.code).toBe(code)
            expect(refusal?.text).not.toBe('')
        }
    })

    it('maps dev_session_provisioning_failed with its exact text and reason', () => {
        const refusal = devSessionRefusalFromError({
            code: 'dev_session_provisioning_failed',
            data: { reason: 'image pull failed on the node' },
        })
        expect(refusal).toEqual({
            code: 'dev_session_provisioning_failed',
            text: 'The isolated development workload could not be provisioned.',
            reason: 'image pull failed on the node',
        })
    })

    it('finds the code in a reason field, and ignores untyped errors', () => {
        expect(
            devSessionRefusalFromError({
                data: { reason: 'dev_session_token_revoked' },
            })?.code
        ).toBe('dev_session_token_revoked')
        expect(devSessionRefusalFromError(new Error('boom'))).toBeNull()
        expect(devSessionRefusalFromError(null)).toBeNull()
        expect(
            devSessionRefusalFromError('dev_sessions_unsupported')
        ).toBeNull()
    })

    it('does not repeat the code as its own reason', () => {
        const refusal = devSessionRefusalFromError({
            code: 'service_not_found',
            data: { reason: 'service_not_found' },
        })
        expect(refusal?.reason).toBeNull()
    })
})
