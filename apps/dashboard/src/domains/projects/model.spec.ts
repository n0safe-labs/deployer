import { describe, expect, it } from 'vitest'

import {
    ASSIGNABLE_ROLE_OPTIONS,
    capabilityChangeLines,
    permissionSummary,
    projectRoleLabel,
    stopsSummary,
} from './model'

describe('project lifecycle model', () => {
    it('offers only the assignable roles — never owner, which is transferred', () => {
        expect(ASSIGNABLE_ROLE_OPTIONS.map((option) => option.value)).toEqual([
            'member',
            'deployer',
            'maintainer',
        ])
        // The exact list above is the proof: `owner` is not among the values.
    })

    it('labels the project roles, including the read-only member grant', () => {
        expect(projectRoleLabel('owner')).toBe('Owner')
        expect(projectRoleLabel('maintainer')).toBe('Maintainer')
        expect(projectRoleLabel('deployer')).toBe('Deployer')
        expect(projectRoleLabel('member')).toBe('Member')
        expect(projectRoleLabel('viewer')).toBe('Viewer')
        expect(projectRoleLabel('custom-role')).toBe('custom-role')
    })

    it('summarizes permissions without inventing grants', () => {
        expect(permissionSummary(null)).toBe('Role defaults')
        expect(permissionSummary(undefined)).toBe('Role defaults')
        expect(permissionSummary({})).toBe(
            'No extra permissions beyond the role'
        )
        expect(permissionSummary({ canDeploy: false, canViewLogs: true })).toBe(
            'Can view logs'
        )
        expect(
            permissionSummary({
                canDeploy: true,
                canManageCollaborators: true,
            })
        ).toBe('Can deploy, Can manage collaborators')
    })

    it('phrases capability gains and losses for both sides of a transfer', () => {
        expect(capabilityChangeLines({ gains: [], loses: [] })).toEqual([])
        expect(
            capabilityChangeLines({
                gains: ['deploy'],
                loses: ['project-admin'],
            })
        ).toEqual(['Gains: deploy', 'Loses: project-admin'])
    })

    it('reports the archive effects verbatim, without claiming work stopped', () => {
        expect(stopsSummary([])).toBe('No archive effects were reported.')
        expect(
            stopsSummary([
                'New deploys are refused',
                'Running workloads are not stopped automatically',
            ])
        ).toBe(
            'New deploys are refused. Running workloads are not stopped automatically.'
        )
    })
})
