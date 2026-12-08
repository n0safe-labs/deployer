import { describe, expect, it } from 'vitest'

import {
    MAX_FREEZE_WINDOWS,
    RELEASE_APPROVALS_KEY,
    RELEASE_APPROVERS_KEY,
    RELEASE_FREEZE_WINDOWS_KEY,
    approvalsSettingProblem,
    approversSettingProblem,
    freezeWindowsSettingValue,
    parseFreezeWindowsSetting,
    releaseSettingsPatch,
} from './releases-settings'

import type { FreezeWindowSetting } from './releases-settings'

const validWindow: FreezeWindowSetting = {
    id: 'holiday',
    name: 'Code freeze',
    days: [5],
    from: '18:00',
    to: '23:00',
    timezone: 'Europe/Berlin',
    action: 'block',
    enabled: true,
}

function windowValue(
    overrides: Partial<FreezeWindowSetting> = {}
): FreezeWindowSetting {
    return { ...validWindow, ...overrides }
}

describe('parseFreezeWindowsSetting', () => {
    it('parses a valid window and normalises HH:MM:SS to HH:MM', () => {
        const parsed = parseFreezeWindowsSetting([
            windowValue({ from: '09:30:15', to: '17:45:59' }),
        ])

        expect(parsed.problems).toEqual([])
        expect(parsed.windows).toEqual([
            windowValue({ from: '09:30', to: '17:45' }),
        ])
    })

    it('treats empty days as every day', () => {
        const parsed = parseFreezeWindowsSetting([windowValue({ days: [] })])

        expect(parsed.problems).toEqual([])
        expect(parsed.windows[0]).toMatchObject({ days: [] })
    })

    it('accepts an overnight window; crossing midnight is a runtime concern', () => {
        const parsed = parseFreezeWindowsSetting([
            windowValue({ from: '22:00', to: '06:00' }),
        ])

        expect(parsed.problems).toEqual([])
        expect(parsed.windows[0]).toMatchObject({
            from: '22:00',
            to: '06:00',
        })
    })

    it('refuses a time zone the host does not know', () => {
        const parsed = parseFreezeWindowsSetting([
            { ...validWindow, timezone: 'Mars/Olympus' },
        ])

        expect(parsed.windows).toEqual([])
        expect(parsed.problems.join(' ')).toContain('Mars/Olympus')
    })

    it('refuses a time outside 00:00 to 23:59', () => {
        const parsed = parseFreezeWindowsSetting([
            { ...validWindow, from: '25:00' },
        ])

        expect(parsed.problems).toContain(
            'freeze window 1: "25:00" is not a time from 00:00 to 23:59'
        )
    })

    it('refuses a day that is not a weekday number', () => {
        const parsed = parseFreezeWindowsSetting([
            { ...validWindow, days: [7] },
        ])

        expect(parsed.problems.join(' ')).toContain(
            'not a day from 0 (Sunday) to 6 (Saturday)'
        )
    })

    it('refuses a weekday listed twice', () => {
        const parsed = parseFreezeWindowsSetting([
            { ...validWindow, days: [1, 1] },
        ])

        expect(parsed.problems.join(' ')).toContain('listed twice')
    })

    it('refuses an action that is neither block nor queue', () => {
        const parsed = parseFreezeWindowsSetting([
            { ...validWindow, action: 'warn' },
        ])

        expect(parsed.problems).not.toEqual([])
        expect(parsed.windows).toEqual([])
    })

    it('keeps enabled false', () => {
        const parsed = parseFreezeWindowsSetting([
            windowValue({ enabled: false }),
        ])

        expect(parsed.problems).toEqual([])
        expect(parsed.windows[0]).toMatchObject({ enabled: false })
    })

    it('refuses more than the maximum number of windows', () => {
        const windows = Array.from(
            { length: MAX_FREEZE_WINDOWS + 1 },
            (_, index) =>
                windowValue({
                    id: `window-${String(index)}`,
                    name: `Window ${String(index)}`,
                })
        )
        const parsed = parseFreezeWindowsSetting(windows)

        expect(parsed.problems.join(' ')).toContain(
            `at most ${String(MAX_FREEZE_WINDOWS)}`
        )
    })

    it('parses a record of id -> JSON string', () => {
        const stored = JSON.stringify({
            name: validWindow.name,
            days: validWindow.days,
            from: validWindow.from,
            to: validWindow.to,
            timezone: validWindow.timezone,
            action: validWindow.action,
            enabled: validWindow.enabled,
        })
        const parsed = parseFreezeWindowsSetting({ 'holiday-2026': stored })

        expect(parsed.problems).toEqual([])
        expect(parsed.windows[0]).toMatchObject({ id: 'holiday-2026' })
    })

    it('refuses a string that is not JSON', () => {
        expect(parseFreezeWindowsSetting('not json').problems).toEqual([
            'freeze windows is not valid JSON.',
        ])
    })

    it('refuses a value that is neither text, a list nor a record', () => {
        expect(parseFreezeWindowsSetting(42).problems).not.toEqual([])
    })
})

describe('freezeWindowsSettingValue', () => {
    it('round-trips through the parser', () => {
        const windows = [
            windowValue(),
            windowValue({
                id: 'second',
                name: 'Weekend',
                days: [0, 6],
                action: 'queue',
                enabled: false,
            }),
        ]
        const serialised = freezeWindowsSettingValue(windows)
        const parsed = parseFreezeWindowsSetting(serialised)

        expect(parsed.problems).toEqual([])
        expect(parsed.windows).toEqual(windows)
        expect(freezeWindowsSettingValue(parsed.windows)).toBe(serialised)
    })
})

describe('approversSettingProblem', () => {
    it('accepts an integer from 1 to 10', () => {
        expect(approversSettingProblem(1)).toBeNull()
        expect(approversSettingProblem(3)).toBeNull()
        expect(approversSettingProblem(10)).toBeNull()
    })

    it('accepts a numeric string for the same range', () => {
        expect(approversSettingProblem('3')).toBeNull()
    })

    it('refuses zero, eleven, a fraction and a boolean', () => {
        for (const value of [0, 11, 3.5, true]) {
            expect(approversSettingProblem(value)).toContain('1 to 10')
        }
    })
})

describe('approvalsSettingProblem', () => {
    it('requires a boolean toggle', () => {
        expect(approvalsSettingProblem(true)).toBeNull()
        expect(approvalsSettingProblem(false)).toBeNull()
        expect(approvalsSettingProblem('true')).toContain('true or false')
    })
})

describe('releaseSettingsPatch', () => {
    it('returns the three keys and omits undefined fields', () => {
        const windows = [windowValue()]
        const patch = releaseSettingsPatch({
            approvals: true,
            approvers: 2,
            windows,
        })

        expect(patch).toEqual({
            [RELEASE_APPROVALS_KEY]: true,
            [RELEASE_APPROVERS_KEY]: 2,
            [RELEASE_FREEZE_WINDOWS_KEY]: freezeWindowsSettingValue(windows),
        })
        expect(Object.keys(patch)).toEqual([
            RELEASE_APPROVALS_KEY,
            RELEASE_APPROVERS_KEY,
            RELEASE_FREEZE_WINDOWS_KEY,
        ])
        expect(releaseSettingsPatch({ approvers: 1 })).toEqual({
            [RELEASE_APPROVERS_KEY]: 1,
        })
    })
})
