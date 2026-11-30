import { describe, expect, it } from 'vitest'

import { auditActor } from '../audit-actor'

const row = (
    actorId: string | null,
    detail: Record<string, unknown> = {}
): Parameters<typeof auditActor>[0] => ({ actorId, detail })

const USER_ID = '7f1c2f8e-9a4b-4c3d-8e2f-1a2b3c4d5e6f'
const NODE_ID = 'node-0c9a1b7e-2d4f-4a6b-9c8d-5e6f7a8b9c0d'

describe('auditActor', () => {
    it('classifies a UUID actor as a user', () => {
        expect(auditActor(row(USER_ID))).toEqual({
            kind: 'user',
            id: USER_ID,
            nodeId: null,
        })
    })

    it('classifies a node id as a mesh member and keeps the node', () => {
        expect(auditActor(row(NODE_ID))).toEqual({
            kind: 'mesh-member',
            id: NODE_ID,
            nodeId: NODE_ID,
        })
    })

    it('classifies a named system component as system', () => {
        expect(auditActor(row('github-push')).kind).toBe('system')
        expect(auditActor(row('scheduler')).kind).toBe('system')
    })

    it('reads an explicit actor kind and node from the detail', () => {
        expect(
            auditActor(
                row('member-1', { actorKind: 'mesh-member', nodeId: 'node-7' })
            )
        ).toEqual({ kind: 'mesh-member', id: 'member-1', nodeId: 'node-7' })

        expect(auditActor(row(USER_ID, { actorType: 'system' })).kind).toBe(
            'system'
        )
    })

    it('keeps a member id distinct from the node it came through', () => {
        expect(auditActor(row('member-1'))).toEqual({
            kind: 'mesh-member',
            id: 'member-1',
            nodeId: null,
        })
        expect(auditActor(row('member-1', { memberId: 'member-1' })).kind).toBe(
            'mesh-member'
        )
    })

    it('has a distinct empty actor for an unauthenticated event', () => {
        expect(auditActor(row(null))).toEqual({
            kind: 'none',
            id: null,
            nodeId: null,
        })
    })
})
