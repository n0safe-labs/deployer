'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

import type { OrganizationSummary } from '@deployer/bff-contracts/modules/organizations'
import { Button, ConfirmDialog, Panel } from '@deployer/ui/dashboard'

import { useRemoveOrganization } from '@/domains/organizations/hooks'
import { Organizations } from '@/routes'

/**
 * Deleting an organization is the one data-destroying act on this screen. The server refuses
 * while it still owns projects or services, so the consequence names that refusal instead of
 * pretending the click always succeeds.
 */
export function DeleteOrganizationPanel({
    organization,
}: {
    organization: OrganizationSummary
}) {
    const router = useRouter()
    const [open, setOpen] = useState(false)
    const remove = useRemoveOrganization(() => {
        router.replace(Organizations())
        router.refresh()
    })

    return (
        <Panel
            title="Danger zone"
            description="Deleting the organization removes its memberships and invitations. It cannot be undone."
        >
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
                <p className="text-muted-foreground max-w-prose">
                    The server refuses while the organization still owns
                    projects, services or databases. Move or delete them first.
                </p>
                <Button
                    variant="danger"
                    onClick={() => {
                        setOpen(true)
                    }}
                >
                    Delete organization
                </Button>
            </div>
            <ConfirmDialog
                open={open}
                onOpenChange={setOpen}
                title={`Delete ${organization.name}?`}
                consequence="Its memberships and invitations are removed together with the organization. Any project, service or database it still owns must be moved or deleted first, or the server refuses. This cannot be undone."
                confirmLabel="Delete organization"
                confirmPhrase={organization.name}
                pending={remove.pending}
                onConfirm={() =>
                    remove.mutateAsync({
                        params: { organizationId: organization.id },
                    })
                }
            />
        </Panel>
    )
}
