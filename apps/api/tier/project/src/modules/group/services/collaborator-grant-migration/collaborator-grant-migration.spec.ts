import { describe, expect, it } from 'vitest'

import {
    COLLABORATOR_BACKFILL_ACTOR,
    collaboratorRoleToGroupRole,
    grantKey,
    planCollaboratorGrantBackfill,
    planCollaboratorGrantRollback,
} from './collaborator-grant-migration'

const collaborator = (projectId: string, userId: string, role: string) => ({
    projectId,
    userId,
    role,
})

describe('project collaborator → group grant backfill (0108)', () => {
    it('maps the project ladder onto the group ladder', () => {
        expect(collaboratorRoleToGroupRole('maintainer')).toBe('maintainer')
        expect(collaboratorRoleToGroupRole('deployer')).toBe('developer')
        expect(collaboratorRoleToGroupRole('viewer')).toBe('viewer')
        expect(collaboratorRoleToGroupRole('owner')).toBeNull()
        expect(collaboratorRoleToGroupRole('admin')).toBeNull()
    })

    it('plans one grant per collaborator per project group', () => {
        const plan = planCollaboratorGrantBackfill({
            collaborators: [
                collaborator('p1', 'u1', 'deployer'),
                collaborator('p1', 'u2', 'viewer'),
            ],
            projectGroups: [
                { id: 'g1', projectId: 'p1' },
                { id: 'g2', projectId: 'p1' },
            ],
            existing: new Set(),
        })

        expect(plan.create).toHaveLength(4)
        expect(plan.create[0]).toMatchObject({
            groupId: 'g1',
            subjectType: 'user',
            subjectId: 'u1',
            role: 'developer',
            createdBy: COLLABORATOR_BACKFILL_ACTOR,
        })
        expect(plan.skipped).toBe(0)
    })

    it('is idempotent: a second plan creates nothing', () => {
        const first = planCollaboratorGrantBackfill({
            collaborators: [collaborator('p1', 'u1', 'deployer')],
            projectGroups: [{ id: 'g1', projectId: 'p1' }],
            existing: new Set(),
        })
        const applied = new Set(
            first.create.map((grant) =>
                grantKey(grant.groupId, grant.subjectType, grant.subjectId)
            )
        )
        const second = planCollaboratorGrantBackfill({
            collaborators: [collaborator('p1', 'u1', 'deployer')],
            projectGroups: [{ id: 'g1', projectId: 'p1' }],
            existing: applied,
        })

        expect(first.create).toHaveLength(1)
        expect(second.create).toEqual([])
        expect(second.skipped).toBe(1)
    })

    it('does not overwrite an explicit grant an operator wrote', () => {
        const plan = planCollaboratorGrantBackfill({
            collaborators: [collaborator('p1', 'u1', 'deployer')],
            projectGroups: [{ id: 'g1', projectId: 'p1' }],
            existing: new Set([grantKey('g1', 'user', 'u1')]),
        })

        expect(plan.create).toEqual([])
        expect(plan.skipped).toBe(1)
    })

    it('skips a collaborator with no backing group or an owner role', () => {
        const plan = planCollaboratorGrantBackfill({
            collaborators: [
                collaborator('missing', 'u1', 'viewer'),
                collaborator('p1', 'u2', 'owner'),
            ],
            projectGroups: [{ id: 'g1', projectId: 'p1' }],
            existing: new Set(),
        })

        expect(plan.create).toEqual([])
        expect(plan.skipped).toBe(2)
    })

    it('rolls back only the grants the copy created', () => {
        expect(
            planCollaboratorGrantRollback([
                { id: 'a', createdBy: COLLABORATOR_BACKFILL_ACTOR },
                { id: 'b', createdBy: 'operator' },
                { id: 'c', createdBy: COLLABORATOR_BACKFILL_ACTOR },
            ])
        ).toEqual(['a', 'c'])
    })
})
