import { describe, expect, it } from 'vitest'

import { DEPLOYMENT_APPROVAL_BREAK_GLASS_CAPABILITY } from '../deployment-approval/deployment-approval.policy'

import {
    evaluateFreezePolicy,
    isFreezeWindowActive,
    nextFreezeWindowEnd,
    parseFreezeWindowsSetting,
    type FreezePolicyInput,
    type FreezeWindow,
} from './deployment-freeze.policy'

const freezeWindow = (
    overrides: Record<string, unknown> = {}
): Record<string, unknown> => ({
    name: 'Release freeze',
    days: [],
    from: '00:00',
    to: '00:00',
    timezone: 'UTC',
    action: 'block',
    enabled: true,
    ...overrides,
})

const parse = (value: unknown) => parseFreezeWindowsSetting(value)

const evaluate = (
    value: unknown,
    now: string,
    overrides: Partial<FreezePolicyInput> = {}
) => evaluateFreezePolicy({ value, now: new Date(now), ...overrides })

function parsedWindow(value: unknown): FreezeWindow {
    const result = parse(value)
    expect(result.problems).toEqual([])
    const [window] = result.windows
    if (window === undefined) throw new Error('expected one parsed window')
    return window
}

describe('parseFreezeWindowsSetting', () => {
    it('accepts a JSON string, an array and a record keyed by id', () => {
        const fromJson = parse(
            JSON.stringify([freezeWindow({ name: 'Year-end freeze' })])
        )
        expect(fromJson.problems).toEqual([])
        expect(fromJson.windows).toHaveLength(1)
        expect(fromJson.windows[0]).toMatchObject({
            name: 'Year-end freeze',
            days: [],
            from: '00:00',
            to: '00:00',
            timezone: 'UTC',
            action: 'block',
            enabled: true,
        })

        const fromArray = parse([freezeWindow(), freezeWindow()])
        expect(fromArray.problems).toEqual([])
        expect(fromArray.windows).toHaveLength(2)

        const fromRecord = parse({
            'year-end': freezeWindow({ name: 'Year-end freeze' }),
            migration: JSON.stringify(freezeWindow({ name: 'Migration' })),
        })
        expect(fromRecord.problems).toEqual([])
        expect(fromRecord.windows.map((window) => window.id)).toEqual([
            'year-end',
            'migration',
        ])
    })

    it('treats an absent or empty setting as no policy', () => {
        for (const value of [undefined, null, '', ' ', [], {}]) {
            expect(parse(value)).toEqual({ windows: [], problems: [] })
            expect(evaluate(value, '2026-12-08T10:00:00Z')).toEqual({
                decision: 'allow',
            })
        }
    })

    it('validates days, clocks, timezone, action and enabled', () => {
        const days = parse([freezeWindow({ days: [7] })])
        expect(days.problems[0]).toMatch(/days/)
        expect(days.windows).toEqual([])

        const clock = parse([freezeWindow({ from: '9:00' })])
        expect(clock.problems[0]).toMatch(/from time/)

        const timezone = parse([freezeWindow({ timezone: 'Mars/Olympus' })])
        expect(timezone.problems[0]).toMatch(/timezone/)

        const action = parse([freezeWindow({ action: 'warn' })])
        expect(action.problems[0]).toMatch(/action/)

        const enabled = parse([freezeWindow({ enabled: 'yes' })])
        expect(enabled.problems[0]).toMatch(/enabled/)
    })

    it('caps the list at 20 windows and makes ids unique', () => {
        const many = parse(
            Array.from({ length: 21 }, (_, index) =>
                freezeWindow({ name: `Window ${String(index)}` })
            )
        )
        expect(many.problems).toContain(
            'at most 20 freeze windows may be configured'
        )
        expect(many.windows).toHaveLength(20)

        const duplicate = parse([
            freezeWindow({ id: 'same' }),
            freezeWindow({ id: 'same' }),
            freezeWindow(),
        ])
        expect(duplicate.windows.map((window) => window.id)).toEqual([
            'same',
            '1',
            '2',
        ])
    })
})

