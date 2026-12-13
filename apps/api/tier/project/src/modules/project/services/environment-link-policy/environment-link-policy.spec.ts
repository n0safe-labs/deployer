import { describe, expect, it } from 'vitest'

import { checkEnvironmentDeployable } from './environment-link-policy'

const base = {
    environment: { name: 'production', isActive: true },
    link: { isEnabled: true },
    mode: 'manual' as const,
    autoDeployEnabled: true,
    serviceName: 'api',
}

describe('checkEnvironmentDeployable', () => {
    it('allows a linked, enabled service in an active environment', () => {
        expect(checkEnvironmentDeployable(base)).toBeNull()
    })

    it('blocks a paused environment', () => {
        expect(
            checkEnvironmentDeployable({
                ...base,
                environment: { name: 'production', isActive: false },
            })
        ).toMatchObject({ code: 'environment_paused' })
    })

    it('blocks a service with no membership row instead of deploying it', () => {
        expect(
            checkEnvironmentDeployable({ ...base, link: null })
        ).toMatchObject({
            code: 'service_not_linked',
        })
    })

    it('blocks a disabled link', () => {
        expect(
            checkEnvironmentDeployable({ ...base, link: { isEnabled: false } })
        ).toMatchObject({ code: 'link_disabled' })
    })

    it('gates only automatic triggers on autoDeployEnabled', () => {
        expect(
            checkEnvironmentDeployable({
                ...base,
                mode: 'auto',
                autoDeployEnabled: false,
            })
        ).toMatchObject({ code: 'auto_deploy_disabled' })
        expect(
            checkEnvironmentDeployable({ ...base, autoDeployEnabled: false })
        ).toBeNull()
    })
})
