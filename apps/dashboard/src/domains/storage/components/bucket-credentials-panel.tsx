'use client'

import { KeyRound, RefreshCw } from 'lucide-react'
import { useState } from 'react'

import type { StorageCredentialView } from '@deployer/bff-contracts/modules/storage'
import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    InlineAlert,
    Panel,
    ReadError,
    SkeletonCard,
    StatusMark,
    Time,
    errorMessage,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import {
    useBucketCredentials,
    useRevokeBucketCredential,
    useRotateBucketCredential,
} from '../hooks'
import {
    backendRevocationLabel,
    credentialOriginLabel,
    credentialStatus,
    isObjectStorageUnavailable,
} from '../model'

/**
 * The credential ledger.
 *
 * A view carries the access key id and its state, never the secret. Rotation
 * goes through the runtime's real MinIO STS mint (or its operator-managed
 * external-S3 refusal); revoking an old id is recorded here and the panel says
 * exactly that, because MinIO/STS has no per-key revoke.
 */
export function BucketCredentialsPanel({ bucketId }: { bucketId: string }) {
    const query = useBucketCredentials(bucketId)
    const rotate = useRotateBucketCredential(bucketId)
    const revoke = useRevokeBucketCredential(bucketId)
    const [confirmRotate, setConfirmRotate] = useState(false)
    const [revokeTarget, setRevokeTarget] =
        useState<StorageCredentialView | null>(null)

    const columns: DataTableColumn<StorageCredentialView>[] = [
        {
            id: 'accessKeyId',
            header: 'Access key id',
            primary: true,
            cell: (credential) => (
                <span className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm">
                        {credential.accessKeyId}
                    </span>
                    {credential.isCurrent ? <Badge>Live</Badge> : null}
                </span>
            ),
        },
        {
            id: 'status',
            header: 'State',
            cell: (credential) => (
                <StatusMark {...credentialStatus(credential.status)} />
            ),
        },
        {
            id: 'origin',
            header: 'Origin',
            hideBelow: 'md',
            cell: (credential) => credentialOriginLabel(credential.origin),
        },
        {
            id: 'issuedAt',
            header: 'Issued',
            hideBelow: 'md',
            cell: (credential) => <Time value={credential.issuedAt} />,
        },
        {
            id: 'expiresAt',
            header: 'Expires',
            hideBelow: 'lg',
            cell: (credential) =>
                credential.expiresAt === null ? (
                    <span className="text-muted-foreground">
                        Issuer-managed
                    </span>
                ) : (
                    <Time value={credential.expiresAt} />
                ),
        },
        {
            id: 'backendRevocation',
            header: 'Revocation',
            hideBelow: 'lg',
            cell: (credential) =>
                backendRevocationLabel(credential.backendRevocation),
        },
    ]

    return (
        <Panel
            title="Credentials"
            description="The bucket's live access key and the rotation history. The secret access key is sealed at rest and is never returned by any read."
            padded
            actions={
                <Button
                    variant="primary"
                    size="sm"
                    loading={rotate.pending}
                    onClick={() => {
                        setConfirmRotate(true)
                    }}
                >
                    <RefreshCw aria-hidden />
                    Rotate credential
                </Button>
            }
        >
            {query.isPending ? <SkeletonCard lines={4} /> : null}

            {query.data === undefined && !query.isPending ? (
                <ReadError
                    what="the credential ledger"
                    onRetry={() => {
                        void query.refetch()
                    }}
                />
            ) : null}

            {query.data !== undefined ? (
                <div className="space-y-4">
                    <DataTable
                        caption="Bucket credentials"
                        rows={query.data.data}
                        getRowId={(credential) => credential.id}
                        columns={columns}
                        pending={query.isFetching}
                        empty={
                            <EmptyState
                                icon={KeyRound}
                                title="No credential ledger yet"
                                hint="Rotate the bucket credential to record its first key. The bucket's live key is shown on the overview tab."
                            />
                        }
                        rowActions={(credential) => [
                            {
                                label: credential.isCurrent
                                    ? 'Rotate to replace the live key'
                                    : 'Record as revoked…',
                                tone: 'danger' as const,
                                disabled:
                                    credential.isCurrent ||
                                    credential.status !== 'active',
                                onSelect: () => {
                                    setRevokeTarget(credential)
                                },
                            },
                        ]}
                        rowActionsLabel={(credential) =>
                            `Actions for ${credential.accessKeyId}`
                        }
                        maxHeight="none"
                    />
                </div>
            ) : null}

            {rotate.data !== undefined && rotate.data.notes.length > 0 ? (
                <div className="mt-4">
                    <InlineAlert tone="info" title="What the rotation did">
                        <ul className="list-disc space-y-1 pl-5">
                            {rotate.data.notes.map((note) => (
                                <li key={note}>{note}</li>
                            ))}
                        </ul>
                    </InlineAlert>
                </div>
            ) : null}

            {rotate.error !== null && rotate.error !== undefined ? (
                <div className="mt-4">
                    <InlineAlert
                        tone="danger"
                        title={
                            isObjectStorageUnavailable(rotate.error)
                                ? 'Credential rotation is not available'
                                : 'Could not rotate the credential'
                        }
                    >
                        {errorMessage(rotate.error)}
                    </InlineAlert>
                </div>
            ) : null}

            {revoke.error !== null && revoke.error !== undefined ? (
                <div className="mt-4">
                    <InlineAlert
                        tone="danger"
                        title="Could not record the revocation"
                    >
                        {errorMessage(revoke.error)}
                    </InlineAlert>
                </div>
            ) : null}

            <ConfirmDialog
                open={confirmRotate}
                onOpenChange={setConfirmRotate}
                title="Rotate the bucket credential?"
                consequence="The runtime mints a new MinIO STS credential and records it as the bucket's live key. The previous access key id stops being handed out; MinIO temporary credentials expire on their own. An external-S3 bucket refuses rotation because its key is operator-managed."
                confirmLabel="Rotate credential"
                pending={rotate.pending}
                onConfirm={async () => {
                    await rotate.mutateAsync({})
                    setConfirmRotate(false)
                }}
            />

            <ConfirmDialog
                open={revokeTarget !== null}
                onOpenChange={(open) => {
                    if (!open) setRevokeTarget(null)
                }}
                title={`Record ${revokeTarget?.accessKeyId ?? ''} as revoked?`}
                consequence="The platform records this access key id as revoked and stops handing it out. It does not call a per-key revoke: MinIO/STS credentials expire by themselves, and an operator-IAM key must be removed in the operator account."
                confirmLabel="Record as revoked"
                destructive
                pending={revoke.pending}
                onConfirm={async () => {
                    if (revokeTarget === null) return
                    await revoke.mutateAsync(revokeTarget.accessKeyId)
                    setRevokeTarget(null)
                }}
            />
        </Panel>
    )
}
