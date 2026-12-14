import { describe, expect, it } from 'vitest'

import {
    attemptMark,
    browserName,
    CHANNEL_KIND_LABEL,
    describeEvents,
    githubCallbackUrl,
    httpLabel,
    isAccessDenied,
    isHttpsUrl,
    mapWithConcurrency,
    matchesActiveWord,
    parseRecipients,
    requiresUrl,
    toggleEvent,
    urlBase64ToBytes,
} from './model'

describe('channel kinds', () => {
    it('labels email and never asks it for a target URL', () => {
        expect(CHANNEL_KIND_LABEL.email).toBe('Email')
        expect(requiresUrl('email')).toBe(false)
        expect(requiresUrl('slack')).toBe(true)
    })
})

describe('parseRecipients', () => {
    it('splits on commas, spaces and new lines and drops blanks and duplicates', () => {
        expect(parseRecipients('a, b\nc  a,,')).toEqual(['a', 'b', 'c'])
        expect(parseRecipients('   ')).toEqual([])
    })
})

describe('mapWithConcurrency', () => {
    it('keeps the input order and never exceeds the limit', async () => {
        let active = 0
        let peak = 0
        const visited: number[] = []
        const result = await mapWithConcurrency(
            [1, 2, 3, 4, 5],
            2,
            async (value) => {
                active += 1
                peak = Math.max(peak, active)
                await Promise.resolve()
                visited.push(value)
                active -= 1
                return value * 2
            }
        )

        expect(result).toEqual([2, 4, 6, 8, 10])
        expect(visited.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5])
        expect(peak).toBeLessThanOrEqual(2)
    })

    it('handles an empty list without starting a worker', async () => {
        await expect(
            mapWithConcurrency([], 4, () => Promise.resolve(1))
        ).resolves.toEqual([])
    })
})

describe('toggleEvent', () => {
    it('adds and removes an event', () => {
        expect(toggleEvent(['a'], 'b', true)).toEqual(['a', 'b'])
        expect(toggleEvent(['a', 'b'], 'b', false)).toEqual(['a'])
    })

    it('never clears the last event, because an empty filter means every event', () => {
        expect(toggleEvent(['a'], 'a', false)).toEqual(['a'])
    })

    it('ignores a repeat', () => {
        expect(toggleEvent(['a'], 'a', true)).toEqual(['a'])
        expect(toggleEvent(['a', 'b'], 'c', false)).toEqual(['a', 'b'])
    })
})

describe('describeEvents', () => {
    it('says every event, or counts', () => {
        expect(describeEvents(true, 9, 9)).toBe('Every event')
        expect(describeEvents(false, 3, 9)).toBe('3 of 9 events')
    })
})

describe('attemptMark', () => {
    it('words a test differently from an alert', () => {
        expect(attemptMark({ status: 'delivered', kind: 'alert' })).toEqual({
            tone: 'live',
            word: 'Delivered',
        })
        expect(attemptMark({ status: 'failed', kind: 'test' })).toEqual({
            tone: 'fault',
            word: 'Test failed',
        })
        expect(
            attemptMark({ status: 'suppressed', kind: 'suppressed' }).tone
        ).toBe('idle')
    })
})

describe('httpLabel', () => {
    it('says nothing when the target never answered', () => {
        expect(httpLabel(502)).toBe('HTTP 502')
        expect(httpLabel(null)).toBeNull()
    })
})

describe('browserName', () => {
    it('asks for Edge before Chrome, and Chrome before Safari', () => {
        expect(browserName('Mozilla/5.0 Chrome/120 Safari/537 Edg/120')).toBe(
            'Edge'
        )
        expect(browserName('Mozilla/5.0 Chrome/120 Safari/537')).toBe('Chrome')
        expect(browserName('Mozilla/5.0 Version/17 Safari/605')).toBe('Safari')
        expect(browserName('Mozilla/5.0 Gecko Firefox/121')).toBe('Firefox')
        expect(browserName(null)).toBe('Unknown browser')
    })
})

describe('urlBase64ToBytes', () => {
    it('decodes URL-safe base64 without padding', () => {
        // "hello" is aGVsbG8 once padding is dropped.
        expect([...urlBase64ToBytes('aGVsbG8')]).toEqual([
            104, 101, 108, 108, 111,
        ])
        // `-` and `_` stand for `+` and `/`.
        expect([...urlBase64ToBytes('-_8')]).toEqual([251, 255])
    })
})

describe('access refusals and status search', () => {
    it('recognises a 401/403 from the code or the HTTP status', () => {
        expect(isAccessDenied({ code: 'FORBIDDEN' })).toBe(true)
        expect(isAccessDenied({ status: 401 })).toBe(true)
        expect(isAccessDenied({ data: { status: 403 } })).toBe(true)
        expect(isAccessDenied(new Error('Forbidden'))).toBe(false)
        expect(isAccessDenied(null)).toBe(false)
    })

    it('does not match "active" inside "inactive"', () => {
        expect(matchesActiveWord(true, 'active')).toBe(true)
        expect(matchesActiveWord(false, 'active')).toBe(false)
        expect(matchesActiveWord(false, 'inactive')).toBe(true)
        expect(matchesActiveWord(true, '')).toBe(true)
    })
})

describe('githubCallbackUrl / isHttpsUrl', () => {
    it('builds the callback from the origin without doubling slashes', () => {
        expect(githubCallbackUrl('https://deploy.example.com/')).toBe(
            'https://deploy.example.com/settings/integrations/github/callback'
        )
    })

    it('accepts only https addresses', () => {
        expect(isHttpsUrl('https://hooks.slack.com/x')).toBe(true)
        expect(isHttpsUrl('http://hooks.slack.com/x')).toBe(false)
        expect(isHttpsUrl('not a url')).toBe(false)
    })
})
