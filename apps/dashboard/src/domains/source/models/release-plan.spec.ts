import { describe, expect, it } from 'vitest'

import { DEFAULT_PLACEMENT, DEFAULT_ROLLOUT } from '../../topology/core/seed'

import { defaultBuild, emptySource, sourceFromImage } from '../model'
import { releasePlan } from './release-plan'

import type { ComponentDecl, Primitive } from '../../topology/core/types'

function component(
    name: string,
    primitive: Primitive,
    patch: Partial<ComponentDecl> = {}
): ComponentDecl {
    return {
        id: `s:${name}`,
        name,
        primitive,
        image: null,
        placement: DEFAULT_PLACEMENT,
        rollout: DEFAULT_ROLLOUT,
        composeService: null,
        ...patch,
    }
}

describe('what a release does to a stack, in order', () => {
    const plan = releasePlan([
        component('web', 'webapp', {
            source: { ...emptySource('github'), location: 'acme/shop' },
            build: defaultBuild(),
        }),
        component('nightly', 'cron'),
        component('db', 'database', {
            source: sourceFromImage('postgres:16-alpine'),
            placement: { ...DEFAULT_PLACEMENT, mode: 'stateful' },
        }),
        component('migrate', 'job'),
        component('worker', 'worker', {
            source: { ...emptySource('github'), location: 'acme/shop' },
        }),
    ])

    it('runs the migration first, then data, workers and schedules, and the app last', () => {
        expect(plan.map((step) => step.name)).toEqual([
            'migrate',
            'db',
            'worker',
            'nightly',
            'web',
        ])
    })

    it('stops the release when the first-run job fails', () => {
        expect(plan[0]).toMatchObject({ action: 'run-first' })
        expect(plan[0]?.text).toMatch(/deployment stops/)
    })

    it('leaves a pinned data store alone and builds the web app from its branch', () => {
        expect(plan.find((step) => step.name === 'db')).toMatchObject({
            action: 'leave',
        })
        expect(plan.find((step) => step.name === 'web')?.text).toMatch(
            /latest commit of main/
        )
    })

    it('pulls a floating image and keeps the data volume for a stateful component', () => {
        const next = releasePlan([
            component('db', 'database', {
                source: sourceFromImage('postgres:latest'),
                placement: { ...DEFAULT_PLACEMENT, mode: 'stateful' },
            }),
        ])
        expect(next[0]).toMatchObject({ action: 'pull' })
        expect(next[0]?.text).toMatch(/data stays on its volume/)
    })

    it('does not run a manual job and follows an image another service builds', () => {
        const steps = releasePlan([
            component('import', 'job', { config: { trigger: 'manual' } }),
            component('mirror', 'webapp', {
                source: { ...emptySource('service'), location: 'api' },
            }),
        ])
        expect(steps.find((step) => step.name === 'import')?.action).toBe(
            'leave'
        )
        expect(steps.find((step) => step.name === 'mirror')?.action).toBe(
            'follow'
        )
    })
})
