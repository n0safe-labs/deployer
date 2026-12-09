import { describe, expect, it } from 'vitest'

import { releaseAuthority, type ReleaseProjectRole } from './authority'

describe('releaseAuthority', () => {
    it('lets an owner deploy, approve and break glass', () => {
        expect(releaseAuthority('owner')).toEqual({
            canDeploy: true,
            canApprove: true,
            canBreakGlass: true,
        })
    })

    it('lets a maintainer deploy and approve, but not break glass', () => {
        expect(releaseAuthority('maintainer')).toEqual({
            canDeploy: true,
            canApprove: true,
            canBreakGlass: false,
        })
    })

    it('lets a deployer deploy, but neither approve nor break glass', () => {
        expect(releaseAuthority('deployer')).toEqual({
            canDeploy: true,
            canApprove: false,
            canBreakGlass: false,
        })
    })

    it('gives a member no action', () => {
        expect(releaseAuthority('member')).toEqual({
            canDeploy: false,
            canApprove: false,
            canBreakGlass: false,
        })
    })

    it('fails closed when the role is unknown', () => {
        expect(releaseAuthority(null)).toEqual({
            canDeploy: false,
            canApprove: false,
            canBreakGlass: false,
        })
    })

    it('matches the runtime rule for every role', () => {
        const roles: readonly ReleaseProjectRole[] = [
            'owner',
            'maintainer',
            'deployer',
            'member',
        ]
        for (const role of roles) {
            const authority = releaseAuthority(role)
            expect(authority.canDeploy).toBe(role !== 'member')
            expect(authority.canApprove).toBe(
                role === 'owner' || role === 'maintainer'
            )
            expect(authority.canBreakGlass).toBe(role === 'owner')
        }
    })
})
