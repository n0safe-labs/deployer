import { describe, expect, it } from 'vitest'

import {
    deriveSetupSteps,
    deriveThesis,
    type ThesisAttention,
    type ThesisInput,
    type ThesisRead,
} from './thesis'

const nodes: ThesisRead<readonly { state: 'active' | 'down' }[]> = {
    status: 'ready',
    data: [{ state: 'active' }],
}

const sections = [
    { name: 'approvals', ok: true },
    { name: 'admissions', ok: true },
    { name: 'services', ok: true },
    { name: 'deployments', ok: true },
    { name: 'nodes', ok: true },
    { name: 'ingress', ok: true },
]

const attention = (over: Partial<ThesisAttention>): ThesisAttention => ({
    items: [],
    sections,
    ...over,
})

const base = (over: Partial<ThesisInput>): ThesisInput => ({
    nodes,
    attention: { status: 'ready', data: attention({}) },
    ...over,
})

describe('deriveThesis', () => {
    it('is first-run when no node registered, never an empty healthy queue', () => {
        const result = deriveThesis(
            base({ nodes: { status: 'ready', data: [] } })
        )
        expect(result.level).toBe('first-run')
        expect(result.sentence).toMatch(/No node has registered/)
    })

    it('is healthy only when every section answered and nothing waits', () => {
        expect(deriveThesis(base({})).level).toBe('healthy')
    })

    it('never reads healthy while a source is unread', () => {
        const result = deriveThesis(
            base({
                attention: {
                    status: 'ready',
                    data: attention({
                        sections: [
                            ...sections.filter((s) => s.name !== 'edge'),
                            { name: 'edge', ok: false },
                        ],
                    }),
                },
            })
        )
        expect(result.level).not.toBe('healthy')
        expect(result.notChecked).toContain('edge')
        expect(result.sentence).toContain('not checked')
    })

    it('counts blocking and waiting without repeating a row title', () => {
        const title = 'api — latest deployment failed'
        const result = deriveThesis(
            base({
                attention: {
                    status: 'ready',
                    data: attention({
                        items: [
                            {
                                title,
                                severity: 'blocking',
                                seenAt: null,
                            },
                            {
                                title: 'Mesh reports an error',
                                severity: 'action',
                                seenAt: '2026-11-18T09:00:00Z',
                            },
                        ],
                    }),
                },
            })
        )
        expect(result.level).toBe('critical')
        expect(result.blocking).toBe(1)
        expect(result.waiting).toBe(1)
        expect(result.newCount).toBe(1)
        expect(result.sentence).toBe('1 blocking · 1 waiting')
        expect(result.sentence).not.toBe(title)
        expect(result.sentence.length).toBeLessThanOrEqual(90)
    })

    it('is unknown, not healthy, when a primary read failed', () => {
        expect(
            deriveThesis(base({ nodes: { status: 'error' } })).level
        ).toBe('unknown')
        expect(
            deriveThesis(base({ attention: { status: 'error' } })).level
        ).toBe('unknown')
    })

    it('is loading while a read is pending', () => {
        expect(
            deriveThesis(base({ nodes: { status: 'pending' } })).level
        ).toBe('loading')
    })
})

describe('deriveSetupSteps', () => {
    it('ticks from resources, not from clicks', () => {
        const empty = deriveSetupSteps({
            gitConnected: false,
            projectCount: 0,
            publicLaneConfigured: false,
            deploymentCount: 0,
        })
        expect(empty.map((step) => step.done)).toEqual([
            false,
            false,
            false,
            false,
        ])
        const done = deriveSetupSteps({
            gitConnected: true,
            projectCount: 1,
            publicLaneConfigured: true,
            deploymentCount: 1,
        })
        expect(done.every((step) => step.done)).toBe(true)
    })
})
