import { describe, expect, it } from 'vitest'

import {
    FIRST_DEPLOY_ENVIRONMENT,
    deployNotStartedCopy,
    planFirstDeployment,
} from '../create-and-deploy'

describe('planFirstDeployment', () => {
    it('sends only the saved-service identity and environment', () => {
        // DEPLOY-110: the server resolves source/builder/runner from the service
        // row, so the web must not ship an inline source any more.
        expect(planFirstDeployment({ serviceId: 'svc-1' })).toEqual({
            serviceId: 'svc-1',
            environment: FIRST_DEPLOY_ENVIRONMENT,
        })
    })

    it('returns null when the create call returned no service id', () => {
        expect(planFirstDeployment({ serviceId: null })).toBeNull()
        expect(planFirstDeployment({})).toBeNull()
    })

    it('honours an explicit environment', () => {
        expect(
            planFirstDeployment({
                serviceId: 'svc-3',
                environment: 'staging',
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
