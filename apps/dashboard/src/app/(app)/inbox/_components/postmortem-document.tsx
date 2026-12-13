'use client'

import { Pencil } from 'lucide-react'
import { useState } from 'react'

import type { InboxPostmortem } from '@deployer/bff-contracts'
import {
    Button,
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    KeyValueList,
    MonoId,
    Panel,
    rules,
    StatusMark,
    Textarea,
    TextInput,
    Time,
    useFormState,
} from '@deployer/ui/dashboard'

import {
    useApprovePostmortem,
    usePublishPostmortem,
    useUpdatePostmortem,
} from './postmortem-hooks'
import {
    canApprove,
    canEdit,
    canPublish,
    canSendBack,
    canSubmitForReview,
    joinList,
    missingApprovalFields,
    postmortemStatusMark,
    splitList,
} from './postmortem-model'

const TITLE_MAX = 200
const LONG_MAX = 20_000
const MEDIUM_MAX = 10_000
const LIST_ITEM_MAX = 500

interface EditorValues {
    [key: string]: string
    title: string
    summary: string
    rootCause: string
    impact: string
    detection: string
    contributingFactors: string
    lessons: string
}

function editorValuesOf(document: InboxPostmortem): EditorValues {
    return {
        title: document.title,
        summary: document.summary,
        rootCause: document.rootCause,
        impact: document.impact,
        detection: document.detection,
        contributingFactors: joinList(document.contributingFactors),
        lessons: joinList(document.lessons),
    }
}

function Prose({ title, text }: { title: string; text: string }) {
    return (
        <section className="space-y-1">
            <h3 className="font-medium">{title}</h3>
            <p className="text-muted-foreground whitespace-pre-wrap">
                {text.trim() === '' ? 'Not written yet.' : text}
            </p>
        </section>
    )
}

function ListProse({
    title,
    items,
}: {
    title: string
    items: readonly string[]
}) {
    return (
        <section className="space-y-1">
            <h3 className="font-medium">{title}</h3>
            {items.length === 0 ? (
                <p className="text-muted-foreground">None recorded.</p>
            ) : (
                <ul className="text-muted-foreground list-disc space-y-1 pl-5">
                    {items.map((item) => (
                        <li key={item}>{item}</li>
                    ))}
                </ul>
            )}
        </section>
    )
}

/**
 * The document and its transitions.
 *
 * The buttons offered are derived from the stored status, and the approval button is
 * disabled (with the reason stated) until the summary and root cause exist. The API
 * refuses the same cases; this is what stops the screen from offering a click that
 * can only fail.
 */
