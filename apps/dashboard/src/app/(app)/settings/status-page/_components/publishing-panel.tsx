'use client'

import { ExternalLink } from 'lucide-react'
import { useEffect, useState } from 'react'

import type { StatusPageDraft } from '@deployer/bff-contracts'
import {
    Button,
    Checkbox,
    CopyButton,
    Field,
    Form,
    FormActions,
    InlineAlert,
    Panel,
    Skeleton,
    StatusMark,
    Textarea,
    TextInput,
    errorMessage,
} from '@deployer/ui/dashboard'

import {
    normalizeStatusPageDraft,
    sameStatusPageDraft,
    statusPageDraftProblems,
} from '@/domains/status-page/model'
import {
    useStatusPageSaved,
    useValidateStatusPageSlug,
} from '@/domains/status-page/hooks'
import { validateWrite } from '@/domains/tree/settings-previews/settings'
import { removeSetting, setSetting } from '@/domains/tree/core/state'
import { useTree } from '@/domains/tree/core/store'
import type { TreeState } from '@/domains/tree/core/types'

const TITLE_MAX = 80
const MESSAGE_MAX = 500

/**
 * Publishing is a root-group setting, not a browser state: the same `statusPage.*` keys the
 * public procedure reads, written through the one tree save path.
 *
 * ── WHY THE SAVE IS AWAITED ────────────────────────────────────────────────
 * `apply` is the fire-and-forget tree write; the panel used to toast "Published" and then
 * learn about a refusal from a second toast. `applyPersisted` rejects, so this panel keeps
 * the dialog open, shows the server's sentence inline and only then adopts the stored
 * values. The "Published" mark is the STORED state, never the draft.
 *
 * ── WHY THE SERVER IS ASKED BEFORE THE SAVE ────────────────────────────────
 * `groups.save` validates setting keys, not values. The BFF validation checks the grammar,
 * the length and the uniqueness against the published roots, and a collision is a 409 the
 * panel renders here instead of a page that silently answers 404 for two owners.
 */
