import { describe, expect, it } from 'vitest'

import { selectOrphans, toManagedResource } from './orphan-resource.policy'

describe('toManagedResource', () => {
    it('accepts only deployment-execution resources', () => {
        expect(
            toManagedResource({
                name: 'deployer-svc',
                labels: {
                    'deployer.managed': 'true',
                    'deployer.managed_reason': 'deployment_execution',
                    'deployer.deployment_id': 'dep-1',
                },
            })
        ).toEqual({ name: 'deployer-svc', deploymentId: 'dep-1' })
    })

    it('ignores compose stacks and unmanaged containers', () => {
        expect(
            toManagedResource({
                name: 'compose',
                labels: {
                    'deployer.managed': 'true',
                    'deployer.managed_reason': 'compose_stack',
                    'deployer.deployment_id': 'dep-1',
                },
            })
        ).toBeNull()
        expect(
            toManagedResource({
                name: 'other',
                labels: { 'deployer.managed': 'false' },
            })
        ).toBeNull()
    })

    it('ignores a managed resource with no deployment id', () => {
        expect(
            toManagedResource({
                name: 'x',
                labels: {
                    'deployer.managed': 'true',
                    'deployer.managed_reason': 'deployment_execution',
                },
            })
        ).toBeNull()
    })
})

describe('selectOrphans', () => {
    it('returns resources whose deployment row is gone', () => {
        const orphans = selectOrphans(
            [
                { name: 'a', deploymentId: 'known' },
                { name: 'b', deploymentId: 'gone' },
            ],
            ['known']
        )

        expect(orphans).toEqual([{ name: 'b', deploymentId: 'gone' }])
    })
})