describe('isFreezeWindowActive — local time boundaries', () => {
    const nineToFive = parsedWindow([
        freezeWindow({ days: [2], from: '09:00', to: '17:00' }),
    ])

    it('includes from and excludes to', () => {
        expect(
            isFreezeWindowActive(nineToFive, new Date('2026-12-08T09:00:00Z'))
        ).toBe(true)
        expect(
            isFreezeWindowActive(nineToFive, new Date('2026-12-08T16:59:59Z'))
        ).toBe(true)
        expect(
            isFreezeWindowActive(nineToFive, new Date('2026-12-08T17:00:00Z'))
        ).toBe(false)
        expect(
            isFreezeWindowActive(nineToFive, new Date('2026-12-08T08:59:59Z'))
        ).toBe(false)
    })

    it('spans midnight when from is after to', () => {
        const overnight = parsedWindow([
            freezeWindow({ days: [2], from: '22:00', to: '06:00' }),
        ])
        expect(
            isFreezeWindowActive(overnight, new Date('2026-12-08T23:00:00Z'))
        ).toBe(true)
        expect(
            isFreezeWindowActive(overnight, new Date('2026-12-09T05:59:59Z'))
        ).toBe(true)
        expect(
            isFreezeWindowActive(overnight, new Date('2026-12-09T06:00:00Z'))
        ).toBe(false)
        expect(
            isFreezeWindowActive(overnight, new Date('2026-12-08T21:59:59Z'))
        ).toBe(false)
        expect(
            isFreezeWindowActive(overnight, new Date('2026-12-09T23:00:00Z'))
        ).toBe(false)
    })

    it('treats equal from and to as the whole listed day', () => {
        const allDay = parsedWindow([
            freezeWindow({ days: [2], from: '12:00', to: '12:00' }),
        ])
        expect(
            isFreezeWindowActive(allDay, new Date('2026-12-08T00:00:00Z'))
        ).toBe(true)
        expect(
            isFreezeWindowActive(allDay, new Date('2026-12-08T23:59:59Z'))
        ).toBe(true)
        expect(
            isFreezeWindowActive(allDay, new Date('2026-12-09T00:00:00Z'))
        ).toBe(false)
    })

    it('treats an empty day list as every day', () => {
        const everyDay = parsedWindow([
            freezeWindow({ days: [], from: '09:00', to: '17:00' }),
        ])
        expect(
            isFreezeWindowActive(everyDay, new Date('2026-12-06T10:00:00Z'))
        ).toBe(true)
        expect(
            isFreezeWindowActive(everyDay, new Date('2026-12-07T10:00:00Z'))
        ).toBe(true)
    })

    it('selects Sunday (0) and Monday (1) by local day', () => {
        const sunday = parsedWindow([
            freezeWindow({ days: [0], from: '09:00', to: '17:00' }),
        ])
        const monday = parsedWindow([
            freezeWindow({ days: [1], from: '09:00', to: '17:00' }),
        ])
        expect(
            isFreezeWindowActive(sunday, new Date('2026-12-06T10:00:00Z'))
        ).toBe(true)
        expect(
            isFreezeWindowActive(sunday, new Date('2026-12-07T10:00:00Z'))
        ).toBe(false)
        expect(
            isFreezeWindowActive(monday, new Date('2026-12-07T10:00:00Z'))
        ).toBe(true)
        expect(
            isFreezeWindowActive(monday, new Date('2026-12-06T10:00:00Z'))
        ).toBe(false)
    })

    it('reads the same instant in the window’s zone', () => {
        const paris = parsedWindow([
            freezeWindow({
                days: [],
                from: '09:00',
                to: '17:00',
                timezone: 'Europe/Paris',
            }),
        ])
        const utc = parsedWindow([
            freezeWindow({ days: [], from: '09:00', to: '17:00' }),
        ])
        const now = new Date('2026-12-08T08:30:00Z')
        expect(isFreezeWindowActive(paris, now)).toBe(true)
        expect(isFreezeWindowActive(utc, now)).toBe(false)
    })
})

