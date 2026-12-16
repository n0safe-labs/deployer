import { describe, expect, it } from 'vitest'

import {
    createNetworkInputFromDraft,
    networkCreateDraftErrors,
    networkNameProblem,
    networkRowActions,
    networkSubnetProblem,
    parseNetworkAliases,
    type NetworkCreateDraft,
} from './network-ops-model'

const draft = (
    overrides: Partial<NetworkCreateDraft> = {}
): NetworkCreateDraft => ({
    name: 'app-net',
    driver: 'bridge',
    subnet: '172.30.0.0/24',
    internal: false,
    attachable: true,
    ...overrides,
})

describe('network create model', () => {
    it('validates names and reserved built-in names', () => {
        expect(networkNameProblem('app-net')).toBeUndefined()
        expect(networkNameProblem('')).toBe('Enter a name for the network')
        expect(networkNameProblem('bridge')).toContain('built-in network name')
        expect(networkNameProblem('bad name')).toContain('letters, digits')
        expect(networkNameProblem('app-net', ['app-net'])).toContain(
            'already exists'
        )
    })

    it('validates an optional IPv4 CIDR subnet and builds the request input', () => {
        expect(networkSubnetProblem('')).toBeUndefined()
        expect(networkSubnetProblem('10.0.0.0/24')).toBeUndefined()
        expect(networkSubnetProblem('not-a-cidr')).toContain('IPv4 CIDR')
        expect(networkCreateDraftErrors(draft())).toEqual({})
        expect(createNetworkInputFromDraft(draft())).toEqual({
            name: 'app-net',
            driver: 'bridge',
            subnet: '172.30.0.0/24',
            internal: false,
            attachable: true,
        })
        expect(
            createNetworkInputFromDraft(draft({ name: 'bridge' }))
        ).toBeNull()
        expect(
            createNetworkInputFromDraft(
                draft({ driver: 'overlay', subnet: '', internal: true })
            )
        ).toEqual({
            name: 'app-net',
            driver: 'overlay',
            internal: true,
            attachable: true,
        })
    })
})

describe('network action model', () => {
    it('parses aliases from commas and whitespace, dropping duplicates', () => {
        expect(parseNetworkAliases('api, worker  api\ncache')).toEqual([
            'api',
            'worker',
            'cache',
        ])
        expect(parseNetworkAliases('  ')).toEqual([])
    })
    it('allows only inspect on built-in networks', () => {
        expect(networkRowActions({ builtin: true })).toEqual(['inspect'])
        expect(networkRowActions({ builtin: false })).toEqual([
            'inspect',
            'connect',
            'disconnect',
            'remove',
        ])
    })
})
