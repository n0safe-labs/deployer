'use client'

import { KeyRound } from 'lucide-react'
import { useState } from 'react'

import { useAccount } from '@/domains/settings/hooks'

import { StepUpNotice } from '../../_components/step-up-notice'

import { Button, Panel, ReadError, SkeletonRows } from '@deployer/ui/dashboard'

import { PasswordSheet } from './password-sheet'
import { TwoFactorPanel } from './two-factor-panel'

/** How you prove it is you: the passkey check, the password and the second factor. */
export function SecurityPanel() {
    const query = useAccount()
    const [passwordOpen, setPasswordOpen] = useState(false)

    return (
        <Panel
            title="Sign-in security"
            description="The password, the second factor, and the passkey check that unlocks critical actions."
            padded
        >
            <div className="space-y-6">
                {query.isPending ? (
                    <SkeletonRows rows={1} />
                ) : query.isError && !query.data ? (
                    <ReadError
                        what="the passkey check"
                        onRetry={() => void query.refetch()}
                    />
                ) : (
                    <StepUpNotice
                        stepUp={query.data?.stepUp ?? null}
                        action="critical actions"
                    />
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <p className="font-medium">Password</p>
                        <p className="text-muted-foreground">
                            Change the password you sign in with.
                        </p>
                    </div>
                    <Button
                        size="sm"
                        iconStart={<KeyRound aria-hidden className="size-4" />}
                        onClick={() => {
                            setPasswordOpen(true)
                        }}
                    >
                        Change password
                    </Button>
                </div>

                <TwoFactorPanel />

                <PasswordSheet
                    open={passwordOpen}
                    onOpenChange={setPasswordOpen}
                />
            </div>
        </Panel>
    )
}