describe('nextFreezeWindowEnd — timezone and DST', () => {
    it('reports the next close in the window zone', () => {
        const paris = parsedWindow([
            freezeWindow({
                days: [],
                from: '09:00',
                to: '17:00',
                timezone: 'Europe/Paris',
            }),
        ])
        expect(
            nextFreezeWindowEnd(paris, new Date('2026-12-08T08:30:00Z'))
        ).toBe('2026-12-08T16:00:00.000Z')
    })

    it('closes an overnight window on the following local morning', () => {
        const overnight = parsedWindow([
            freezeWindow({ days: [2], from: '22:00', to: '06:00' }),
        ])
        expect(
            nextFreezeWindowEnd(overnight, new Date('2026-12-08T23:00:00Z'))
        ).toBe('2026-12-09T06:00:00.000Z')
    })

    it('closes an all-day window at the next local midnight', () => {
        const allDay = parsedWindow([
            freezeWindow({ days: [2], from: '00:00', to: '00:00' }),
        ])
        expect(
            nextFreezeWindowEnd(allDay, new Date('2026-12-08T12:00:00Z'))
        ).toBe('2026-12-09T00:00:00.000Z')
    })

    it('follows the spring-forward gap (Europe/Paris 2026-03-29)', () => {
        const window = parsedWindow([
            freezeWindow({
                days: [0],
                from: '02:00',
                to: '04:00',
                timezone: 'Europe/Paris',
            }),
        ])
        // 01:30 CET, before the 02:00 local jump.
        expect(
            isFreezeWindowActive(window, new Date('2026-03-29T00:30:00Z'))
        ).toBe(false)
        // 03:00 CEST, the first local instant that exists inside the window.
        expect(
            isFreezeWindowActive(window, new Date('2026-03-29T01:00:00Z'))
        ).toBe(true)
        expect(
            nextFreezeWindowEnd(window, new Date('2026-03-29T01:00:00Z'))
        ).toBe('2026-03-29T02:00:00.000Z')
        // 04:00 CEST, the exclusive end.
        expect(
            isFreezeWindowActive(window, new Date('2026-03-29T02:00:00Z'))
        ).toBe(false)
    })

    it('follows the repeated hour (Europe/Paris 2026-10-25)', () => {
        const window = parsedWindow([
            freezeWindow({
                days: [0],
                from: '02:00',
                to: '02:30',
                timezone: 'Europe/Paris',
            }),
        ])
        // First pass: 02:15 CEST.
        expect(
            isFreezeWindowActive(window, new Date('2026-10-25T00:15:00Z'))
        ).toBe(true)
        expect(
            nextFreezeWindowEnd(window, new Date('2026-10-25T00:15:00Z'))
        ).toBe('2026-10-25T00:30:00.000Z')
        // Between the two passes: 02:45 CEST.
        expect(
            isFreezeWindowActive(window, new Date('2026-10-25T00:45:00Z'))
        ).toBe(false)
        // Second pass: 02:15 CET.
        expect(
            isFreezeWindowActive(window, new Date('2026-10-25T01:15:00Z'))
        ).toBe(true)
        expect(
            nextFreezeWindowEnd(window, new Date('2026-10-25T01:15:00Z'))
        ).toBe('2026-10-25T01:30:00.000Z')
    })
})

