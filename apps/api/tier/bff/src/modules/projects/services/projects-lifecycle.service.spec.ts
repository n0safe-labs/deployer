import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'

import { ProjectsReadService } from './projects-read.service'
import { ProjectsWriteService } from './projects-write.service'

const PROJECT_ID = '00000000-0000-4000-8000-000000000001'
const INVITATION_ID = '00000000-0000-4000-8000-000000000002'
const TRANSFER_ID = '00000000-0000-4000-8000-000000000003'
const TOKEN = '0123456789abcdefghijklmnopqrstuv'

/**
 * E02 lifecycle forwarding: the BFF adds no rule of its own. Each case pins
 * that the BFF's `projectId` becomes the project service's `id`, the token /
 * transfer ids pass through untouched, and the owner's answer comes back.
 */
function makeService() {
    const issued = { invitation: { id: INVITATION_ID }, token: TOKEN }
    const collaborators = [{ id: 'c1', userId: 'u2' }]
    const archived = { project: { id: PROJECT_ID }, stops: ['schedules'] }
    const restored = { id: PROJECT_ID, name: 'demo' }

    const getCollaborators = vi.fn(() => Effect.succeed({ collaborators }))
    const inviteCollaborator = vi.fn(() => Effect.succeed(issued))
    const listInvitations = vi.fn(() =>
        Effect.succeed({ invitations: [{ id: INVITATION_ID }] })
    )
    const revokeInvitation = vi.fn(() =>
        Effect.succeed({ success: true as const, message: 'revoked' })
    )
    const previewInvitation = vi.fn(() =>
        Effect.succeed({ projectName: 'demo', valid: true })
    )
    const acceptInvitation = vi.fn(() =>
        Effect.succeed({ projectId: PROJECT_ID, role: 'member' })
    )
    const transferPreview = vi.fn(() =>
        Effect.succeed({ projectId: PROJECT_ID, canTransfer: true })
    )
    const transferOwnership = vi.fn(() =>
        Effect.succeed({ id: TRANSFER_ID, status: 'pending' })
    )
    const getTransferOffer = vi.fn(() =>
        Effect.succeed({ offer: { id: TRANSFER_ID } })
    )
    const acceptTransfer = vi.fn(() =>
        Effect.succeed({ projectId: PROJECT_ID, ownerId: 'u2' })
    )
    const declineTransfer = vi.fn(() =>
        Effect.succeed({ success: true as const, message: 'declined' })
    )
    const cancelTransfer = vi.fn(() =>
        Effect.succeed({ success: true as const, message: 'cancelled' })
    )
    const archiveProject = vi.fn(() => Effect.succeed(archived))
    const restoreProject = vi.fn(() => Effect.succeed(restored))

    const effect = {
        project: {
            getCollaborators,
            inviteCollaborator,
            listInvitations,
            revokeInvitation,
            previewInvitation,
            acceptInvitation,
            transferPreview,
            transferOwnership,
            getTransferOffer,
            acceptTransfer,
            declineTransfer,
            cancelTransfer,
            archiveProject,
            restoreProject,
        },
    }
    const port = { effect } as unknown as ProjectReadsPort['Service']

    return {
        reads: provideTo(
            new ProjectsReadService.live(),
            (program) =>
                program.pipe(
                    Effect.provideService(ProjectReadsPort, port)
                ) as Effect.Effect<unknown, unknown>
        ),
        writes: provideTo(
            new ProjectsWriteService.live(),
            (program) =>
                program.pipe(
                    Effect.provideService(ProjectReadsPort, port)
                ) as Effect.Effect<unknown, unknown>
        ),
        getCollaborators,
        inviteCollaborator,
        listInvitations,
        revokeInvitation,
        previewInvitation,
        acceptInvitation,
        transferPreview,
        transferOwnership,
        getTransferOffer,
        acceptTransfer,
        declineTransfer,
        cancelTransfer,
        archiveProject,
        restoreProject,
        issued,
        archived,
        restored,
    }
}

describe('ProjectsReadService.listMembers (E02)', () => {
    it('forwards the project id as `id` and renames collaborators to members', async () => {
        const { reads, getCollaborators } = makeService()

        const answer = await Effect.runPromise(reads.listMembers(PROJECT_ID))

        expect(getCollaborators).toHaveBeenCalledWith({
            params: { id: PROJECT_ID },
        })
        expect(answer).toEqual({ members: [{ id: 'c1', userId: 'u2' }] })
    })
})

