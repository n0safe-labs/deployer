import { describe, expect, it } from 'vitest'

import type {
    EdgeFunctionDeployment,
    EdgeFunctionVersion,
} from '@deployer/bff-contracts/modules/edge'

import {
    deployedVersionsOf,
    deploymentOutcomeText,
    deployResultText,
    deployResultTone,
    edgeFunctionState,
    envRefsToText,
    functionTarget,
    parseEnvRefLines,
    rollbackCandidates,
    runtimeLabel,
    slugFromName,
    sourceKindLabel,
} from './model'

const version = (
    value: number,
    overrides: Partial<EdgeFunctionVersion> = {}
): EdgeFunctionVersion => ({
    id: `version-${String(value)}`,
    functionId: 'function-1',
    version: value,
    runtime: 'javascript',
    route: '/handler',
    domain: 'api.example.com',
    sourceKind: 'inline',
    source: 'export default {}',
    envRefs: [],
    createdBy: 'user-1',
    createdAt: '2026-12-09T12:00:00.000Z',
    ...overrides,
})

const deployment = (
    value: number,
    overrides: Partial<EdgeFunctionDeployment> = {}
): EdgeFunctionDeployment => ({
    id: `deployment-${String(value)}`,
    functionId: 'function-1',
    version: value,
    action: 'deploy',
    outcome: 'deployed',
    reasonCode: null,
    detail: {},
    actor: 'user-1',
    createdAt: '2026-12-09T12:00:00.000Z',
    ...overrides,
})

describe('edgeFunctionState', () => {
    it('never calls a function deployed without a confirmed version', () => {
        expect(
            edgeFunctionState({ version: 2, deployedVersion: null })
        ).toMatchObject({ tone: 'idle', word: 'Never deployed' })
    })

    it('is live only when the current version is the deployed one', () => {
        expect(
            edgeFunctionState({ version: 2, deployedVersion: 2 })
        ).toMatchObject({ tone: 'live', word: 'Deployed' })
    })

    it('marks edited-but-not-deployed as work in motion, not a failure', () => {
        expect(
            edgeFunctionState({ version: 3, deployedVersion: 2 })
        ).toMatchObject({ tone: 'motion', word: 'Changes not deployed' })
    })
})

describe('deployResultText', () => {
    it('says a confirmed deploy succeeded', () => {
        expect(
            deployResultText({
                action: 'deploy',
                outcome: 'deployed',
                reasonCode: null,
                detail: { statusCode: 200 },
                version: 2,
            })
        ).toBe('Deploy succeeded: version 2 is confirmed by the provider.')
    })

    it('says a missing provider was NOT sent, never "succeeded"', () => {
        const text = deployResultText({
            action: 'deploy',
            outcome: 'refused',
            reasonCode: 'not_configured',
            detail: {},
            version: 2,
        })
        expect(text).toContain('not sent')
        expect(text).toContain('nothing was deployed')
        expect(text).not.toContain('succeeded')
    })

    it('keeps the previous version explicit on a provider rejection', () => {
        const text = deployResultText({
            action: 'rollback',
            outcome: 'failed',
            reasonCode: 'provider_rejected',
            detail: { statusCode: 503 },
            version: 1,
        })
        expect(text).toContain('failed')
        expect(text).toContain('HTTP 503')
        expect(text).toContain('previous deployed version is unchanged')
    })

    it('uses idle for a refusal and fault for a failure', () => {
        expect(deployResultTone({ outcome: 'refused' })).toBe('idle')
        expect(deployResultTone({ outcome: 'failed' })).toBe('fault')
        expect(deployResultTone({ outcome: 'deployed' })).toBe('live')
    })
})

describe('rollbackCandidates', () => {
    it('offers only previously deployed versions and hides the live one', () => {
        const versions = [version(3), version(2), version(1)]
        expect(
            rollbackCandidates(versions, new Set([1, 2]), 3, 2).map(
                (entry) => entry.version
            )
        ).toEqual([1])
    })

    it('does not offer a version newer than the current definition', () => {
        const versions = [version(4), version(3), version(1)]
        expect(
            rollbackCandidates(versions, new Set([4, 1]), 3, 3).map(
                (entry) => entry.version
            )
        ).toEqual([1])
    })
})

describe('deployedVersionsOf', () => {
    it('keeps only confirmed deploys, from deploy and rollback alike', () => {
        expect(
            deployedVersionsOf([
                deployment(1),
                deployment(2, { action: 'rollback' }),
                deployment(3, {
                    outcome: 'refused',
                    reasonCode: 'not_configured',
                }),
                deployment(4, {
                    outcome: 'failed',
                    reasonCode: 'provider_rejected',
                }),
            ])
        ).toEqual(new Set([1, 2]))
    })
})

describe('deploymentOutcomeText', () => {
    it('spells a refusal as "not sent"', () => {
        expect(
            deploymentOutcomeText(
                deployment(5, {
                    outcome: 'refused',
                    reasonCode: 'not_configured',
                    detail: { reason: 'no provider' },
                })
            )
        ).toBe('Not sent: no provider')
    })
})

describe('env references', () => {
    it('round-trips names and secret references, never values', () => {
        const refs = [
            { key: 'API_URL', secretRef: null },
            { key: 'DATABASE_URL', secretRef: 'prod/database' },
        ]
        expect(parseEnvRefLines(envRefsToText(refs))).toEqual(refs)
    })

    it('refuses a duplicate name', () => {
        expect(() => parseEnvRefLines('API_URL\nAPI_URL=prod')).toThrow(
            'appears more than once'
        )
    })

    it('refuses a name that is not an environment identifier', () => {
        expect(() => parseEnvRefLines('not a name')).toThrow(
            'not a valid environment name'
        )
    })
})

describe('labels', () => {
    it('names each runtime', () => {
        expect(runtimeLabel('javascript')).toBe('JavaScript')
        expect(runtimeLabel('wasm')).toBe('WebAssembly')
        expect(runtimeLabel('container')).toBe('Container')
    })

    it('names the source kinds', () => {
        expect(sourceKindLabel('inline')).toBe('Inline source')
        expect(sourceKindLabel('artifact_ref')).toBe('Artifact reference')
    })
})

describe('slugFromName', () => {
    it('produces a lowercase dashed slug and trims edges', () => {
        expect(slugFromName('  Billing Handler!  ')).toBe('billing-handler')
    })

    it('returns an empty string when nothing usable remains', () => {
        expect(slugFromName('!!!')).toBe('')
    })
})

describe('functionTarget', () => {
    it('joins the published host and the route', () => {
        expect(
            functionTarget({ domain: 'api.example.com', route: '/handler' })
        ).toBe('api.example.com/handler')
    })
})
