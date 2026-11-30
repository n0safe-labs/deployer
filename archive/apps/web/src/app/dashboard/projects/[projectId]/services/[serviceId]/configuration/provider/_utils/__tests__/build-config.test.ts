import { describe, expect, it } from 'vitest'

import type { ConfigField } from '@/app/dashboard/projects/_components/provider-config/config-fields'

import { mergeEdits, seedValues, validateValues } from '../build-config'

function field(partial: Partial<ConfigField> & Pick<ConfigField, 'key'>): ConfigField {
    return {
        label: partial.key,
        type: 'text',
        required: false,
        schema: {},
        ...partial,
    }
}

const branchField = field({
    key: 'branch',
    defaultValue: 'main',
    schema: { type: 'string', minLength: 1 },
})
const repositoryField = field({
    key: 'repositoryUrl',
    type: 'url',
    required: true,
    schema: { type: 'string', format: 'uri' },
})

/** A stored runner contract the schema does not render. */
const stored = {
    sourceUrl: 'https://github.com/acme/api',
    branch: 'main',
    rootPath: '/',
    buildContext: '.',
    autoSyncEnabled: false,
    webhookEnabled: true,
    authSecretRef: 'default',
    strategy: 'rolling',
    networkMode: 'bridge',
    gracefulShutdownSeconds: 30,
    ports: [3000],
    args: ['--verbose'],
    volumeMounts: ['/data:/data'],
    secretRefs: ['db-password'],
}

describe('mergeEdits', () => {
    it('keeps every stored key the schema does not list', () => {
        const fields = [branchField, repositoryField]
        const seed = seedValues(fields, stored)
        const next = mergeEdits(stored, fields, seed, {
            ...seed,
            branch: 'release',
        })

        expect(next).toEqual({ ...stored, branch: 'release' })
        for (const key of [
            'strategy',
            'networkMode',
            'gracefulShutdownSeconds',
            'ports',
            'args',
            'volumeMounts',
            'secretRefs',
            'rootPath',
        ])
            expect(next[key]).toEqual(stored[key as keyof typeof stored])
    })

    it('writes nothing when no field changed', () => {
        const fields = [branchField, repositoryField]
        const seed = seedValues(fields, stored)
        expect(mergeEdits(stored, fields, seed, seed)).toEqual(stored)
    })

    it('maps repositoryUrl to the entity key sourceUrl', () => {
        const fields = [repositoryField]
        const seed = seedValues(fields, stored)
        const next = mergeEdits(stored, fields, seed, {
            ...seed,
            repositoryUrl: 'https://github.com/acme/web',
        })
        expect(next.sourceUrl).toBe('https://github.com/acme/web')
        expect(next.repositoryUrl).toBeUndefined()
    })

    it('updates a JSON field with the parsed value', () => {
        const buildArgs = field({
            key: 'buildArgs',
            type: 'json',
            defaultValue: {},
        })
        const fields = [buildArgs]
        const seed = seedValues(fields, stored)
        const next = mergeEdits(stored, fields, seed, {
            ...seed,
            buildArgs: '{"NODE_ENV":"production"}',
        })
        expect(next.buildArgs).toEqual({ NODE_ENV: 'production' })
    })
})

describe('validateValues', () => {
    it('reports a required empty field', () => {
        const fields = [repositoryField]
        const errors = validateValues(fields, {}, { repositoryUrl: '' })
        expect(errors.repositoryUrl).toBe('Required.')
    })

    it('refuses to clear a stored value the merge cannot delete', () => {
        const fields = [branchField]
        const seed = seedValues(fields, stored)
        const errors = validateValues(fields, seed, { ...seed, branch: '' })
        expect(errors.branch).toContain('cannot be cleared')
    })

    it('flags invalid JSON instead of dropping it', () => {
        const buildArgs = field({
            key: 'buildArgs',
            type: 'json',
            defaultValue: {},
        })
        const errors = validateValues(
            [buildArgs],
            {},
            { buildArgs: '{not json' }
        )
        expect(errors.buildArgs).toBe('Enter valid JSON.')
    })

    it('accepts a full URL and rejects a bare host', () => {
        expect(
            validateValues(
                [repositoryField],
                {},
                { repositoryUrl: 'https://github.com/acme/api' }
            )
        ).toEqual({})
        expect(
            validateValues([repositoryField], {}, { repositoryUrl: 'github.com' })
        ).toEqual({ repositoryUrl: 'Enter a full http(s):// URL.' })
    })
})
