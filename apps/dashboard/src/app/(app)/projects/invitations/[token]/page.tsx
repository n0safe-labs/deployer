'use client'

import { useParams } from 'next/navigation'

import { PageFrame, PageHeader } from '@deployer/ui/dashboard'

import { InvitationAcceptCard } from '@/domains/projects/components/invitation-accept-card'

/**
 * Where a project copy-link invitation lands (`/projects/invitations/{token}`).
 *
 * This page lives inside `(app)`, so an unauthenticated visitor is sent to
 * sign-in by the auth gate and returned here afterwards — the token stays in
 * the address throughout. The card reads the preview from the token, then
 * accepts as the signed-in holder and lands on the project.
 */
export default function ProjectInvitationPage() {
    const params = useParams<{ token: string }>()
    return (
        <PageFrame width="narrow">
            <PageHeader
                title="Project invitation"
                description="Accepting adds you to the project with the role on the invitation. If you are not signed in, you will be sent to sign in and returned here."
            />
            <InvitationAcceptCard token={params.token} />
        </PageFrame>
    )
}
