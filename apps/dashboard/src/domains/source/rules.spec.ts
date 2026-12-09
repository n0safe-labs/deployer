import { describe, expect, it } from 'vitest'

import { emptySource } from './model'
import {
    MAX_FREEZE_WINDOWS,
    MAX_RELEASE_APPROVERS,
    RELEASE_APPROVALS_SETTING,
    RELEASE_APPROVERS_SETTING,
    RELEASE_FREEZE_WINDOWS_SETTING,
    cronProblem,
    defaultReleasePolicy,
    describeReleasePolicy,
    newRule,
    newWebhook,
    newWindow,
    releaseModesFor,
    releasePolicyFrom,
    releasePolicyOf,
    releasePolicyProblems,
    releasePolicyWriteOf,
    releaseSettingsFromPolicy,
    releaseSettingsIntoPolicy,
    releaseSettingsProblems,
    savedReleaseSettingsOf,
    toReleasePolicyWrite,
    withReleasePolicy,
} from './rules'

const GIT = {
    ...emptySource('github'),
    location: 'acme/api',
    refType: 'branch' as const,
    ref: 'main',
}

describe('release policy', () => {
    it('starts from what the source already says', () => {
        const policy = defaultReleasePolicy(GIT)
        expect(policy.mode).toBe('push')
        expect(policy.branch).toBe('main')
        expect(policy.rules).toHaveLength(1)
        expect(releasePolicyProblems(policy, GIT)).toEqual([])
    })

    it('asks for the branch a push rule watches', () => {
        const policy = defaultReleasePolicy(GIT)
        expect(
            releasePolicyProblems({ ...policy, branch: '' }, GIT)
        ).toHaveLength(1)
    })

    it('offers no branch trigger to an image source', () => {
        const modes = releaseModesFor(emptySource('docker-hub')).map(
            (entry) => entry.value
        )
        expect(modes).not.toContain('push')
        expect(modes).not.toContain('tag')
        expect(modes).toContain('image')
    })

    it('validates a schedule instead of accepting any text', () => {
        expect(cronProblem('0 3 * * *')).toBeNull()
        expect(cronProblem('0 3 * *')).not.toBeNull()
        expect(cronProblem('nope')).not.toBeNull()
    })

    it('needs a secret for every webhook release', () => {
        const policy = {
            ...defaultReleasePolicy(GIT),
            mode: 'webhook' as const,
        }
        expect(releasePolicyProblems(policy, GIT).length).toBeGreaterThan(0)
        const withHook = {
            ...policy,
            webhooks: [
                {
                    id: 'h',
                    name: 'ci',
                    secret: 'secret123',
                    events: ['push' as const],
                    ref: '',
                    enabled: true,
                },
            ],
        }
        expect(releasePolicyProblems(withHook, GIT)).toEqual([])
    })

    it('needs a branch on a rule that matches pushes', () => {
        const policy = { ...defaultReleasePolicy(GIT), mode: 'rules' as const }
        const rule = { ...newRule(GIT), name: 'main', branch: '' }
        expect(
            releasePolicyProblems({ ...policy, rules: [rule] }, GIT).length
        ).toBeGreaterThan(0)
    })

    it('keeps the legacy trigger in step with the mode', () => {
        const policy = { ...defaultReleasePolicy(GIT), mode: 'tag' as const }
        expect(withReleasePolicy(GIT, policy).trigger).toBe('tag')
        expect(describeReleasePolicy(policy, GIT)).toContain('tag')
    })

    it('only lets a pull request start a preview, and names the environment', () => {
        const policy = {
            ...defaultReleasePolicy(GIT),
            mode: 'rules' as const,
            fallback: 'skip' as const,
        }
        const preview = {
            ...newRule(GIT),
            name: 'preview',
            event: 'pull_request' as const,
            branch: 'feature/*',
            baseBranch: 'main',
            action: 'preview' as const,
            environment: 'preview',
        }
        expect(
            releasePolicyProblems({ ...policy, rules: [preview] }, GIT, {
                environments: ['preview'],
            })
        ).toEqual([])
        expect(
            releasePolicyProblems(
                { ...policy, rules: [{ ...preview, event: 'push' }] },
                GIT,
                { environments: ['preview'] }
            ).some((problem) => problem.includes('only a pull request'))
        ).toBe(true)
        expect(
            releasePolicyProblems(
                { ...policy, rules: [{ ...preview, environment: '' }] },
                GIT
            ).some((problem) => problem.includes('preview environment'))
        ).toBe(true)
    })

    it('makes a webhook rule name a declared webhook', () => {
        const policy = { ...defaultReleasePolicy(GIT), mode: 'rules' as const }
        const hook = { ...newWebhook(), name: 'ci', secret: 'secret123' }
        const rule = {
            ...newRule(GIT),
            name: 'ci call',
            event: 'webhook' as const,
            hookId: hook.id,
        }
        expect(
            releasePolicyProblems(
                { ...policy, webhooks: [hook], rules: [rule] },
                GIT
            )
        ).toEqual([])
        expect(
            releasePolicyProblems(
                {
                    ...policy,
                    webhooks: [hook],
                    rules: [{ ...rule, hookId: null }],
                },
                GIT
            ).some((problem) => problem.includes('must name the webhook'))
        ).toBe(true)
    })

    it('rejects duplicate names, bad windows and impossible environments', () => {
        const policy = { ...defaultReleasePolicy(GIT), mode: 'rules' as const }
        const one = { ...newRule(GIT), name: 'same', branch: 'main' }
        const two = {
            ...newRule(GIT),
            name: 'SAME',
            branch: 'main',
            event: 'push' as const,
        }
        expect(
            releasePolicyProblems({ ...policy, rules: [one, two] }, GIT).some(
                (problem) => problem.includes('two rules')
            )
        ).toBe(true)
        const window = {
            id: 'w',
            name: 'freeze',
            days: [9],
            from: '25:00',
            to: '09:00',
            timezone: 'UTC',
            action: 'block' as const,
            enabled: true,
        }
        expect(
            releasePolicyProblems({ ...policy, windows: [window] }, GIT).some(
                (problem) => problem.includes('window')
            )
        ).toBe(true)
        const rule = {
            ...newRule(GIT),
            name: 'prod',
            branch: 'main',
            environment: 'production',
        }
        expect(
            releasePolicyProblems({ ...policy, rules: [rule] }, GIT, {
                environments: ['staging'],
            }).some((problem) => problem.includes('not placed in'))
        ).toBe(true)
    })

    it('bounds cron fields instead of accepting any text', () => {
        expect(cronProblem('0 3 * * *')).toBeNull()
        expect(cronProblem('0 3 * * MON-FRI')).toBeNull()
        expect(cronProblem('99 3 * * *')).not.toBeNull()
        expect(cronProblem('*/0 3 * * *')).not.toBeNull()
        expect(cronProblem('0 3 * * * *')).not.toBeNull()
    })

    it('round-trips the release settings through the group keys', () => {
        const policy = {
            ...defaultReleasePolicy(GIT),
            requireApproval: true,
            approvalsRequired: 3,
            windows: [
                {
                    ...newWindow(),
                    id: 'year-end',
                    name: 'Year-end freeze',
                    days: [5, 6],
                    from: '17:00',
                    to: '09:00',
                    timezone: 'Europe/Paris',
                    action: 'block' as const,
                    enabled: true,
                },
                {
                    ...newWindow(),
                    id: 'release-train',
                    name: 'Release train',
                    days: [],
                    from: '09:00',
                    to: '11:00',
                    timezone: 'UTC',
                    action: 'queue' as const,
                    enabled: false,
                },
            ],
        }
        const settings = releaseSettingsFromPolicy(policy)
        const restored = releaseSettingsIntoPolicy(
            defaultReleasePolicy(GIT),
            settings
        )
        expect(restored.requireApproval).toBe(true)
        expect(restored.approvalsRequired).toBe(3)
        expect(restored.windows).toEqual(policy.windows)
        expect(releaseSettingsProblems(settings)).toEqual([])
    })

    it('reads the legacy approval and window shapes', () => {
        const base = defaultReleasePolicy(GIT)
        const window = {
            id: 'w',
            name: 'Freeze',
            days: [1],
            from: '17:00',
            to: '09:00',
            timezone: 'UTC',
            action: 'queue',
            enabled: true,
        }

        const missingApprovers = releaseSettingsIntoPolicy(base, {
            [RELEASE_APPROVALS_SETTING]: true,
        })
        expect(missingApprovers.requireApproval).toBe(true)
        expect(missingApprovers.approvalsRequired).toBe(1)

        expect(
            releaseSettingsIntoPolicy(base, {
                [RELEASE_APPROVALS_SETTING]: true,
                [RELEASE_APPROVERS_SETTING]: '4',
            }).approvalsRequired
        ).toBe(4)

        const fromText = releaseSettingsIntoPolicy(base, {
            [RELEASE_FREEZE_WINDOWS_SETTING]: JSON.stringify([window]),
        })
        const fromArray = releaseSettingsIntoPolicy(base, {
            [RELEASE_FREEZE_WINDOWS_SETTING]: [window],
        })
        const fromRecord = releaseSettingsIntoPolicy(base, {
            [RELEASE_FREEZE_WINDOWS_SETTING]: { w: JSON.stringify(window) },
        })
        const fromRecordObject = releaseSettingsIntoPolicy(base, {
            [RELEASE_FREEZE_WINDOWS_SETTING]: { w: window },
        })
        expect(fromText.windows).toHaveLength(1)
        expect(fromText.windows).toEqual(fromArray.windows)
        expect(fromText.windows).toEqual(fromRecord.windows)
        expect(fromText.windows).toEqual(fromRecordObject.windows)
        expect(fromText.windows[0]).toEqual(window)
    })

    it('normalises saved times with seconds to the draft shape', () => {
        const window = {
            ...newWindow(),
            id: 'w',
            from: '17:00:00',
            to: '09:00:30',
        }
        const settings = {
            [RELEASE_FREEZE_WINDOWS_SETTING]: JSON.stringify([window]),
        }
        const restored = releaseSettingsIntoPolicy(
            defaultReleasePolicy(GIT),
            settings
        )
        expect(restored.windows[0]?.from).toBe('17:00')
        expect(restored.windows[0]?.to).toBe('09:00')
        expect(releaseSettingsProblems(settings)).toEqual([])
    })

    it('names every invalid saved release setting without throwing', () => {
        const window = {
            id: 'w1',
            name: 'Freeze',
            days: [1],
            from: '17:00',
            to: '09:00',
            timezone: 'UTC',
            action: 'block',
            enabled: true,
        }
        const problemsOf = (settings: Record<string, unknown>) => {
            const problems = releaseSettingsProblems(settings)
            expect(
                problems.every((problem) =>
                    problem.startsWith('The saved release settings: ')
                )
            ).toBe(true)
            return problems
        }

        expect(
            problemsOf({ [RELEASE_APPROVALS_SETTING]: 'yes' }).length
        ).toBeGreaterThan(0)
        expect(
            problemsOf({
                [RELEASE_APPROVALS_SETTING]: true,
                [RELEASE_APPROVERS_SETTING]: 0,
            }).some((problem) => problem.includes('1 to 10'))
        ).toBe(true)
        expect(
            problemsOf({
                [RELEASE_APPROVALS_SETTING]: true,
                [RELEASE_APPROVERS_SETTING]: 11,
            }).some((problem) => problem.includes('1 to 10'))
        ).toBe(true)
        expect(
            problemsOf({
                [RELEASE_APPROVALS_SETTING]: false,
                [RELEASE_APPROVERS_SETTING]: 0,
            }).some((problem) => problem.includes('1 to 10'))
        ).toBe(true)
        expect(
            problemsOf({ [RELEASE_APPROVERS_SETTING]: 11 }).some((problem) =>
                problem.includes('1 to 10')
            )
        ).toBe(true)
        expect(
            problemsOf({ [RELEASE_APPROVERS_SETTING]: 'many' }).some(
                (problem) => problem.includes('whole number')
            )
        ).toBe(true)
        expect(
            problemsOf({ [RELEASE_FREEZE_WINDOWS_SETTING]: '{' }).some(
                (problem) => problem.includes('valid JSON')
            )
        ).toBe(true)

        const badWindows = [
            { ...window, id: 'tz', timezone: 'Mars/Olympus' },
            { ...window, id: 'from', from: '25:00' },
            { ...window, id: 'day', days: [7] },
            { ...window, id: 'dup-day', days: [1, 1] },
            { ...window, id: 'action', action: 'drop' },
            { ...window, id: 'enabled', enabled: 'yes' },
        ]
        for (const bad of badWindows) {
            const settings = { [RELEASE_FREEZE_WINDOWS_SETTING]: [bad] }
            expect(problemsOf(settings).length).toBeGreaterThan(0)
            expect(() =>
                releaseSettingsIntoPolicy(defaultReleasePolicy(GIT), settings)
            ).not.toThrow()
        }

        expect(
            problemsOf({
                [RELEASE_FREEZE_WINDOWS_SETTING]: [
                    window,
                    { ...window, name: 'Second shift' },
                ],
            }).some((problem) => problem.includes('more than once'))
        ).toBe(true)

        const withoutId = {
            name: window.name,
            days: window.days,
            from: window.from,
            to: window.to,
            timezone: window.timezone,
            action: window.action,
            enabled: window.enabled,
        }
        const idlessSettings = {
            [RELEASE_FREEZE_WINDOWS_SETTING]: [withoutId],
        }
        expect(problemsOf(idlessSettings)).toEqual([])
        expect(
            releaseSettingsIntoPolicy(defaultReleasePolicy(GIT), idlessSettings)
                .windows[0]?.id
        ).toBe('win_1')

        const tooMany = Array.from(
            { length: MAX_FREEZE_WINDOWS + 1 },
            (_, index) => ({ ...window, id: `w${String(index)}` })
        )
        expect(
            problemsOf({
                [RELEASE_FREEZE_WINDOWS_SETTING]: tooMany,
            }).some((problem) => problem.includes('at most 20'))
        ).toBe(true)

        const kept = releaseSettingsIntoPolicy(
            { ...defaultReleasePolicy(GIT), approvalsRequired: 5 },
            {
                [RELEASE_APPROVALS_SETTING]: 'yes',
                [RELEASE_APPROVERS_SETTING]: 0,
            }
        )
        expect(kept.requireApproval).toBe(false)
        expect(kept.approvalsRequired).toBe(5)
    })

    it('keeps a disabled window out of the active summary', () => {
        const active = { ...newWindow(), id: 'active', name: 'Freeze' }
        const paused = {
            ...newWindow(),
            id: 'paused',
            name: 'Past freeze',
            enabled: false,
        }
        const policy = {
            ...defaultReleasePolicy(GIT),
            windows: [active, paused],
        }
        expect(describeReleasePolicy(policy, GIT)).toContain(
            '1 deployment window'
        )
        expect(releasePolicyProblems(policy, GIT)).toEqual([])
        const restored = releaseSettingsIntoPolicy(
            defaultReleasePolicy(GIT),
            releaseSettingsFromPolicy(policy)
        )
        expect(restored.windows).toEqual([active, paused])
    })

    it('clamps the approver count on the way to the group', () => {
        const base = defaultReleasePolicy(GIT)
        expect(
            releaseSettingsFromPolicy({
                ...base,
                approvalsRequired: 0,
            })[RELEASE_APPROVERS_SETTING]
        ).toBe(1)
        expect(
            releaseSettingsFromPolicy({
                ...base,
                approvalsRequired: 42,
            })[RELEASE_APPROVERS_SETTING]
        ).toBe(MAX_RELEASE_APPROVERS)
        expect(
            releaseSettingsFromPolicy({
                ...base,
                approvalsRequired: 2.9,
            })[RELEASE_APPROVERS_SETTING]
        ).toBe(2)
    })

    it('summarises the saved settings for the editor', () => {
        const window = {
            ...newWindow(),
            id: 'w',
            name: 'Freeze',
            enabled: false,
        }
        const summary = savedReleaseSettingsOf({
            [RELEASE_APPROVALS_SETTING]: true,
            [RELEASE_APPROVERS_SETTING]: '2',
            [RELEASE_FREEZE_WINDOWS_SETTING]: JSON.stringify([window]),
        })
        expect(summary).toMatchObject({
            approvals: true,
            approvers: 2,
            problems: [],
        })
        expect(summary.windows).toEqual([window])
    })
})

