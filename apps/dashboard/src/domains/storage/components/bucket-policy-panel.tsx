'use client'

import { ShieldCheck, Trash2 } from 'lucide-react'
import { useState } from 'react'

import type {
    StoragePolicyPutInput,
    StoragePolicyView,
    StoragePolicyVisibility,
} from '@deployer/bff-contracts/modules/storage'
import {
    Button,
    ConfirmDialog,
    Field,
    InlineAlert,
    KeyValueList,
    Panel,
    ReadError,
    Select,
    SkeletonCard,
    StatusMark,
    Textarea,
    Time,
    errorMessage,
} from '@deployer/ui/dashboard'

import {
    useBucketPolicy,
    useDeleteBucketPolicy,
    usePutBucketPolicy,
} from '../hooks'
import {
    isObjectStorageUnavailable,
    parsePolicyDocument,
    policyDocumentText,
    policyStatus,
    visibilityLabel,
} from '../model'

/**
 * The bucket's access rule.
 *
 * The document shown is the one the runtime recorded after the backend
 * answered; the editor never claims a save before that. `public-read` with an
 * empty document is the standard `s3:GetObject` allow (prefix-aware), while
 * `private` with an empty document removes the bucket policy and returns the
 * backend default.
 */
export function BucketPolicyPanel({ bucketId }: { bucketId: string }) {
    const query = useBucketPolicy(bucketId)
    const put = usePutBucketPolicy(bucketId)
    const remove = useDeleteBucketPolicy(bucketId)

    if (query.isPending) {
        return (
            <Panel title="Access policy" padded>
                <SkeletonCard lines={4} />
            </Panel>
        )
    }

    if (query.data === undefined) {
        return (
            <Panel title="Access policy" padded>
                <ReadError
                    what="this bucket policy"
                    onRetry={() => {
                        void query.refetch()
                    }}
                />
            </Panel>
        )
    }

    const policy = query.data.policy
    return (
        <PolicyEditor
            key={`${String(policy?.version ?? 0)}:${policy?.status ?? 'none'}`}
            policy={policy}
            put={put}
            remove={remove}
        />
    )
}

function PolicyEditor({
    policy,
    put,
    remove,
}: {
    policy: StoragePolicyView | null
    put: ReturnType<typeof usePutBucketPolicy>
    remove: ReturnType<typeof useDeleteBucketPolicy>
}) {
    const [visibility, setVisibility] = useState<StoragePolicyVisibility>(
        policy?.visibility ?? 'private'
    )
    const [text, setText] = useState(() =>
        policyDocumentText(policy?.policy ?? null)
    )
    const [localError, setLocalError] = useState<string | null>(null)
    const [confirmRemove, setConfirmRemove] = useState(false)

    function save(): void {
        const parsed = parsePolicyDocument(text)
        if (!parsed.ok) {
            setLocalError(parsed.reason)
            return
        }
        setLocalError(null)
        const body: StoragePolicyPutInput = {
            visibility,
            policy: parsed.value,
        }
        put.mutate(body)
    }

    const putError = put.error
    return (
        <Panel
            title="Access policy"
            description="The runtime signs the real bucket policy and records it only after the object store accepts it. An empty document builds the standard public-read allow, or removes the policy when the bucket is private."
            padded
            actions={
                <>
                    <Button
                        variant="quiet"
                        size="sm"
                        loading={remove.pending}
                        disabled={policy === null}
                        onClick={() => {
                            setConfirmRemove(true)
                        }}
                    >
                        <Trash2 aria-hidden />
                        Remove policy
                    </Button>
                    <Button
                        variant="primary"
                        size="sm"
                        loading={put.pending}
                        onClick={save}
                    >
                        <ShieldCheck aria-hidden />
                        Save policy
                    </Button>
                </>
            }
        >
            <div className="space-y-5">
                {policy === null ? (
                    <InlineAlert tone="info" title="No recorded policy">
                        The bucket default applies: private, with no bucket
                        policy. Saving here creates the first recorded policy.
                    </InlineAlert>
                ) : (
                    <KeyValueList
                        items={[
                            {
                                label: 'State',
                                value: (
                                    <StatusMark
                                        {...policyStatus(policy.status)}
                                    />
                                ),
                            },
                            {
                                label: 'Visibility',
                                value: visibilityLabel(policy.visibility),
                            },
                            {
                                label: 'Version',
                                value: String(policy.version),
                            },
                            {
                                label: 'Applied',
                                value:
                                    policy.appliedAt === null ? (
                                        'Never applied'
                                    ) : (
                                        <Time value={policy.appliedAt} />
                                    ),
                            },
                            {
                                label: 'Applied by',
                                value: policy.appliedBy ?? 'Not recorded',
                            },
                        ]}
                    />
                )}

                {policy?.status === 'failed' && policy.lastError !== null ? (
                    <InlineAlert
                        tone="danger"
                        title="The last apply was refused"
                    >
                        {policy.lastError}
                    </InlineAlert>
                ) : null}

                {putError !== null &&
                putError !== undefined &&
                isObjectStorageUnavailable(putError) ? (
                    <InlineAlert
                        tone="warn"
                        title="Object storage is not configured"
                    >
                        The platform has no object-storage endpoint or root
                        credential. A policy cannot be applied until an operator
                        configures OBJECT_STORAGE_ENDPOINT and its credentials;
                        nothing was recorded.
                    </InlineAlert>
                ) : null}

                {putError !== null && putError !== undefined ? (
                    <InlineAlert
                        tone="danger"
                        title="Could not apply the policy"
                    >
                        {errorMessage(putError)}
                    </InlineAlert>
                ) : null}

                {remove.error !== null && remove.error !== undefined ? (
                    <InlineAlert
                        tone="danger"
                        title="Could not remove the policy"
                    >
                        {errorMessage(remove.error)}
                    </InlineAlert>
                ) : null}

                <Field
                    label="Visibility"
                    hint="Public read builds a GetObject allow for this bucket. Private means no bucket policy."
                >
                    <Select
                        value={visibility}
                        onValueChange={(value) => {
                            setVisibility(
                                value === 'public-read'
                                    ? 'public-read'
                                    : 'private'
                            )
                        }}
                        options={[
                            { value: 'private', label: 'Private' },
                            {
                                value: 'public-read',
                                label: 'Public read',
                                description:
                                    'Anyone may read objects in this bucket',
                            },
                        ]}
                    />
                </Field>

                <Field
                    label="Policy document"
                    hint="A raw IAM bucket policy as JSON. Leave it empty to let the platform build the standard document for the chosen visibility."
                    error={localError ?? undefined}
                >
                    <Textarea
                        value={text}
                        rows={12}
                        spellCheck={false}
                        className="font-mono text-xs"
                        placeholder={
                            '{\n  "Version": "2012-10-17",\n  "Statement": []\n}'
                        }
                        onChange={(event) => {
                            setText(event.target.value)
                            setLocalError(null)
                        }}
                    />
                </Field>
            </div>

            <ConfirmDialog
                open={confirmRemove}
                onOpenChange={setConfirmRemove}
                title="Remove the bucket policy?"
                consequence="The runtime sends the real DELETE to the object store. If the backend already has no policy, that answer counts as removed. The recorded row is kept as history and the bucket returns to the object store's private default."
                confirmLabel="Remove policy"
                destructive
                pending={remove.pending}
                onConfirm={async () => {
                    await remove.mutateAsync()
                    setConfirmRemove(false)
                }}
            />
        </Panel>
    )
}
