import { describe, expect, it } from 'vitest'

import {
    GUARDRAIL_PRESETS,
    combineGuardrailVerdicts,
    degradeVerdictForSolo,
    evaluateGuardrails,
    mergeRequirements,
    previewGuardrails,
    type GuardrailContext,
    type GuardrailPolicy,
    type GuardrailRequirement,
    type GuardrailVerdict,
} from './guardrail'

/** One critical action, from a browser session with a fresh passkey, on production. */
const context = (
    overrides: Partial<GuardrailContext> = {}
): GuardrailContext => ({
    permission: 'deployment:create',
    risk: 'destructive',
    scope: { kind: 'project', id: 'p-1' },
    actor: {
        id: 'u-1',
        principal: 'user',
        credential: 'session',
        aal: 3,
        stepUpAgeSec: 30,
    },
    facts: { environmentKind: 'production' },
    now: 0,
    ...overrides,
})

const deny: GuardrailVerdict = { kind: 'deny', reason: 'nope' }
const pass: GuardrailVerdict = { kind: 'pass' }
const stepUp: GuardrailRequirement = {
    kind: 'step-up',
    maxAgeSec: 300,
    methods: ['passkey', 'totp'],
}
const require_ = (
    ...requirements: readonly GuardrailRequirement[]
): GuardrailVerdict => ({ kind: 'require', requirements })
const limit: GuardrailVerdict = {
    kind: 'limit',
    limits: [{ key: 'actor', max: 30, windowSec: 3_600 }],
}

describe('guardrail combination law (SEC-069)', () => {
    /** The whole ordering, as a table: the winner is the higher-ranked kind. */
    const table: readonly [VerdictName, VerdictName, VerdictName][] = [
        ['pass', 'pass', 'pass'],
        ['pass', 'limit', 'limit'],
        ['pass', 'require', 'require'],
        ['pass', 'deny', 'deny'],
        ['limit', 'limit', 'limit'],
        ['limit', 'require', 'require'],
        ['limit', 'deny', 'deny'],
        ['require', 'require', 'require'],
        ['require', 'deny', 'deny'],
        ['deny', 'deny', 'deny'],
    ]

    type VerdictName = 'pass' | 'limit' | 'require' | 'deny'
    const of = (name: VerdictName): GuardrailVerdict => {
        if (name === 'pass') return pass
        if (name === 'limit') return limit
        if (name === 'require') return require_(stepUp)
        return deny
    }

    for (const [left, right, expected] of table) {
        it(`${left} + ${right} = ${expected}`, () => {
            expect(combineGuardrailVerdicts([of(left), of(right)]).kind).toBe(
                expected
            )
            expect(combineGuardrailVerdicts([of(right), of(left)]).kind).toBe(
                expected
            )
        })
    }

    it('is associative over three verdicts', () => {
        const values = [deny, require_(stepUp), limit]
        const flat = combineGuardrailVerdicts(values).kind
        expect(
            combineGuardrailVerdicts([
                combineGuardrailVerdicts(values.slice(0, 2)),
                limit,
            ]).kind
        ).toBe(flat)
        expect(
            combineGuardrailVerdicts([
                deny,
                combineGuardrailVerdicts(values.slice(1)),
            ]).kind
        ).toBe(flat)
    })

    it('merges requires strictest per kind: shortest window, most approvers, longest cooldown', () => {
        const merged = mergeRequirements(
            [
                stepUp,
                {
                    kind: 'approval',
                    count: 1,
                    ttlSec: 900,
                    excludeRequester: true,
                },
                { kind: 'reason', minLength: 4 },
                { kind: 'cooldown', seconds: 10 },
            ],
            [
                { kind: 'step-up', maxAgeSec: 60, methods: ['passkey'] },
                {
                    kind: 'approval',
                    count: 2,
                    ttlSec: 300,
                    excludeRequester: false,
                },
                { kind: 'reason', minLength: 12 },
                { kind: 'cooldown', seconds: 60 },
            ]
        )

        expect(merged).toEqual([
            { kind: 'step-up', maxAgeSec: 60, methods: ['passkey'] },
            { kind: 'approval', count: 2, ttlSec: 300, excludeRequester: true },
            { kind: 'reason', minLength: 12 },
            { kind: 'cooldown', seconds: 60 },
        ])
    })

    it('a weaker policy cannot relax a stronger one in either order', () => {
        const strong = require_(
            { kind: 'step-up', maxAgeSec: 60, methods: ['passkey'] },
            { kind: 'approval', count: 2, ttlSec: 300, excludeRequester: true }
        )
        const weak = require_({
            kind: 'step-up',
            maxAgeSec: 3_600,
            methods: ['totp'],
        })

        for (const policies of [
            [strong, weak],
            [weak, strong],
        ] as const) {
            const verdict = combineGuardrailVerdicts(policies)
            expect(verdict).toEqual({
                kind: 'require',
                requirements: [
                    { kind: 'step-up', maxAgeSec: 60, methods: [] },
                    {
                        kind: 'approval',
                        count: 2,
                        ttlSec: 300,
                        excludeRequester: true,
                    },
                ],
            })
        }
    })

    it('merges limits per key, keeping the lower max and the longer window', () => {
        expect(
            combineGuardrailVerdicts([
                {
                    kind: 'limit',
                    limits: [{ key: 'token', max: 10, windowSec: 60 }],
                },
                {
                    kind: 'limit',
                    limits: [
                        { key: 'token', max: 5, windowSec: 3_600 },
                        { key: 'actor', max: 2, windowSec: 60 },
                    ],
                },
            ])
        ).toEqual({
            kind: 'limit',
            limits: [
                { key: 'token', max: 5, windowSec: 3_600 },
                { key: 'actor', max: 2, windowSec: 60 },
            ],
        })
    })
})

