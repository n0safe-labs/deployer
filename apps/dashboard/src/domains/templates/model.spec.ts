import { describe, expect, it } from 'vitest'

import type { TemplateVersionTransform } from '@deployer/contracts-entities'

import {
    changePath,
    compatibilitySummary,
    diffTemplateConfig,
    installationStanding,
    latestVersionForKind,
    templateVersionStanding,
    validationSummary,
} from './model'

const transform = (
    overrides: Partial<TemplateVersionTransform>
): TemplateVersionTransform => ({
    id: 'step',
    kind: 'app',
    fromVersion: '1.0.0',
    toVersion: '1.1.0',
    direction: 'up',
    title: 'A step',
    operations: [],
    introducesBreakingChange: false,
    ...overrides,
})

describe('template version standing', () => {
    const transforms = [
        transform({ id: 'a', toVersion: '1.1.0' }),
        transform({ id: 'b', fromVersion: '1.1.0', toVersion: '2.0.0' }),
        transform({
            id: 'down',
            fromVersion: '2.0.0',
            toVersion: '1.1.0',
            direction: 'down',
        }),
    ]

    it('finds the newest version each kind reaches', () => {
        expect(latestVersionForKind(transforms, 'app')).toBe('2.0.0')
        expect(latestVersionForKind(transforms, 'database')).toBeNull()
    })

    it('names an outdated, current, ahead or unknown template', () => {
        expect(templateVersionStanding('1.0.0', '2.0.0')).toBe('outdated')
        expect(templateVersionStanding('2.0.0', '2.0.0')).toBe('current')
        expect(templateVersionStanding('3.0.0', '2.0.0')).toBe('ahead')
        expect(templateVersionStanding('1.0.0', null)).toBe('unknown')
    })

    it('only offers an upgrade when the installation matches the stored template version', () => {
        expect(
            installationStanding({ templateVersion: '1.0.0' }, '1.0.0', '2.0.0')
        ).toBe('outdated')
        expect(
            installationStanding({ templateVersion: '2.0.0' }, '2.0.0', '2.0.0')
        ).toBe('current')
        expect(
            installationStanding({ templateVersion: '0.9.0' }, '1.0.0', '2.0.0')
        ).toBe('mismatch')
        expect(
            installationStanding({ templateVersion: '1.0.0' }, '1.0.0', null)
        ).toBe('unknown')
    })
})

describe('template summaries', () => {
    it('never calls an unknown compatibility result compatible', () => {
        const unknown = compatibilitySummary({
            compatible: false,
            status: 'unknown',
            reasons: [],
            warnings: ['The node did not report its architecture'],
            checks: [],
            evaluated: {},
        })
        expect(unknown).toMatchObject({ tone: 'idle', word: 'Unknown' })
        expect(unknown.warnings).toHaveLength(1)

        const failed = compatibilitySummary({
            compatible: false,
            status: 'incompatible',
            reasons: ['The node reports arm64'],
            warnings: [],
            checks: [],
            evaluated: {},
        })
        expect(failed.tone).toBe('fault')
        expect(failed.word).toBe('Incompatible')
    })

    it('counts validation errors and warnings separately', () => {
        const invalid = validationSummary({
            valid: false,
            structuralValid: true,
            semanticValid: false,
            issues: [
                {
                    code: 'error',
                    message: 'broken',
                    severity: 'error',
                    path: [],
                },
                {
                    code: 'warning',
                    message: 'check',
                    severity: 'warning',
                    path: [],
                },
            ],
        })
        expect(invalid).toEqual({
            tone: 'fault',
            word: 'Invalid',
            errors: 1,
            warnings: 1,
        })
        expect(validationSummary(undefined).word).toBe('Not checked')
    })
})

describe('template config diff', () => {
    it('reports leaf paths and the before/after values', () => {
        expect(
            diffTemplateConfig(
                { env: { PORT: '3000' }, port: null },
                { env: {}, port: 3000 }
            )
        ).toEqual([
            { path: ['env', 'PORT'], change: 'removed', before: '3000' },
            { path: ['port'], change: 'changed', before: null, after: 3000 },
        ])
    })

    it('adds paths and names array indexes readably', () => {
        const changes = diffTemplateConfig(
            { mounts: [] },
            { mounts: [{ target: '/data', readOnly: false }] }
        )
        expect(changes).toEqual([
            {
                path: ['mounts'],
                change: 'changed',
                before: [],
                after: [{ target: '/data', readOnly: false }],
            },
        ])
        expect(changePath(['mounts', 0, 'target'])).toBe('mounts[0].target')
    })
})
