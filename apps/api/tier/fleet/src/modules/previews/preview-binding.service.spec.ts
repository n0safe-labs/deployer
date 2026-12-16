import { describe, expect, it } from 'vitest'

import type {
    PreviewDependencyBindingRow,
    PreviewSecretBindingRow,
} from '@deployer/schema/global/platform/preview-environment'

import {
    dependencyBindingProblems,
    PLATFORM_SECRET_UNAVAILABLE_REASON,
    secretBindingProblems,
    toPreviewDependencyBindingView,
    toPreviewSecretBindingView,
    type PreviewDependencyPolicyFacts,
} from './preview-binding.service'

describe('secretBindingProblems', () => {
    it('accepts a literal value and an environment-variable reference', () => {
        expect(
            secretBindingProblems({
                key: 'DATABASE_URL',
                source: 'literal',
                value: 'postgres://local',
            })
        ).toEqual([])
        expect(
            secretBindingProblems({
                key: 'API_TOKEN',
                source: 'environment-variable',
                secretRef: 'API_TOKEN',
            })
        ).toEqual([])
    })

    it('requires a literal value unless an existing literal value is kept', () => {
        expect(
            secretBindingProblems({
                key: 'API_TOKEN',
                source: 'literal',
            })
        ).toEqual(['literal secret binding requires a value'])
        expect(
            secretBindingProblems({
                key: 'API_TOKEN',
                source: 'literal',
                existingLiteralValue: true,
            })
        ).toEqual([])
    })

    it('refuses platform-secret bindings by naming the missing store', () => {
        expect(
            secretBindingProblems({
                key: 'API_TOKEN',
                source: 'platform-secret',
                secretRef: 'shared-token',
            })
        ).toEqual([PLATFORM_SECRET_UNAVAILABLE_REASON])
        expect(
            secretBindingProblems({
                key: 'API_TOKEN',
                source: 'platform-secret',
            })
        ).toEqual(['platform-secret secret binding requires a secretRef'])
    })

    it('rejects a key outside the environment-name grammar', () => {
        expect(
            secretBindingProblems({
                key: '1-bad key',
                source: 'literal',
                value: 'x',
            })
        ).toEqual([
            'secret binding key must match ^[A-Za-z_][A-Za-z0-9_]*$ and be at most 128 characters',
        ])
    })

    it('accepts explicit classification/inheritance and refuses unknown values', () => {
        expect(
            secretBindingProblems({
                key: 'PUBLIC_URL',
                source: 'literal',
                value: 'https://example.com',
                classification: 'non-secret',
                inheritFromBaseline: true,
            })
        ).toEqual([])
        expect(
            secretBindingProblems({
                key: 'API_TOKEN',
                source: 'literal',
                value: 'x',
                classification: 'plaintext' as never,
            })
        ).toEqual([
            'secret binding classification must be one of secret, non-secret, sealed',
        ])
    })
})

