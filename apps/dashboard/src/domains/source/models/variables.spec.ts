import { describe, expect, it } from 'vitest'

import { defaultBuild, emptySource } from '../model'
import { defaultRunner } from './runner'
import {
    buildDynamicProblems,
    buildVariableContext,
    insertVariable,
    isDynamic,
    resolveValue,
    tokensIn,
    valueProblems,
} from './variables'

const SOURCE = {
    ...emptySource('github'),
    location: 'acme/api',
    refType: 'branch' as const,
    ref: 'main',
}
const RUNNER = defaultRunner({
    processType: 'web',
    stateful: false,
    scalesToZero: false,
    staticSite: false,
    healthPath: '/',
})

describe('dynamic values', () => {
    it('finds tokens and resolves the catalogue with sample values', () => {
        const value = 'v1.${{ deployment.commitShort }}-${{ provider.repo }}'
        expect(tokensIn(value).map((token) => token.key)).toEqual([
            'deployment.commitShort',
            'provider.repo',
        ])
        expect(isDynamic(value)).toBe(true)
        const context = buildVariableContext({
            source: SOURCE,
            runner: RUNNER,
            serviceName: 'shop',
            port: 3000,
        })
        const resolved = resolveValue(value, context.values)
        expect(resolved.text).toBe('v1.3f9c2ab-api')
        expect(resolved.missing).toEqual([])
    })

    it('accepts env and secret names, and rejects unknown variables', () => {
        expect(valueProblems('${{ env.DATABASE_URL }}')).toEqual([])
        expect(valueProblems('${{ secrets.SENTRY_AUTH_TOKEN }}')).toEqual([])
        expect(valueProblems('${{ deployment.buildId }}')).toEqual([])
        expect(valueProblems('${{ nope.thing }}')).toHaveLength(1)
        expect(valueProblems('${{ deployment.buildId')).toHaveLength(1)
        expect(valueProblems('not dynamic')).toEqual([])
    })

    it('inserts a token without breaking the value', () => {
        expect(insertVariable('v2.', 'deployment.tag')).toBe(
            'v2.${{ deployment.tag }}'
        )
    })

    it('puts the provider, deployment, service and runner facts in the context', () => {
        const context = buildVariableContext({
            source: SOURCE,
            runner: RUNNER,
            serviceName: 'shop',
            componentName: 'web',
            groupName: 'acme',
            port: 8080,
        })
        expect(context.values['provider.owner']).toBe('acme')
        expect(context.values['provider.repo']).toBe('api')
        expect(context.values['deployment.branch']).toBe('main')
        expect(context.values['service.name']).toBe('shop')
        expect(context.values['service.component']).toBe('web')
        expect(context.values['runner.port']).toBe('8080')
        expect(context.sampled).toBe(true)
    })

    it('reports an unknown variable in a build argument', () => {
        const build = {
            ...defaultBuild(),
            args: [
                { key: 'IMAGE_TAG', value: '${{ nope.thing }}', secret: false },
            ],
        }
        expect(buildDynamicProblems(build).join(' ')).toContain(
            'Unknown variable'
        )
    })

    it('leaves an unknown env variable to the platform instead of inventing a value', () => {
        const context = buildVariableContext({
            source: SOURCE,
            runner: RUNNER,
            serviceName: 'shop',
        })
        expect(
            resolveValue('${{ env.DATABASE_URL }}', context.values).text
        ).toBe('${{ env.DATABASE_URL }}')
    })
})