describe('guardrail evaluation (SEC-069)', () => {
    const policy = (
        id: string,
        verdict: GuardrailVerdict,
        rest: Partial<GuardrailPolicy> = {}
    ): GuardrailPolicy => ({ id, mode: 'enforce', verdict, ...rest })

    it('never lets a shadow policy change the decision', () => {
        const evaluation = evaluateGuardrails(
            [
                policy('shadow-deny', deny, { mode: 'shadow' }),
                policy('shadow-require', require_(stepUp), { mode: 'shadow' }),
            ],
            context()
        )

        expect(evaluation.verdict).toEqual({ kind: 'pass' })
        expect(evaluation.shadow.map((entry) => entry.policyId)).toEqual([
            'shadow-deny',
            'shadow-require',
        ])
    })

    it('previews what enforcement would do, from the same evaluation', () => {
        const evaluation = previewGuardrails(
            [policy('shadow-deny', deny, { mode: 'shadow' })],
            context()
        )

        expect(evaluation.verdict).toEqual(deny)
        expect(evaluation.shadow).toEqual([])
    })

    it('applies a policy only when its DFilter condition holds', () => {
        const prodOnly = policy('prod-only', deny, {
            when: { environmentKind: { _eq: 'production' } },
        })

        expect(evaluateGuardrails([prodOnly], context()).verdict).toEqual(deny)
        expect(
            evaluateGuardrails(
                [prodOnly],
                context({ facts: { environmentKind: 'staging' } })
            ).verdict
        ).toEqual({ kind: 'pass' })
    })

    it('applies a policy whose condition cannot be evaluated (fail-closed)', () => {
        const broken = policy('broken', deny, {
            // A condition that is not an operator object: `matchFilter` cannot interpret it.
            when: { environmentKind: 'production' as never },
        })

        expect(evaluateGuardrails([broken], context()).verdict).toEqual(deny)
    })

    it('reads the actor and scope through facts too', () => {
        const tokenOnly = policy('token-only', deny, {
            when: { credential: { _neq: 'session' } },
        })

        expect(
            evaluateGuardrails(
                [tokenOnly],
                context({
                    actor: { ...context().actor, credential: 'api_token' },
                })
            ).verdict
        ).toEqual(deny)
        expect(evaluateGuardrails([tokenOnly], context()).verdict).toEqual({
            kind: 'pass',
        })
    })
})

describe('guardrail presets (SEC-070, DEC-AUTH-16)', () => {
    it('demands a passkey step-up for every critical action, in every preset', () => {
        for (const preset of ['solo', 'team', 'strict'] as const) {
            const evaluation = evaluateGuardrails(
                GUARDRAIL_PRESETS[preset],
                context({ risk: 'reveal' })
            )
            expect(evaluation.verdict.kind).toBe('require')
            expect(
                evaluation.verdict.kind === 'require'
                    ? evaluation.verdict.requirements.find(
                          (requirement) => requirement.kind === 'step-up'
                      )
                    : undefined
            ).toMatchObject({ maxAgeSec: 300, methods: ['passkey'] })
        }
    })

    it('refuses a critical action from a token instead of asking it to step up', () => {
        for (const preset of ['solo', 'team', 'strict'] as const) {
            const evaluation = evaluateGuardrails(
                GUARDRAIL_PRESETS[preset],
                context({
                    actor: {
                        id: 't-1',
                        principal: 'user',
                        credential: 'api_token',
                        aal: 0,
                    },
                })
            )
            expect(evaluation.verdict).toEqual({
                kind: 'deny',
                reason: 'a token cannot prove a person for a critical action',
            })
        }
    })

    it('asks for one approver on a production deploy in team, two in strict, none in solo', () => {
        const approvals = (preset: 'solo' | 'team' | 'strict') => {
            const verdict = evaluateGuardrails(
                GUARDRAIL_PRESETS[preset],
                context()
            ).verdict
            if (verdict.kind !== 'require') return []
            return verdict.requirements.filter(
                (requirement) => requirement.kind === 'approval'
            )
        }

        expect(approvals('team')).toEqual([
            { kind: 'approval', count: 1, ttlSec: 900, excludeRequester: true },
        ])
        expect(approvals('strict')).toEqual([
            { kind: 'approval', count: 2, ttlSec: 900, excludeRequester: true },
        ])
        expect(approvals('solo')).toEqual([])
    })

    it('degrades a solo approval to passkey + reason + cooldown rather than to nothing', () => {
        expect(
            degradeVerdictForSolo(
                require_({
                    kind: 'approval',
                    count: 2,
                    ttlSec: 900,
                    excludeRequester: true,
                })
            )
        ).toEqual({
            kind: 'require',
            requirements: [
                { kind: 'step-up', maxAgeSec: 300, methods: ['passkey'] },
                { kind: 'reason', minLength: 10 },
                { kind: 'cooldown', seconds: 60 },
            ],
        })
    })

    it('leaves a non-approval verdict untouched when degrading for solo', () => {
        expect(degradeVerdictForSolo(deny)).toEqual(deny)
        expect(degradeVerdictForSolo(pass)).toEqual(pass)
    })
})
