import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { listQuerySchema } from '../grammar'
import {
    defineViews,
    findView,
    MAX_PINNED_VIEWS,
    parseViewParams,
    resolveView,
    serializeViewParams,
} from '../view-registry'

const VIEWS = defineViews(
    [
        {
            slug: 'failed-7d',
            label: 'Failed, 7 days',
            params: { status: 'failed', from: '-7d' },
        },
        { slug: 'mine', label: 'Mine', params: { service: '@mine' } },
        { slug: 'prod', label: 'Production', params: { env: 'production' } },
        { slug: 'prod', label: 'Duplicate', params: { env: 'staging' } },
    ],
    ['prod', 'mine', 'missing', 'failed-7d', 'mine', 'a', 'b', 'c']
)

/** A list with a numeric facet, like images' `minFailed`. */
const imagesSchema = listQuerySchema.extend({
    minFailed: z.number().int().min(0).default(0),
})

describe('saved views', () => {
    it('keeps one entry per slug and pins at most five real views', () => {
        expect(VIEWS.list.map((view) => view.slug)).toEqual([
            'failed-7d',
            'mine',
            'prod',
        ])
        expect(VIEWS.list[2]?.params).toEqual({ env: 'production' })
        expect(VIEWS.pinned.length).toBeLessThanOrEqual(MAX_PINNED_VIEWS)
        expect(VIEWS.pinned).toEqual(['prod', 'mine', 'failed-7d'])
    })

    it('round-trips a param map', () => {
        const view = VIEWS.list[0]
        expect(
            parseViewParams(serializeViewParams(view?.params ?? {}))
        ).toEqual(view?.params)
    })

    it('resolves a slug to the params its list accepts', () => {
        const resolved = resolveView(VIEWS, 'failed-7d', imagesSchema)
        expect(resolved?.view.label).toBe('Failed, 7 days')
        expect(resolved?.params).toEqual({ status: 'failed', from: '-7d' })
    })

    it('coerces a numeric extension that arrives as a string', () => {
        const registry = defineViews([
            { slug: 'failed', label: 'Failed', params: { minFailed: '1' } },
        ])
        expect(resolveView(registry, 'failed', imagesSchema)?.params).toEqual({
            minFailed: 1,
        })
    })

    it('returns null for an unknown slug so the page keeps the plain filters', () => {
        expect(resolveView(VIEWS, 'nope', imagesSchema)).toBeNull()
        expect(findView(VIEWS, 'nope')).toBeUndefined()
    })
})