describe('ProjectsWriteService lifecycle (E02)', () => {
    it('mints an invitation and returns the issued token exactly once', async () => {
        const { writes, inviteCollaborator, issued } = makeService()

        const answer = await Effect.runPromise(
            writes.createInvitation(PROJECT_ID, {
                email: 'teammate@example.com',
                role: 'maintainer',
            })
        )

        expect(inviteCollaborator).toHaveBeenCalledWith({
            params: { id: PROJECT_ID },
            body: { email: 'teammate@example.com', role: 'maintainer' },
        })
        expect(answer).toEqual(issued)
    })

    it('lists and revokes invitations by project and invitation id', async () => {
        const { writes, listInvitations, revokeInvitation } = makeService()

        await Effect.runPromise(writes.listInvitations(PROJECT_ID))
        expect(listInvitations).toHaveBeenCalledWith({
            params: { id: PROJECT_ID },
        })

        const answer = await Effect.runPromise(
            writes.revokeInvitation(PROJECT_ID, INVITATION_ID)
        )
        expect(revokeInvitation).toHaveBeenCalledWith({
            params: { id: PROJECT_ID, invitationId: INVITATION_ID },
        })
        expect(answer).toEqual({ success: true, message: 'revoked' })
    })

    it('previews by token alone and accepts by token', async () => {
        const { writes, previewInvitation, acceptInvitation } = makeService()

        await Effect.runPromise(writes.previewInvitation(TOKEN))
        expect(previewInvitation).toHaveBeenCalledWith({
            params: { token: TOKEN },
        })

        await Effect.runPromise(writes.acceptInvitation(TOKEN))
        expect(acceptInvitation).toHaveBeenCalledWith({
            params: { token: TOKEN },
        })
    })

    it('previews a transfer by query and offers with userId and optional note', async () => {
        const { writes, transferPreview, transferOwnership } = makeService()

        await Effect.runPromise(writes.previewTransfer(PROJECT_ID, 'u2'))
        expect(transferPreview).toHaveBeenCalledWith({
            params: { id: PROJECT_ID },
            query: { userId: 'u2' },
        })

        await Effect.runPromise(
            writes.createTransferOffer(PROJECT_ID, {
                userId: 'u2',
                note: 'handover',
            })
        )
        expect(transferOwnership).toHaveBeenCalledWith({
            params: { id: PROJECT_ID },
            body: { userId: 'u2', note: 'handover' },
        })

        await Effect.runPromise(
            writes.createTransferOffer(PROJECT_ID, { userId: 'u2' })
        )
        expect(transferOwnership).toHaveBeenLastCalledWith({
            params: { id: PROJECT_ID },
            body: { userId: 'u2' },
        })
    })

    it('reads, accepts, declines and cancels transfer offers', async () => {
        const {
            writes,
            getTransferOffer,
            acceptTransfer,
            declineTransfer,
            cancelTransfer,
        } = makeService()

        await Effect.runPromise(writes.getTransferOffer(PROJECT_ID))
        expect(getTransferOffer).toHaveBeenCalledWith({
            params: { id: PROJECT_ID },
        })

        await Effect.runPromise(writes.acceptTransfer(TRANSFER_ID))
        expect(acceptTransfer).toHaveBeenCalledWith({
            params: { transferId: TRANSFER_ID },
        })

        await Effect.runPromise(writes.declineTransfer(TRANSFER_ID))
        expect(declineTransfer).toHaveBeenCalledWith({
            params: { transferId: TRANSFER_ID },
        })

        await Effect.runPromise(writes.cancelTransfer(PROJECT_ID))
        expect(cancelTransfer).toHaveBeenCalledWith({
            params: { id: PROJECT_ID },
        })
    })

    it('archives and restores, returning the owner answers', async () => {
        const { writes, archiveProject, restoreProject, archived, restored } =
            makeService()

        expect(
            await Effect.runPromise(writes.archiveProject(PROJECT_ID))
        ).toEqual(archived)
        expect(archiveProject).toHaveBeenCalledWith({
            params: { id: PROJECT_ID },
        })

        expect(
            await Effect.runPromise(writes.restoreProject(PROJECT_ID))
        ).toEqual(restored)
        expect(restoreProject).toHaveBeenCalledWith({
            params: { id: PROJECT_ID },
        })
    })
})