describe('schedule release policy', () => {
    const scheduled = (
        overrides: Partial<ReturnType<typeof defaultReleasePolicy>> = {}
    ) => ({
        ...defaultReleasePolicy(GIT),
        mode: 'schedule' as const,
        branch: '',
        tag: '',
        rules: [],
        schedule: '15 2 * * 1-5',
        timezone: 'Europe/Paris',
        catchUp: 'runOnce' as const,
        ...overrides,
    })

    it('round-trips the schedule fields through the source', () => {
        const policy = scheduled()
        const source = withReleasePolicy(GIT, policy)

        // The legacy `trigger` has no schedule member; the policy is the source of truth.
        expect(source.trigger).toBe('manual')
        expect(source.release).toEqual(policy)

        const readBack = releasePolicyOf(source)
        expect(readBack.mode).toBe('schedule')
        expect(readBack.schedule).toBe('15 2 * * 1-5')
        expect(readBack.timezone).toBe('Europe/Paris')
        expect(readBack.catchUp).toBe('runOnce')
    })

    it('does not require a branch or a tag for schedule mode', () => {
        const policy = scheduled()
        expect(policy.branch).toBe('')
        expect(policy.tag).toBe('')
        expect(releasePolicyProblems(policy, GIT)).toEqual([])
        expect(describeReleasePolicy(policy, GIT)).toContain(
            '15 2 * * 1-5 (Europe/Paris)'
        )
        expect(describeReleasePolicy(policy, GIT)).toContain(
            'one catch-up run'
        )
    })

    it('refuses an unusable cron or an unknown timezone in schedule mode', () => {
        expect(
            releasePolicyProblems(scheduled({ schedule: '0 3 * *' }), GIT)
        ).not.toEqual([])
        expect(
            releasePolicyProblems(
                scheduled({ timezone: 'Mars/Olympus_Mons' }),
                GIT
            )
        ).not.toEqual([])
    })

    it('reads the saved server policy into the draft and writes it back', () => {
        const policy = scheduled()
        const record = {
            policy: {
                ...policy,
                webhooks: [
                    {
                        id: 'hook-1',
                        name: 'ci',
                        events: ['push' as const],
                        ref: '',
                        enabled: true,
                        secretSet: true,
                    },
                ],
            },
            version: 4,
            updatedAt: '2026-12-09T03:00:00.000Z',
            updatedBy: 'operator',
            problems: [],
        }

        const draft = releasePolicyFrom(record, GIT)
        expect(draft.mode).toBe('schedule')
        expect(draft.schedule).toBe('15 2 * * 1-5')
        expect(draft.timezone).toBe('Europe/Paris')
        expect(draft.catchUp).toBe('runOnce')
        // The secret is never returned; an empty draft value means "keep the stored one".
        expect(draft.webhooks[0]?.secret).toBe('')

        const body = releasePolicyWriteOf(draft, record.version)
        expect(body.mode).toBe('schedule')
        expect(body.schedule).toBe('15 2 * * 1-5')
        expect(body.timezone).toBe('Europe/Paris')
        expect(body.catchUp).toBe('runOnce')
        expect(body.expectedVersion).toBe(4)
        expect(body.webhooks?.[0]).not.toHaveProperty('secret')

        const withSecret = releasePolicyWriteOf({
            ...draft,
            webhooks: [{ ...draft.webhooks[0]!, secret: 'a-new-secret' }],
        })
        expect(withSecret.webhooks?.[0]?.secret).toBe('a-new-secret')
        expect(withSecret.expectedVersion).toBeUndefined()
    })

    it('exports the first-save body for the create flow', () => {
        const policy = scheduled()
        const body = toReleasePolicyWrite(policy)
        expect(body).toMatchObject({
            mode: 'schedule',
            branch: '',
            tag: '',
            schedule: '15 2 * * 1-5',
            timezone: 'Europe/Paris',
            catchUp: 'runOnce',
            rules: [],
            fallback: policy.fallback,
            webhooks: [],
            scripts: policy.scripts,
            windows: [],
            concurrency: policy.concurrency,
            approvalsRequired: policy.approvalsRequired,
            requireApproval: policy.requireApproval,
            rollback: policy.rollback,
        })
        expect(body.expectedVersion).toBeUndefined()
    })
})
