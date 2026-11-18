import { describe, expect, it } from 'vitest'

import {
    MASKED_ENV_VALUE,
    maskEnvValues,
    mergeEnvironmentUpdate,
    normalizeSecretKeys,
    normalizeVariableScopes,
    recordSecretChanges,
    stripMaskedEnvValues,
} from './env-secrets'

/**
 * PROJ-021 + PROJ-156: a secret value enters once and never leaves.
 *
 * These are the tests the roadmap's "Done when" asks for: the API response, the
 * serialized payload ("logs / job payload text") and the write path all agree
 * that a value marked secret is write-only.
 */

const STORED = { API_TOKEN: 'tok_live_abc123', LOG_LEVEL: 'debug' }
const SECRETS = ['API_TOKEN']

describe('maskEnvValues', () => {
    it('replaces a secret value with the sentinel and leaves other keys readable', () => {
        expect(maskEnvValues(STORED, SECRETS)).toEqual({
            API_TOKEN: MASKED_ENV_VALUE,
            LOG_LEVEL: 'debug',
        })
    })

    it('is a no-op when nothing is secret', () => {
        expect(maskEnvValues(STORED, [])).toEqual(STORED)
        expect(maskEnvValues(STORED, null)).toEqual(STORED)
        expect(maskEnvValues(STORED, undefined)).toEqual(STORED)
    })

    it('keeps a null map null (a service with no variables)', () => {
        expect(maskEnvValues(null, SECRETS)).toBeNull()
    })

    it('never lets the plaintext survive JSON serialization of a response', () => {
        const response = {
            id: 'svc-1',
            environmentVariables: maskEnvValues(STORED, SECRETS),
        }

        const wire = JSON.stringify(response)

        expect(wire).not.toContain('tok_live_abc123')
        expect(wire).toContain(MASKED_ENV_VALUE)
        // The non-secret variable is still useful to the UI.
        expect(wire).toContain('debug')
    })
})

describe('stripMaskedEnvValues', () => {
    it('drops a mask echoed into a create/clone payload', () => {
        expect(
            stripMaskedEnvValues({
                API_TOKEN: MASKED_ENV_VALUE,
                LOG_LEVEL: 'x',
            })
        ).toEqual({ LOG_LEVEL: 'x' })
    })

    it('keeps the shape of a null map', () => {
        expect(stripMaskedEnvValues(null)).toBeNull()
    })
})

describe('normalizeSecretKeys', () => {
    it('de-duplicates, sorts and drops keys that have no value', () => {
        expect(
            normalizeSecretKeys(['B_TOKEN', 'A_TOKEN', 'B_TOKEN', 'GONE'], {
                A_TOKEN: 'a',
                B_TOKEN: 'b',
            })
        ).toEqual(['A_TOKEN', 'B_TOKEN'])
    })

    it('returns null for an empty selection and for an explicit null', () => {
        expect(normalizeSecretKeys(['GONE'], {})).toBeNull()
        expect(normalizeSecretKeys(null, STORED)).toBeNull()
    })

    it('does not mark an empty value secret: masking it would hide the blank', () => {
        expect(
            normalizeSecretKeys(['NEW_TOKEN', 'LOG_LEVEL'], {
                NEW_TOKEN: '',
                LOG_LEVEL: 'debug',
            })
        ).toEqual(['LOG_LEVEL'])
    })
})