export function PublishingPanel({
    rootId,
    configured,
    draft,
    onChange,
}: {
    /** The root group being published; undefined while the tree is unread. */
    rootId: string | undefined
    /** What is stored in the tree right now. */
    configured: StatusPageDraft
    /** The unsaved form values, owned by the page so the preview can compose them. */
    draft: StatusPageDraft
    onChange: (next: StatusPageDraft) => void
}) {
    const { state, applyPersisted } = useTree()
    const validateSlug = useValidateStatusPageSlug()
    const statusSaved = useStatusPageSaved()
    const [origin, setOrigin] = useState('')
    const [error, setError] = useState<string | null>(null)
    const [attempted, setAttempted] = useState(false)
    const [saving, setSaving] = useState(false)

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- window.location is only readable after mount
        setOrigin(window.location.origin)
    }, [])

    const normalized = normalizeStatusPageDraft(draft)
    const dirty = !sameStatusPageDraft(normalized, configured)
    const problems = statusPageDraftProblems(draft)

    const liveUrl =
        configured.enabled && configured.slug !== ''
            ? `${origin}/status/${configured.slug}`
            : ''
    const draftUrl =
        normalized.slug === '' ? '' : `${origin}/status/${normalized.slug}`

    async function save() {
        if (rootId === undefined) return
        setAttempted(true)
        const writeProblems = [
            problems.title,
            problems.message,
            normalized.enabled || normalized.slug !== ''
                ? problems.slug
                : undefined,
            validateWrite(
                state,
                rootId,
                'statusPage.enabled',
                normalized.enabled
            ),
            validateWrite(state, rootId, 'statusPage.slug', normalized.slug),
            validateWrite(state, rootId, 'statusPage.title', normalized.title),
            validateWrite(
                state,
                rootId,
                'statusPage.message',
                normalized.message
            ),
        ].filter((problem): problem is string => problem != null)
        if (writeProblems.length > 0) {
            setError(writeProblems[0] ?? null)
            return
        }
        setError(null)
        setSaving(true)
        try {
            // The server is the reservation: the client regex is a courtesy.
            await validateSlug.mutateAsync({
                rootId,
                slug: normalized.slug,
                enabled: normalized.enabled,
            })
            await applyPersisted(
                (current) => writeDraft(current, rootId, normalized),
                normalized.enabled && normalized.slug !== ''
                    ? `Published the status page at /status/${normalized.slug}`
                    : 'Updated the status page'
            )
        } catch (failure) {
            setError(errorMessage(failure))
            return
        } finally {
            setSaving(false)
        }
        // The tree has committed. Clearing the 5 s cache and writing the audit is
        // the visibility step: a failure here cannot un-publish the stored page,
        // so it is not reported as a failed save.
        try {
            await statusSaved.mutateAsync({
                rootId,
                slug: normalized.enabled ? normalized.slug : '',
                ...(configured.slug === ''
                    ? {}
                    : { previousSlug: configured.slug }),
                enabled: normalized.enabled,
            })
        } catch {
            // The cache expires on its own; the row is already in the audit ledger
            // when the call reaches it. Nothing to roll back.
        }
    }

    return (
        <Panel
            title="Publishing"
            description="These are the root group's statusPage settings. The public page is served only while publishing is on and the address matches."
            actions={
                configured.enabled && configured.slug !== '' ? (
                    <StatusMark tone="live" word="Published" />
                ) : (
                    <StatusMark tone="idle" word="Not published" />
                )
            }
        >
            {rootId === undefined ? (
                <div className="space-y-3 p-4" aria-busy="true">
                    <Skeleton className="h-6 w-64" />
                    <Skeleton className="h-9 w-full" />
                    <Skeleton className="h-9 w-full" />
                </div>
            ) : (
                <Form
                    onSubmit={(event) => {
                        event.preventDefault()
                        void save()
                    }}
                >
                    <div className="space-y-5 p-4">
                        <Checkbox
                            checked={draft.enabled}
                            onCheckedChange={(enabled) => {
                                onChange({ ...draft, enabled })
                            }}
                            label="Publish the status page"
                            description="Visitors can read the title, components and open incidents without signing in. Turning this off answers 404 at the address."
                        />

                        <Field
                            label="Address"
                            hint="The path is /status/<address>. Lowercase letters, digits and dashes."
                            error={
                                attempted &&
                                (draft.enabled || draft.slug !== '')
                                    ? problems.slug
                                    : undefined
                            }
                            required={draft.enabled}
                        >
                            <TextInput
                                mono
                                value={draft.slug}
                                placeholder="status"
                                maxLength={63}
                                autoComplete="off"
                                spellCheck={false}
                                onChange={(event) => {
                                    onChange({
                                        ...draft,
                                        slug: event.target.value,
                                    })
                                }}
                            />
                        </Field>

                        <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="text-muted-foreground">
                                Public address
                            </span>
                            {liveUrl === '' ? (
                                <span className="text-muted-foreground">
                                    Not published yet.
                                </span>
                            ) : (
                                <>
                                    <code className="bg-muted rounded-md px-2 py-1 font-mono text-xs break-all">
                                        {liveUrl}
                                    </code>
                                    <CopyButton
                                        value={liveUrl}
                                        label="public status page address"
                                    />
                                    <Button
                                        asChild
                                        size="sm"
                                        variant="secondary"
                                    >
                                        <a
                                            href={liveUrl}
                                            target="_blank"
                                            rel="noreferrer"
                                        >
                                            Open
                                            <ExternalLink aria-hidden />
                                        </a>
                                    </Button>
                                </>
                            )}
                        </div>
                        {dirty &&
                        normalized.enabled &&
                        draftUrl !== '' &&
                        draftUrl !== liveUrl ? (
                            <p className="text-muted-foreground text-sm">
                                Saving publishes at{' '}
                                <span className="font-mono">{draftUrl}</span>.
                            </p>
                        ) : null}

                        <Field
                            label="Title"
                            hint="The heading a visitor reads first. Empty uses the company group's name."
                            error={attempted ? problems.title : undefined}
                            optional
                        >
                            <TextInput
                                value={draft.title}
                                placeholder="Acme status"
                                maxLength={TITLE_MAX}
                                onChange={(event) => {
                                    onChange({
                                        ...draft,
                                        title: event.target.value,
                                    })
                                }}
                            />
                        </Field>

                        <Field
                            label="Message"
                            hint="One sentence under the title. Leave empty to show only the components and incidents."
                            error={attempted ? problems.message : undefined}
                            optional
                        >
                            <Textarea
                                rows={3}
                                value={draft.message}
                                placeholder="We are watching the platform."
                                maxLength={MESSAGE_MAX}
                                onChange={(event) => {
                                    onChange({
                                        ...draft,
                                        message: event.target.value,
                                    })
                                }}
                            />
                        </Field>

                        {error !== null ? (
                            <InlineAlert
                                tone="danger"
                                title="The status page was not saved"
                            >
                                {error}
                            </InlineAlert>
                        ) : null}

                        <FormActions>
                            <Button
                                variant="quiet"
                                disabled={!dirty || saving}
                                onClick={() => {
                                    onChange(configured)
                                    setError(null)
                                    setAttempted(false)
                                }}
                            >
                                Discard
                            </Button>
                            <Button
                                type="submit"
                                variant="primary"
                                loading={saving}
                                disabled={!dirty || saving}
                            >
                                {normalized.enabled ? 'Publish' : 'Save'}
                            </Button>
                        </FormActions>
                    </div>
                </Form>
            )}
        </Panel>
    )
}

/** The four `statusPage.*` writes, in one tree change. */
function writeDraft(
    current: TreeState,
    rootId: string,
    draft: StatusPageDraft
): TreeState {
    let next = setSetting(current, rootId, 'statusPage.enabled', draft.enabled)
    next =
        draft.slug === ''
            ? removeSetting(next, rootId, 'statusPage.slug')
            : setSetting(next, rootId, 'statusPage.slug', draft.slug)
    next = setSetting(next, rootId, 'statusPage.title', draft.title)
    return setSetting(next, rootId, 'statusPage.message', draft.message)
}