export function PostmortemDocument({
    incidentId,
    document,
}: {
    incidentId: string
    document: InboxPostmortem
}) {
    const update = useUpdatePostmortem()
    const approve = useApprovePostmortem()
    const publish = usePublishPostmortem()
    const [editOpen, setEditOpen] = useState(false)
    const missing = missingApprovalFields(document)

    const form = useFormState({
        initial: editorValuesOf(document),
        rules: {
            title: [
                rules.maxLength(
                    TITLE_MAX,
                    `Keep the title under ${String(TITLE_MAX)} characters`
                ),
            ],
            summary: [
                rules.maxLength(
                    LONG_MAX,
                    `Keep the summary under ${String(LONG_MAX)} characters`
                ),
            ],
            rootCause: [
                rules.maxLength(
                    LONG_MAX,
                    `Keep the root cause under ${String(LONG_MAX)} characters`
                ),
            ],
            impact: [
                rules.maxLength(
                    MEDIUM_MAX,
                    `Keep the impact under ${String(MEDIUM_MAX)} characters`
                ),
            ],
            detection: [
                rules.maxLength(
                    MEDIUM_MAX,
                    `Keep the detection under ${String(MEDIUM_MAX)} characters`
                ),
            ],
        },
    })

    const openEditor = () => {
        form.reset(editorValuesOf(document))
        setEditOpen(true)
    }

    const moveTo = (status: 'draft' | 'in_review') => {
        update.mutate({
            incidentId,
            body: { status, expectedRowVersion: document.rowVersion },
        })
    }

    return (
        <>
            <Panel
                title="Postmortem"
                meta={<StatusMark {...postmortemStatusMark(document.status)} />}
                description="The incident's root cause, impact and the follow-ups the team committed to."
                actions={
                    canEdit(document.status) ? (
                        <Button variant="secondary" onClick={openEditor}>
                            <Pencil aria-hidden />
                            Edit document
                        </Button>
                    ) : undefined
                }
                padded
            >
                <div className="space-y-5">
                    {document.status === 'in_review' && missing.length > 0 ? (
                        <InlineAlert tone="warn" title="Approval is blocked">
                            Write {missing.join(' and ')} before approving. The
                            server refuses approval without them.
                        </InlineAlert>
                    ) : null}

                    <Prose title="Summary" text={document.summary} />
                    <Prose title="Root cause" text={document.rootCause} />
                    <Prose title="Impact" text={document.impact} />
                    <Prose title="Detection" text={document.detection} />
                    <ListProse
                        title="Contributing factors"
                        items={document.contributingFactors}
                    />
                    <ListProse title="Lessons" items={document.lessons} />

                    <KeyValueList
                        items={[
                            {
                                label: 'Approved',
                                value:
                                    document.approvedAt === null ? (
                                        'Not yet'
                                    ) : (
                                        <span className="flex flex-wrap items-center gap-2">
                                            <Time value={document.approvedAt} />
                                            {document.approvedBy ===
                                            null ? null : (
                                                <MonoId
                                                    value={document.approvedBy}
                                                    short
                                                />
                                            )}
                                        </span>
                                    ),
                            },
                            {
                                label: 'Published',
                                value:
                                    document.publishedAt === null ? (
                                        'Not yet'
                                    ) : (
                                        <Time value={document.publishedAt} />
                                    ),
                            },
                            {
                                label: 'Last edited',
                                value: <Time value={document.updatedAt} />,
                            },
                            {
                                label: 'Version',
                                value: String(document.rowVersion),
                            },
                        ]}
                    />

                    <div className="flex flex-wrap gap-2">
                        {canSubmitForReview(document.status) ? (
                            <Button
                                variant="secondary"
                                loading={update.pending}
                                onClick={() => {
                                    moveTo('in_review')
                                }}
                            >
                                Submit for review
                            </Button>
                        ) : null}
                        {canSendBack(document.status) ? (
                            <Button
                                variant="secondary"
                                loading={update.pending}
                                onClick={() => {
                                    moveTo('draft')
                                }}
                            >
                                Send back to draft
                            </Button>
                        ) : null}
                        {canApprove(document.status) ? (
                            <Button
                                loading={approve.pending}
                                disabled={missing.length > 0}
                                title={
                                    missing.length > 0
                                        ? `Write ${missing.join(' and ')} first`
                                        : undefined
                                }
                                onClick={() => {
                                    approve.mutate(incidentId)
                                }}
                            >
                                Approve postmortem
                            </Button>
                        ) : null}
                        {canPublish(document.status) ? (
                            <Button
                                loading={publish.pending}
                                onClick={() => {
                                    publish.mutate(incidentId)
                                }}
                            >
                                Publish postmortem
                            </Button>
                        ) : null}
                    </div>
                </div>
            </Panel>

            <FormSheet
                open={editOpen}
                onOpenChange={(next) => {
                    if (!next) form.reset(editorValuesOf(document))
                    setEditOpen(next)
                }}
                title="Edit postmortem"
                description="One list entry per line for contributing factors and lessons."
                submitLabel="Save document"
                pending={update.pending}
                error={update.error ? errorMessage(update.error) : undefined}
                onSubmit={form.submit((values: EditorValues) => {
                    update.mutate(
                        {
                            incidentId,
                            body: {
                                ...(values.title.trim() === ''
                                    ? {}
                                    : { title: values.title.trim() }),
                                summary: values.summary,
                                rootCause: values.rootCause,
                                impact: values.impact,
                                detection: values.detection,
                                contributingFactors: splitList(
                                    values.contributingFactors
                                ),
                                lessons: splitList(values.lessons),
                                expectedRowVersion: document.rowVersion,
                            },
                        },
                        {
                            onSuccess: () => {
                                setEditOpen(false)
                            },
                        }
                    )
                })}
            >
                <Field label="Title" error={form.error('title')}>
                    <TextInput {...form.bind('title')} />
                </Field>
                <Field
                    label="Summary"
                    hint="What happened, in the author's words."
                    error={form.error('summary')}
                >
                    <Textarea rows={4} {...form.bind('summary')} />
                </Field>
                <Field
                    label="Root cause"
                    hint="Required before approval."
                    error={form.error('rootCause')}
                >
                    <Textarea rows={4} {...form.bind('rootCause')} />
                </Field>
                <Field label="Impact" error={form.error('impact')}>
                    <Textarea rows={3} {...form.bind('impact')} />
                </Field>
                <Field
                    label="Detection"
                    hint="How the platform or a person noticed."
                    error={form.error('detection')}
                >
                    <Textarea rows={3} {...form.bind('detection')} />
                </Field>
                <Field
                    label="Contributing factors"
                    optional
                    hint={`One per line, up to ${String(LIST_ITEM_MAX)} characters each.`}
                >
                    <Textarea rows={4} {...form.bind('contributingFactors')} />
                </Field>
                <Field
                    label="Lessons"
                    optional
                    hint="What changes so this does not repeat."
                >
                    <Textarea rows={4} {...form.bind('lessons')} />
                </Field>
            </FormSheet>
        </>
    )
}
