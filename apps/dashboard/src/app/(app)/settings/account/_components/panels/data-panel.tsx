'use client'

import { Download } from 'lucide-react'
import { useState } from 'react'

import {
    Button,
    Checkbox,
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
import { useNow } from '@/lib/state/use-now'

import { StepUpNotice } from '../../../_components/step-up-notice'

const PHRASE = 'delete my account'

function countWords(count: number, one: string, many: string): string {
    return `${String(count)} ${count === 1 ? one : many}`
}

/**
 * Download what the platform holds about you, or delete the account.
 *
 * A delete cascades through the rows this account owns, so the panel shows the
 * preflight counts and requires an explicit acknowledgement before the confirmation
 * phrase unlocks. The server enforces the same refusal; the UI cannot wave it through.
 */
export function DataPanel({ readOnly = false }: { readOnly?: boolean }) {
    const query = useAccount()
    const exporter = useExportAccount()
    const remove = useDeleteAccount()
    const [confirming, setConfirming] = useState(false)
    const [acknowledgedTotal, setAcknowledgedTotal] = useState<number | null>(
        null
    )

    const now = useNow()
    const stepUp = query.data?.stepUp ?? null
    const stepUpValid =
        stepUp?.critical === true &&
        (stepUp.expiresAt === null || Date.parse(stepUp.expiresAt) > now)
    const owned = query.data?.ownedResources ?? null
    const ownedTotal = owned?.total ?? 0
    const needsAcknowledgement = ownedTotal > 0
    const acknowledged =
        needsAcknowledgement && acknowledgedTotal === ownedTotal
    const ownedUnread =
        query.data?.notChecked.includes('ownedResources') ?? false
    const canDelete =
        !readOnly &&
        !ownedUnread &&
        stepUpValid &&
        (!needsAcknowledgement || acknowledged)
    const ackProblem = needsAcknowledgement && !acknowledged

    return (
        <>
            <Panel
                title="Your data"
                description="The profile, sessions, API keys, passkey names and kinds (never their keys), two-factor status, grants, organization/project/group memberships, notification preferences, push devices and a bounded recent slice of your audit history."
                padded
            >
                <Button
                    iconStart={<Download aria-hidden className="size-4" />}
                    loading={exporter.pending}
                    disabled={readOnly}
                    onClick={() => {
                        exporter.mutate()
                    }}
                >
                    Download your data
                </Button>
                {readOnly ? (
                    <p className="text-muted-foreground mt-3">
                        Export is disabled because this session is impersonating
                        another account and is read-only.
                    </p>
                ) : null}
            </Panel>

            <Panel
                title="Delete your account"
                description="Your account, sessions, API keys, passkeys and two-factor credentials are removed. Groups, projects, environments, variables and templates you own are deleted with the account. This cannot be undone."
                padded
            >
                <div className="space-y-4">
                    {query.isPending ? (
                        <SkeletonRows rows={1} />
                    ) : readOnly ? (
                        <p className="text-muted-foreground">
                            Deletion is disabled because this session is
                            impersonating another account and is read-only.
                        </p>
                    ) : ownedUnread ? (
                        <InlineAlert
                            tone="warn"
                            title="Owned resources could not be read"
                            action={
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => void query.refetch()}
                                >
                                    Try again
                                </Button>
                            }
                        >
                            Deletion stays disabled until the preflight answers,
                            because the account may own work the delete would
                            cascade away.
                        </InlineAlert>
                    ) : (
                        <StepUpNotice
                            stepUp={stepUp}
                            action="deleting your account"
                        />
                    )}

                    {owned === null ? null : (
                        <div className="space-y-2">
                            <p className="font-medium">
                                Resources this delete would remove
                            </p>
                            <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-sm">
                                <li>
                                    {countWords(
                                        owned.groups,
                                        'group',
                                        'groups'
                                    )}
                                </li>
                                <li>
                                    {countWords(
                                        owned.projects,
                                        'project',
                                        'projects'
                                    )}
                                </li>
                                <li>
                                    {countWords(
                                        owned.environments,
                                        'environment',
                                        'environments'
                                    )}
                                </li>
                                <li>
                                    {countWords(
                                        owned.environmentTemplates,
                                        'environment template',
                                        'environment templates'
                                    )}
                                </li>
                                <li>
                                    {countWords(
                                        owned.environmentVariables,
                                        'environment variable',
                                        'environment variables'
                                    )}
                                </li>
                                <li>
                                    {countWords(
                                        owned.variableTemplates,
                                        'variable template',
                                        'variable templates'
                                    )}
                                </li>
                            </ul>
                        </div>
                    )}

                    {needsAcknowledgement ? (
                        <Checkbox
                            checked={acknowledged}
                            onCheckedChange={(checked) => {
                                setAcknowledgedTotal(
                                    checked ? ownedTotal : null
                                )
                            }}
                            label={`I understand that deleting my account also deletes ${countWords(ownedTotal, 'owned resource', 'owned resources')} and cannot be undone.`}
                            description="Transfer the work to another account first if it should survive."
                        />
                    ) : null}

                    <div className="flex flex-wrap items-center gap-3">
                        <Button
                            variant="danger"
                            disabled={!canDelete}
                            onClick={() => {
                                setConfirming(true)
                            }}
                        >
                            Delete your account
                        </Button>
                        {ownedUnread ? (
                            <span className="text-muted-foreground">
                                Owned resources could not be read. Retry the
                                preflight before deleting.
                            </span>
                        ) : !stepUpValid && !readOnly ? (
                            <span className="text-muted-foreground">
                                Verify with a passkey first.
                            </span>
                        ) : ackProblem ? (
                            <span className="text-muted-foreground">
                                Acknowledge the owned resources first.
                            </span>
                        ) : null}
                    </div>
                    {remove.error ? (
                        <InlineAlert tone="danger" title="Account not deleted">
                            {errorMessage(remove.error)} If you are the last
                            platform super admin, hand the role to someone else
                            first. If the owned-resource counts changed, read
                            them again and acknowledge the new total.
                        </InlineAlert>
                    ) : null}
                </div>
            </Panel>

            <ConfirmDialog
                open={confirming}
                onOpenChange={setConfirming}
                title="Delete your account?"
                consequence={
                    ownedTotal === 0
                        ? 'You are signed out everywhere. The account, its sessions, API keys, passkeys and two-factor credentials are removed for good.'
                        : `You are signed out everywhere. The account and its credentials are removed, and ${countWords(ownedTotal, 'owned group, project, environment, variable or template', 'owned groups, projects, environments, variables and templates')} are deleted with it. This cannot be undone.`
                }
                confirmLabel="Delete your account"
                confirmPhrase={PHRASE}
                pending={remove.pending}
                onConfirm={() =>
                    remove.mutateAsync(
                        needsAcknowledgement
                            ? { acknowledgeOwnedResources: true }
                            : {}
                    )
                }
            />
        </>
    )
}
