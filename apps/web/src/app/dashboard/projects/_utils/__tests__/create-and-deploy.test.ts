import { describe, expect, it } from 'vitest'

import {
    FIRST_DEPLOY_ENVIRONMENT,
    deployNotStartedCopy,
    planFirstDeployment,
} from '../create-and-deploy'

describe('planFirstDeployment', () => {
    it('builds a deploy request for a git provider', () => {
        expect(
            planFirstDeployment({
                serviceId: 'svc-1',
                providerId: 'github',
                providerConfig: {
                    sourceUrl: 'https://github.com/a/b',
                    branch: 'dev',
                },
            })
        ).toEqual({
            serviceId: 'svc-1',
            environment: FIRST_DEPLOY_ENVIRONMENT,
            source: {
                sourceType: 'github',
                repositoryUrl: 'https://github.com/a/b',
                branch: 'dev',
            },
        })
    })

    it('falls back to a custom source for other providers', () => {
        expect(
            planFirstDeployment({
                serviceId: 'svc-2',
                providerId: 'manual',
                providerConfig: { image: 'nginx:alpine' },
            })
        ).toEqual({
            serviceId: 'svc-2',
            environment: 'production',
            source: {
                sourceType: 'custom',
                customData: { image: 'nginx:alpine' },
            },
        })
    })

    it('returns null when the create call returned no service id', () => {
        expect(
            planFirstDeployment({ serviceId: null, providerId: 'github' })
        ).toBeNull()
        expect(planFirstDeployment({ providerId: 'github' })).toBeNull()
    })

    it('honours an explicit environment', () => {
        expect(
            planFirstDeployment({
                serviceId: 'svc-3',
                providerId: 'gitlab',
                environment: 'staging',
                providerConfig: { repositoryUrl: 'https://gitlab.com/a/b' },
            })?.environment
        ).toBe('staging')
    })
})

describe('deployNotStartedCopy', () => {
    it('names the service and never claims a running deployment', () => {
        const copy = deployNotStartedCopy('api')
        expect(copy.title).toContain('deployment did not start')
        expect(copy.description).toContain('“api” exists')
        expect(copy.description).not.toContain('deployed')
    })

    it('stays truthful when the name is unknown', () => {
        expect(deployNotStartedCopy(null).description).toContain(
            'The service exists'
        )
    })
})