describe('dependencyBindingProblems', () => {
    const readOnly = {
        baseline: 'staging',
        dependencies: 'read-only',
    } satisfies PreviewDependencyPolicyFacts
    const namespaced = {
        baseline: 'staging',
        dependencies: 'namespaced',
    } satisfies PreviewDependencyPolicyFacts
    const productionWrite = {
        baseline: 'production',
        dependencies: 'read-write',
    } satisfies PreviewDependencyPolicyFacts

    it('allows shared/external under read-only and refuses isolated', () => {
        expect(
            dependencyBindingProblems(
                { dependencyKey: 'db', mode: 'shared' },
                readOnly
            )
        ).toEqual([])
        expect(
            dependencyBindingProblems(
                {
                    dependencyKey: 'db',
                    mode: 'external',
                    externalUrl: 'https://example.com/db',
                },
                readOnly
            )
        ).toEqual([])
        expect(
            dependencyBindingProblems(
                { dependencyKey: 'db', mode: 'isolated' },
                readOnly
            )
        ).toEqual([
            "preview policy for this service is 'read-only' and does not allow a 'isolated' dependency binding",
        ])
    })

    it('allows namespaced modes on staging but refuses production read-write', () => {
        expect(
            dependencyBindingProblems(
                { dependencyKey: 'db', mode: 'isolated', seed: 'schema' },
                namespaced
            )
        ).toEqual([])
        expect(
            dependencyBindingProblems(
                { dependencyKey: 'db', mode: 'isolated' },
                productionWrite
            )
        ).toEqual([
            "preview policy for this service borrows from production and refuses a 'read-write' dependency binding",
        ])
    })

    it('requires http(s) externalUrl only for external and seeds only owned modes', () => {
        expect(
            dependencyBindingProblems(
                { dependencyKey: 'db', mode: 'external' },
                namespaced
            )
        ).toEqual(['external dependency requires an http(s) externalUrl'])
        expect(
            dependencyBindingProblems(
                {
                    dependencyKey: 'db',
                    mode: 'shared',
                    externalUrl: 'https://example.com/db',
                },
                namespaced
            )
        ).toEqual(['externalUrl is only allowed for external dependencies'])
        expect(
            dependencyBindingProblems(
                { dependencyKey: 'db', mode: 'shared', seed: 'schema' },
                namespaced
            )
        ).toEqual([
            "seed 'schema' requires an isolated or ephemeral dependency",
        ])
        expect(
            dependencyBindingProblems(
                {
                    dependencyKey: 'db',
                    mode: 'ephemeral',
                    seed: 'latest-backup',
                },
                namespaced
            )
        ).toEqual([])
    })

    it('validates linkConfig keys and values', () => {
        expect(
            dependencyBindingProblems(
                {
                    dependencyKey: 'db',
                    mode: 'shared',
                    linkConfig: { DATABASE_URL: 'postgres://db' },
                },
                namespaced
            )
        ).toEqual([])
        expect(
            dependencyBindingProblems(
                {
                    dependencyKey: 'db',
                    mode: 'shared',
                    linkConfig: { 'bad-key': '' },
                },
                namespaced
            )
        ).toEqual([
            "linkConfig key 'bad-key' must match ^[A-Za-z_][A-Za-z0-9_]*$",
            "linkConfig value for 'bad-key' must be 1..4000 characters",
        ])
    })
})

describe('binding views', () => {
    const now = new Date('2026-01-01T00:00:00Z')

    it('never exposes a secret value, only hasValue', () => {
        const row: PreviewSecretBindingRow = {
            id: 'secret-1',
            serviceId: 'service-1',
            projectId: 'project-1',
            key: 'API_TOKEN',
            source: 'literal',
            value: 'top-secret',
            secretRef: null,
            required: true,
            classification: 'sealed',
            inheritFromBaseline: true,
            createdBy: 'actor-1',
            updatedBy: null,
            createdAt: now,
            updatedAt: now,
        }
        const view = toPreviewSecretBindingView(row)
        expect(view.hasValue).toBe(true)
        expect(view.classification).toBe('sealed')
        expect(view.inheritFromBaseline).toBe(true)
        expect('value' in view).toBe(false)
        expect(JSON.stringify(view)).not.toContain('top-secret')
    })

    it('maps dependency linkConfig and serializes dates', () => {
        const row: PreviewDependencyBindingRow = {
            id: 'dep-1',
            serviceId: 'service-1',
            projectId: 'project-1',
            dependencyKey: 'db',
            dependencyServiceId: null,
            mode: 'shared',
            seed: 'none',
            externalUrl: null,
            linkConfig: { DATABASE_URL: 'postgres://db' },
            createdBy: 'actor-1',
            updatedBy: null,
            createdAt: now,
            updatedAt: now,
        }
        expect(toPreviewDependencyBindingView(row)).toMatchObject({
            id: 'dep-1',
            dependencyKey: 'db',
            mode: 'shared',
            linkConfig: { DATABASE_URL: 'postgres://db' },
            createdAt: '2026-01-01T00:00:00.000Z',
        })
    })
})
