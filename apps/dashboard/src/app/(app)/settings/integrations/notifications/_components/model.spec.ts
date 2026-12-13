import { describe, expect, it } from 'vitest'

import type { NotificationRouteChannelReadiness } from '@deployer/bff-contracts/modules/notifications'

import {
    ackWords,
    digestStatusWords,
    readinessSummary,
    scopeWords,
    severitiesForFloor,
    severityFloorFrom,
    severityWords,
    windowWords,
} from './model'

const readiness = (
    overrides: Partial<NotificationRouteChannelReadiness> = {}
): NotificationRouteChannelReadiness => ({
    channelId: 'channel-1',
    kind: 'slack',
    configured: true,
    status: 'ready',
    missing: [],
    reason: null,
    ...overrides,
})

describe('the routing screen model', () => {
    it('names a scope without inventing a target', () => {
        expect(
            scopeWords({
                scope: 'platform',
                projectId: null,
                serviceId: null,
                environmentId: null,
            })
        ).toBe('Platform')
        expect(
            scopeWords({
                scope: 'service',
                projectId: null,
                serviceId: 'service-1',
                environmentId: null,
            })
        ).toBe('Service service-1')
        expect(
            scopeWords({
                scope: 'environment',
                projectId: null,
                serviceId: null,
                environmentId: 'env-1',
            })
        ).toBe('Environment env-1')
    })

    it('names the stored floor and never rounds a custom set up', () => {
        expect(severityWords(['critical'])).toBe('Critical only')
        expect(severityWords(['warning', 'critical'])).toBe('Warning and above')
        expect(severityWords(['info', 'warning', 'critical'])).toBe(
            'Info and above'
        )
        expect(severityWords(['critical', 'resolved'])).toBe(
            'Critical only + recovery'
        )
        expect(severityWords(['info', 'critical'])).toBe(
            'Custom: Critical, Info'
        )
        expect(severityWords(['resolved'])).toBe('Recovery only')
        expect(severityWords([])).toBe('No severity')
    })

    it('maps a stored set to its floor and back', () => {
        expect(severityFloorFrom(['warning', 'critical'])).toBe('warning')
        expect(severityFloorFrom(['info', 'warning', 'critical'])).toBe('info')
        expect(severityFloorFrom(['critical'])).toBe('critical')
        expect(severityFloorFrom(['info', 'critical'])).toBe('info')
        expect(severitiesForFloor('warning')).toEqual(['warning', 'critical'])
        expect(severitiesForFloor('critical')).toEqual(['critical'])
    })

    it('summarizes readiness without claiming a missing channel is ready', () => {
        expect(
            readinessSummary([
                readiness(),
                readiness({
                    channelId: 'channel-2',
                    configured: false,
                    status: 'not_configured',
                    missing: ['an access token'],
                    reason: 'Not configured: add an access token.',
                }),
            ])
        ).toEqual({ ready: 1, needsSetup: 1, words: '1 ready, 1 needs setup' })

        expect(
            readinessSummary([
                readiness({
                    configured: false,
                    status: 'not_configured',
                }),
            ])
        ).toEqual({ ready: 0, needsSetup: 1, words: '0 ready, 1 needs setup' })

        expect(readinessSummary([readiness()])).toEqual({
            ready: 1,
            needsSetup: 0,
            words: '1 ready',
        })
        expect(readinessSummary([])).toEqual({
            ready: 0,
            needsSetup: 0,
            words: 'No channel',
        })
    })

    it('words a deadline from the computed overdue fact', () => {
        expect(ackWords({ overdue: true, overdueByMinutes: 12 })).toBe(
            '12 min late'
        )
        expect(ackWords({ overdue: true, overdueByMinutes: null })).toBe(
            '1 min late'
        )
        expect(ackWords({ overdue: false, overdueByMinutes: null })).toBe(
            'On track'
        )
    })

    it('labels a digest status as a word and a tone', () => {
        expect(digestStatusWords('pending')).toEqual({
            word: 'Waiting',
            tone: 'idle',
        })
        expect(digestStatusWords('flushed')).toEqual({
            word: 'Sent',
            tone: 'live',
        })
        expect(digestStatusWords('failed')).toEqual({
            word: 'Failed',
            tone: 'fault',
        })
        expect(digestStatusWords('not_configured')).toEqual({
            word: 'Needs setup',
            tone: 'idle',
        })
        expect(digestStatusWords('suppressed')).toEqual({
            word: 'Suppressed',
            tone: 'idle',
        })
    })

    it('says immediate for a zero window and hours for a long one', () => {
        expect(windowWords(0)).toBe('Immediate')
        expect(windowWords(15)).toBe('15 min')
        expect(windowWords(60)).toBe('1 h')
    })
})
