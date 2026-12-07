import { describe, expect, it } from 'vitest'

import { parseTopology, serializeTopology, storageKey } from './persist'
import { seedTopology } from './seed'

const state = () =>
    seedTopology(
        'p',
        'Shop',
        'shop.test',
        [
            {
                id: 'web',
                name: 'web',
                type: 'application',
                port: 3000,
                active: true,
            },
        ],
        []
    )

describe('keeping the topology across a reload', () => {
    it('reads back exactly what it saved', () => {
        const saved = state()
        expect(parseTopology(serializeTopology(saved), 'p')).toEqual(saved)
    })

    it('has one key per project', () => {
        expect(storageKey('a')).not.toBe(storageKey('b'))
    })

    it('drops a record that is empty, not JSON, from another project or from another version', () => {
        expect(parseTopology(null, 'p')).toBeNull()
        expect(parseTopology('{not json', 'p')).toBeNull()
        expect(parseTopology(serializeTopology(state()), 'other')).toBeNull()
        expect(
            parseTopology(JSON.stringify({ version: 0, state: state() }), 'p')
        ).toBeNull()
    })

    it('drops a record whose services no longer have the shape the model expects', () => {
        const broken = { ...state(), services: [{ serviceId: 'x' }] }
        expect(
            parseTopology(JSON.stringify({ version: 1, state: broken }), 'p')
        ).toBeNull()
    })
})
