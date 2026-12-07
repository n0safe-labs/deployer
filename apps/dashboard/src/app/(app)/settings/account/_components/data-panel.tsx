'use client'

import { Download } from 'lucide-react'
import { useState } from 'react'

import {
    Button,
    ConfirmDialog,
    InlineAlert,
    Panel,
    SkeletonRows,
    errorMessage,
} from '@deployer/ui/dashboard'

import {
    useAccount,
    useDeleteAccount,
    useExportAccount,
} from '@/domains/settings/hooks'

import { StepUpNotice } from '../../_components/step-up-notice'

const PHRASE = 'delete my account'

/** Download what the platform holds about you, or delete the account. */
export function DataPanel() {
    const query = useAccount()
    const exporter = useExportAccount()
    const remove = useDeleteAccount()
    const [confirming, setConfirming] = useState(false)

    const stepUp = query.data?.stepUp ?? null
    const unlocked = stepUp?.critical === true

    return (
        <>
            <Panel
                title="Your data"
                description="The profile, the sessions you are signed in on, and the API keys you made, by name and date and never by secret."
                padded
            >
                <Button
                    iconStart={<Download aria-hidden className="size-4" />}
                    loading={exporter.pending}
                    onClick={() => {
                        exporter.mutate()
                    }}
                >
                    Download your data
                </Button>
            </Panel>

            <Panel
                title="Delete your account"
                description="Your account, its sessions and its API keys are removed at once. This cannot be undone."
                padded
            >
                <div className="space-y-4">
                    {query.isPending ? (
                        <SkeletonRows rows={1} />
                    ) : (
                        <StepUpNotice
                            stepUp={stepUp}
                            action="deleting your account"
                        />
                    )}
                    <div className="flex flex-wrap items-center gap-3">
                        <Button
                            variant="danger"
                            disabled={!unlocked}
                            onClick={() => {
                                setConfirming(true)
                            }}
                        >
                            Delete your account
                        </Button>
                        {!unlocked ? (
                            <span className="text-muted-foreground">
                                Verify with a passkey first.
                            </span>
                        ) : null}
                    </div>
                    {remove.error ? (
                        <InlineAlert tone="danger" title="Account not deleted">
                            {errorMessage(remove.error)} If you are the last
                            platform super admin, hand the role to someone else
                            first.
                        </InlineAlert>
                    ) : null}
                </div>
            </Panel>

            <ConfirmDialog
                open={confirming}
                onOpenChange={setConfirming}
                title="Delete your account?"
                consequence="You are signed out everywhere, and the account, its sessions and its API keys are removed for good."
                confirmLabel="Delete your account"
                confirmPhrase={PHRASE}
                pending={remove.pending}
                onConfirm={() => remove.mutateAsync({})}
            />
        </>
    )
}
