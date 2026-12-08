'use client'

import { RefreshCw } from 'lucide-react'
import { useState } from 'react'

import {
    Button,
    ConfirmDialog,
    Dialog,
    DialogContent,
    EmptyState,
    PageFrame,
    PageHeader,
    Spinner,
} from '@deployer/ui/dashboard'

import { SourceGate } from '@/app/(app)/settings/_components/source-gate'
import { StepUpNotice } from '@/app/(app)/settings/_components/step-up-notice'
import {
    useRetirePlatformSecret,
    useRotatePlatformSecret,
    useSecrets,
    useStepUp,
    useStoredSecrets,
} from '@/domains/settings/hooks'

import { retireBlock, retireBlockText } from './retire-model'
import { SecretPanel } from './secret-panel'

/**
 * Settings → Secrets: which node holds each platform secret, by fingerprint, which nodes are
 * behind, and rotating or retiring a generation.
 *
 * A value is never shown. Fleet checks the capability and the passkey proof on every rotation
 * and retirement; this page shows what is needed and never claims to be the gate.
 *
 * The route file `app/(app)/settings/secrets/page.tsx` only re-exports this component (see the
 * report: the authoring sandbox could not write under a directory named `secrets`).
 */
export default function SecretsPage() {
    const query = useSecrets()
    const stepUp = useStepUp()
    const rotate = useRotatePlatformSecret()
    const retire = useRetirePlatformSecret()
    const [rotating, setRotating] = useState(false)
    const [retiring, setRetiring] = useState<number | null>(null)

    const data = query.data
    const stored = useStoredSecrets(retiring !== null)
    const block =
        retiring === null
            ? null
            : retireBlock(retiring, {
                  pending: stored.isPending || stored.isFetching,
                  failed: stored.isError,
                  data: stored.data,
              })

    const inventoryFailed =
        (query.isError && !data) ||
        (data?.notChecked.includes('inventory') ?? false)
    const inventoryDenied = data?.denied.includes('inventory') ?? false
    const hasPlatform =
        data?.secrets.some((secret) => secret.id === 'platform') ?? false
    const canAct = !query.isPending && !inventoryFailed && !inventoryDenied

    const stepUpNotice = stepUp.isPending ? null : (
        <StepUpNotice
            stepUp={stepUp.data ?? null}
            action="rotating or retiring a secret"
        />
    )

    return (
        <PageFrame>
            <PageHeader
                title="Secrets"
                description="Where each secret is held across the fleet, by fingerprint. A value is never shown here."
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={() => void query.refetch()}
                        >
                            <RefreshCw aria-hidden className="size-4" />
                            Refresh
                        </Button>
                        {canAct && hasPlatform ? (
                            <Button
                                variant="primary"
                                iconStart={
                                    <RefreshCw aria-hidden className="size-4" />
                                }
                                onClick={() => {
                                    setRotating(true)
                                }}
                            >
                                Rotate platform secret
                            </Button>
                        ) : null}
                    </>
                }
            />

            {canAct ? stepUpNotice : null}

            <SourceGate
                what="the platform secrets"
                pending={query.isPending}
                failed={inventoryFailed}
                denied={inventoryDenied}
                onRetry={() => void query.refetch()}
            >
                {data?.secrets.length === 0 ? (
                    <EmptyState
                        title="No secrets reported"
                        hint="Fleet reported no secret to compare across nodes. Each node creates its secrets on first boot; open Fleet to see whether the node has joined."
                    />
                ) : (
                    <div className="flex flex-col gap-6">
                        {data?.secrets.map((secret) => (
                            <SecretPanel
                                key={secret.id}
                                secret={secret}
                                onRetire={
                                    secret.id === 'platform'
                                        ? setRetiring
                                        : null
                                }
                            />
                        ))}
                    </div>
                )}
            </SourceGate>

            <ConfirmDialog
                open={rotating}
                onOpenChange={setRotating}
                title="Rotate the platform secret?"
                consequence="A new generation becomes current and every node takes it in on its next round. The current one stays accepted, so nothing is cut off. Better Auth picks it up at its next restart."
                confirmLabel="Rotate platform secret"
                destructive={false}
                pending={rotate.pending}
                onConfirm={() => rotate.mutateAsync({})}
            >
                {stepUpNotice}
            </ConfirmDialog>

            <ConfirmDialog
                open={retiring !== null && block === null}
                onOpenChange={(open) => {
                    if (!open) setRetiring(null)
                }}
                title={`Retire generation ${String(retiring ?? '')}?`}
                consequence="Values sealed under this generation, and sessions and claims signed with it, stop being accepted on every node. Fleet refuses unless every reachable node already holds the current generation."
                confirmLabel="Retire generation"
                pending={retire.pending}
                onConfirm={() =>
                    retiring === null
                        ? undefined
                        : retire.mutateAsync({ generation: retiring })
                }
            >
                {stepUpNotice}
            </ConfirmDialog>

            <Dialog
                open={retiring !== null && block !== null}
                onOpenChange={(open) => {
                    if (!open) setRetiring(null)
                }}
            >
                <DialogContent
                    title={`Generation ${String(retiring ?? '')} cannot be retired yet`}
                    footer={
                        <Button
                            onClick={() => {
                                setRetiring(null)
                            }}
                        >
                            Close
                        </Button>
                    }
                >
                    <p className="flex items-start gap-2">
                        {block?.kind === 'counting' ? (
                            <Spinner label="Counting" />
                        ) : null}
                        <span>
                            {block && retiring !== null
                                ? retireBlockText(block, retiring)
                                : ''}
                        </span>
                    </p>
                </DialogContent>
            </Dialog>
        </PageFrame>
    )
}
