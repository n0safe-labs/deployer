'use client'

import { Trash2 } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'

import { DecisionDialog } from '@/components/forms'
import { useDeleteSelf } from '@/domains/user/hooks'

const CONFIRMATION = 'delete my account'

/**
 * Delete your own account (`AUTH-032`).
 *
 * Two deliberate frictions: the exact phrase (so a mis-click cannot do it) and the server's passkey step-up (so a
 * walked-away tab cannot). The last super admin is refused server-side — deleting the only account able to grant roles
 * back is a lockout, not a lifecycle action.
 */
export function DangerZoneCard() {
    const [open, setOpen] = useState(false)
    const deleteSelf = useDeleteSelf()

    const remove = async () => {
        await deleteSelf.mutateAsync({})
        setOpen(false)
    }

    return (
        <Card className="border-destructive/40">
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <Trash2 aria-hidden className="size-4" />
                    Delete your account
                </CardTitle>
                <CardDescription>
                    The account, its sessions and its API keys are removed
                    immediately and permanently. This cannot be undone.
                </CardDescription>
            </CardHeader>
            <CardContent>
                <Button
                    variant="destructive"
                    onClick={() => {
                        setOpen(true)
                    }}
                >
                    Delete my account
                </Button>
                <DecisionDialog
                    open={open}
                    onOpenChange={setOpen}
                    level="typed"
                    typedValue={CONFIRMATION}
                    title="Delete your account?"
                    objectName="your account"
                    consequence="you will be signed out everywhere, and the account, its sessions and its API keys are removed permanently. A passkey verification in the last five minutes is required."
                    confirmLabel="Delete permanently"
                    cancelLabel="Keep my account"
                    pending={deleteSelf.isPending}
                    onConfirm={async () => {
                        await remove()
                    }}
                />
            </CardContent>
        </Card>
    )
}