describe('mergeEnvironmentUpdate', () => {
    it('keeps the stored value when the client echoes the mask', () => {
        expect(
            mergeEnvironmentUpdate({
                environmentVariables: {
                    API_TOKEN: MASKED_ENV_VALUE,
                    LOG_LEVEL: 'info',
                },
                current: STORED,
                currentSecretKeys: SECRETS,
            })
        ).toEqual({
            environmentVariables: {
                API_TOKEN: 'tok_live_abc123',
                LOG_LEVEL: 'info',
            },
            secretEnvironmentVariables: SECRETS,
        })
    })

    it('writes a new value over a secret', () => {
        const merged = mergeEnvironmentUpdate({
            environmentVariables: { API_TOKEN: 'tok_rotated' },
            current: STORED,
            currentSecretKeys: SECRETS,
        })

        expect(merged.environmentVariables).toEqual({
            API_TOKEN: 'tok_rotated',
        })
    })

    it('drops a masked value the row never had instead of storing the mask', () => {
        const merged = mergeEnvironmentUpdate({
            environmentVariables: {
                NEW_TOKEN: MASKED_ENV_VALUE,
                LOG_LEVEL: 'info',
            },
            current: STORED,
            currentSecretKeys: SECRETS,
        })

        expect(merged.environmentVariables).toEqual({ LOG_LEVEL: 'info' })
    })

    it('keeps the stored secret when the client sends an empty value', () => {
        // A `.env` export writes a secret as an omitted value (`KEY=`); pasting
        // that file back must not wipe the value the export could not carry.
        expect(
            mergeEnvironmentUpdate({
                environmentVariables: {
                    API_TOKEN: '',
                    LOG_LEVEL: 'info',
                },
                current: STORED,
                currentSecretKeys: SECRETS,
            })
        ).toEqual({
            environmentVariables: {
                API_TOKEN: 'tok_live_abc123',
                LOG_LEVEL: 'info',
            },
            secretEnvironmentVariables: SECRETS,
        })
    })

    it('stores an empty value that is not a stored secret', () => {
        const merged = mergeEnvironmentUpdate({
            environmentVariables: { LOG_LEVEL: '' },
            current: STORED,
            currentSecretKeys: SECRETS,
        })

        expect(merged.environmentVariables).toEqual({ LOG_LEVEL: '' })
    })

    it('stores an empty value the caller marks secret as a readable blank', () => {
        const merged = mergeEnvironmentUpdate({
            environmentVariables: { NEW_TOKEN: '', LOG_LEVEL: 'info' },
            secretEnvironmentVariables: ['NEW_TOKEN'],
            current: STORED,
            currentSecretKeys: SECRETS,
        })

        expect(merged.environmentVariables).toEqual({
            LOG_LEVEL: 'info',
            NEW_TOKEN: '',
        })
        // An empty value is not a secret; masking it as `***` would hide the blank.
        expect(merged.secretEnvironmentVariables).toBeNull()
    })

    it('updates the secret list without touching the values', () => {
        expect(
            mergeEnvironmentUpdate({
                secretEnvironmentVariables: ['LOG_LEVEL'],
                current: STORED,
                currentSecretKeys: SECRETS,
            })
        ).toEqual({ secretEnvironmentVariables: ['LOG_LEVEL'] })
    })

    it('prunes a secret key whose value was removed', () => {
        expect(
            mergeEnvironmentUpdate({
                environmentVariables: { LOG_LEVEL: 'debug' },
                current: STORED,
                currentSecretKeys: SECRETS,
            }).secretEnvironmentVariables
        ).toBeNull()
    })

    it('returns nothing when the caller addressed neither field', () => {
        expect(
            mergeEnvironmentUpdate({
                current: STORED,
                currentSecretKeys: SECRETS,
            })
        ).toEqual({})
    })

    it('accepts an explicit null map (clear every variable)', () => {
        expect(
            mergeEnvironmentUpdate({
                environmentVariables: null,
                current: STORED,
                currentSecretKeys: SECRETS,
            })
        ).toEqual({
            environmentVariables: null,
            secretEnvironmentVariables: null,
        })
    })
})

describe('variable scopes (PROJ-025)', () => {
    it('drops `runtime` (the default) and keys with no value', () => {
        expect(
            normalizeVariableScopes(
                {
                    VITE_API_URL: 'build',
                    PORT: 'runtime',
                    GONE: 'build',
                    NODE_ENV: 'both',
                },
                { VITE_API_URL: 'x', PORT: '3000', NODE_ENV: 'production' }
            )
        ).toEqual({ NODE_ENV: 'both', VITE_API_URL: 'build' })
    })

    it('returns null for an empty selection and an explicit null', () => {
        expect(normalizeVariableScopes({ PORT: 'runtime' }, STORED)).toBeNull()
        expect(normalizeVariableScopes(null, STORED)).toBeNull()
    })

    it('prunes the scope of a variable removed by the same update', () => {
        const merged = mergeEnvironmentUpdate({
            environmentVariables: { LOG_LEVEL: 'debug' },
            environmentVariableScopes: { API_TOKEN: 'build' },
            current: STORED,
            currentSecretKeys: SECRETS,
            currentScopes: { API_TOKEN: 'build' },
        })

        expect(merged.environmentVariableScopes).toBeNull()
    })

    it('keeps the stored scopes when only the values were addressed', () => {
        const merged = mergeEnvironmentUpdate({
            environmentVariables: { API_TOKEN: MASKED_ENV_VALUE },
            current: STORED,
            currentSecretKeys: SECRETS,
            currentScopes: { API_TOKEN: 'both' },
        })

        expect(merged.environmentVariableScopes).toEqual({ API_TOKEN: 'both' })
    })

    it('writes a new scope map without touching the values', () => {
        expect(
            mergeEnvironmentUpdate({
                environmentVariableScopes: { API_TOKEN: 'build' },
                current: STORED,
                currentSecretKeys: SECRETS,
            })
        ).toEqual({
            secretEnvironmentVariables: SECRETS,
            environmentVariableScopes: { API_TOKEN: 'build' },
        })
    })
})
