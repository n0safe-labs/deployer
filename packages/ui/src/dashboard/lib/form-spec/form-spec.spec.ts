import { describe, expect, it } from 'vitest'

import { rules } from '../form-model/form-model'
import {
    isRequired,
    isVisible,
    normalizeForm,
    payloadOf,
    validateSpec,
    visibleKeys,
    type FormSpec,
} from './form-spec'

interface Values {
    kind: 'application' | 'worker' | 'database'
    source: 'git' | 'image'
    repository: string
    image: string
    port: string
}

const spec: FormSpec<Values> = {
    initial: {
        kind: 'application',
        source: 'git',
        repository: '',
        image: '',
        port: '',
    },
    fields: [
        { key: 'kind' },
        { key: 'source', visible: (v) => v.kind !== 'database' },
        {
            key: 'repository',
            visible: (v) => v.kind !== 'database' && v.source === 'git',
            required: true,
            rules: [rules.repository()],
        },
        {
            key: 'image',
            visible: (v) => v.kind === 'database' || v.source === 'image',
            required: (v) => v.kind === 'database' || v.source === 'image',
            rules: [rules.imageRef()],
        },
        {
            key: 'port',
            visible: (v) => v.kind !== 'worker',
            required: (v) => v.kind !== 'worker',
            rules: [rules.port()],
        },
    ],
}

const at = (patch: Partial<Values>): Values => ({ ...spec.initial, ...patch })
const required = (key: string) => `Enter ${key}`

describe('form spec visibility', () => {
    it('hides the source choice for a database and the repository for an image', () => {
        const db = at({ kind: 'database' })
        expect(isVisible(spec, 'source', db)).toBe(false)
        expect(isVisible(spec, 'repository', db)).toBe(false)
        expect(isVisible(spec, 'image', db)).toBe(true)
        expect(visibleKeys(spec, db)).toEqual(['kind', 'image', 'port'])
    })

    it('a worker has no port', () => {
        expect(visibleKeys(spec, at({ kind: 'worker' }))).toEqual([
            'kind',
            'source',
            'repository',
        ])
        expect(
            payloadOf(spec, at({ kind: 'worker', port: '3000' }))
        ).not.toHaveProperty('port')
    })
})

describe('normalizeForm', () => {
    it('clears fields that stopped existing, so stale values cannot be resubmitted', () => {
        const typed = at({
            source: 'git',
            repository: 'https://github.com/acme/api',
            port: '3000',
        })
        const asImage: Values = { ...typed, source: 'image' }
        normalizeForm(spec, asImage)
        expect(normalizeForm(spec, asImage).repository).toBe('')
        const asWorker: Values = { ...typed, kind: 'worker' }
        expect(normalizeForm(spec, asWorker).port).toBe('')
        expect(normalizeForm(spec, asWorker).repository).toBe(
            'https://github.com/acme/api'
        )
    })
})

describe('validateSpec', () => {
    it('only validates the fields that exist', () => {
        const db = at({ kind: 'database' })
        expect(validateSpec(spec, db, { required })).toEqual({
            image: 'Enter image',
            port: 'Enter port',
        })
    })

    it('uses the required and rules that apply to the current state', () => {
        const app = at({ kind: 'application', port: '' })
        expect(validateSpec(spec, app, { required })).toEqual({
            repository: 'Enter repository',
            port: 'Enter port',
        })
        const worker = at({ kind: 'worker' })
        expect(validateSpec(spec, worker, { required })).toEqual({
            repository: 'Enter repository',
        })
    })

    it('runs the field rules once required passes', () => {
        const app = at({ repository: 'not a url', port: '99999' })
        expect(validateSpec(spec, app, { required })).toEqual({
            repository: 'Use an https:// or git@host:path URL',
            port: 'Enter a port between 1 and 65535',
        })
    })

    it('reports required-ness per state', () => {
        expect(isRequired(spec, 'port', at({ kind: 'application' }))).toBe(true)
        expect(isRequired(spec, 'port', at({ kind: 'worker' }))).toBe(false)
        expect(isRequired(spec, 'port', at({ kind: 'database' }))).toBe(true)
    })
})