describe('evaluateFreezePolicy', () => {
    it('allows when no enabled window is in effect', () => {
        expect(
            evaluate(
                [
                    freezeWindow({
                        days: [2],
                        from: '09:00',
                        to: '17:00',
                        enabled: false,
                    }),
                ],
                '2026-12-08T10:00:00Z'
            )
        ).toEqual({ decision: 'allow' })
    })

    it('blocks in an active block window and names the resume time', () => {
        const decision = evaluate(
            [
                freezeWindow({
                    name: 'Release freeze',
                    days: [2],
                    from: '09:00',
                    to: '17:00',
                }),
            ],
            '2026-12-08T10:00:00Z'
        )
        expect(decision).toMatchObject({
            decision: 'block',
            code: 'freeze_window',
            window: { name: 'Release freeze' },
            until: '2026-12-08T17:00:00.000Z',
        })
        expect(decision.reason).toBe(
            "Release window 'Release freeze' blocks deployments until 2026-12-08T17:00:00.000Z (UTC)."
        )
    })

    it('queues in an active queue window with the documented sentence', () => {
        const decision = evaluate(
            [
                freezeWindow({
                    name: 'Release freeze',
                    days: [2],
                    from: '09:00',
                    to: '17:00',
                    action: 'queue',
                }),
            ],
            '2026-12-08T10:00:00Z'
        )
        expect(decision).toMatchObject({
            decision: 'queue',
            code: 'freeze_window',
            until: '2026-12-08T17:00:00.000Z',
        })
        expect(decision.reason).toBe(
            "Release window 'Release freeze' queues deployments until 2026-12-08T17:00:00.000Z (UTC)."
        )
    })

    it('lets a block window beat an active queue window', () => {
        const decision = evaluate(
            [
                freezeWindow({
                    name: 'Short block',
                    days: [2],
                    from: '09:00',
                    to: '12:00',
                    action: 'block',
                }),
                freezeWindow({
                    name: 'Long queue',
                    days: [2],
                    from: '09:00',
                    to: '17:00',
                    action: 'queue',
                }),
            ],
            '2026-12-08T10:00:00Z'
        )
        expect(decision).toMatchObject({
            decision: 'block',
            window: { name: 'Short block' },
            until: '2026-12-08T12:00:00.000Z',
        })
    })

    it('queues until the latest close among active queue windows', () => {
        const decision = evaluate(
            [
                freezeWindow({
                    name: 'Morning',
                    days: [2],
                    from: '09:00',
                    to: '12:00',
                    action: 'queue',
                }),
                freezeWindow({
                    name: 'Afternoon',
                    days: [2],
                    from: '10:00',
                    to: '14:00',
                    action: 'queue',
                }),
            ],
            '2026-12-08T10:30:00Z'
        )
        expect(decision).toMatchObject({
            decision: 'queue',
            window: { name: 'Afternoon' },
            until: '2026-12-08T14:00:00.000Z',
        })
        expect(decision.reason).toBe(
            "Release window 'Afternoon' queues deployments until 2026-12-08T14:00:00.000Z (UTC)."
        )
    })

    it('reports the resume instant in the window’s zone', () => {
        const decision = evaluate(
            [
                freezeWindow({
                    name: 'Year-end freeze',
                    days: [],
                    from: '00:00',
                    to: '09:00',
                    timezone: 'Europe/Paris',
                    action: 'queue',
                }),
            ],
            '2026-12-25T07:30:00Z'
        )
        expect(decision).toMatchObject({
            decision: 'queue',
            until: '2026-12-25T08:00:00.000Z',
        })
        expect(decision.reason).toBe(
            "Release window 'Year-end freeze' queues deployments until 2026-12-25T08:00:00.000Z (Europe/Paris)."
        )
    })

    it('blocks when the stored policy is invalid', () => {
        const timezone = evaluate(
            [freezeWindow({ timezone: 'Mars/Olympus' })],
            '2026-12-08T10:00:00Z'
        )
        expect(timezone).toMatchObject({
            decision: 'block',
            code: 'deployment_policy_invalid',
        })
        expect(timezone.reason).toBe(
            "The saved freeze-window policy is invalid: freeze window #1 has an invalid timezone 'Mars/Olympus'"
        )
        expect(timezone.problems).toHaveLength(1)

        const clock = evaluate(
            [freezeWindow({ from: '9:00' })],
            '2026-12-08T10:00:00Z'
        )
        expect(clock).toMatchObject({
            decision: 'block',
            code: 'deployment_policy_invalid',
        })
        expect(clock.reason).toMatch(/invalid: .*from time/)

        const json = evaluate('{nope', '2026-12-08T10:00:00Z')
        expect(json).toMatchObject({
            decision: 'block',
            code: 'deployment_policy_invalid',
        })
        expect(json.reason).toMatch(/not valid JSON/)
    })

    it('lets the break-glass capability through and emits an audit event', () => {
        const now = new Date('2026-12-08T10:00:00Z')
        const decision = evaluate(
            [
                freezeWindow({
                    name: 'Release freeze',
                    days: [2],
                    from: '09:00',
                    to: '17:00',
                }),
            ],
            now.toISOString(),
            {
                breakGlassCapability:
                    DEPLOYMENT_APPROVAL_BREAK_GLASS_CAPABILITY,
                deploymentId: 'deployment-1',
                actorId: 'user-1',
            }
        )
        expect(decision).toMatchObject({
            decision: 'allow',
            breakGlass: true,
            window: { name: 'Release freeze' },
        })
        expect(decision.reason).toMatch(/bypassed/)
        expect(decision.auditEvent).toEqual({
            action: 'deployment.break_glass',
            scope: 'freeze',
            deploymentId: 'deployment-1',
            actorId: 'user-1',
            reason: "Release window 'Release freeze' was bypassed with deployment break glass",
            at: '2026-12-08T10:00:00.000Z',
        })
    })

    it('does not let another capability bypass a window', () => {
        expect(
            evaluate(
                [
                    freezeWindow({
                        days: [2],
                        from: '09:00',
                        to: '17:00',
                    }),
                ],
                '2026-12-08T10:00:00Z',
                { breakGlassCapability: 'deployment:other' }
            )
        ).toMatchObject({ decision: 'block' })
    })

    it('blocks an unbounded queue window instead of releasing immediately', () => {
        // Every day, all day: `nextFreezeWindowEnd` never finds a close. Releasing
        // the job now would silently skip the queue the operator asked for.
        expect(
            evaluate(
                [
                    freezeWindow({
                        days: [],
                        from: '00:00',
                        to: '00:00',
                        action: 'queue',
                    }),
                ],
                '2026-12-08T10:00:00Z'
            )
        ).toMatchObject({
            decision: 'block',
            code: 'freeze_window',
            reason: expect.stringContaining('does not close'),
        })
    })
})
