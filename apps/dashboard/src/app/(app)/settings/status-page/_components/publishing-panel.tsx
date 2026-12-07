'use client'

import { ExternalLink } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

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
} from '@deployer/ui/dashboard'

import { rootGroup } from '@/domains/tree/path'
import { resolveSetting, validateWrite } from '@/domains/tree/settings'
import { removeSetting, setSetting } from '@/domains/tree/state'
import { useTree } from '@/domains/tree/store'
import { ROOT_ID, type TreeState } from '@/domains/tree/types'

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const TITLE_MAX = 80
const MESSAGE_MAX = 500

interface Draft {
    enabled: boolean
    slug: string
    title: string
    message: string
}

function textOf(value: unknown): string {
    return typeof value === 'string' ? value.trim() : ''
}

function readDraft(state: TreeState, rootId: string): Draft {
    return {
        enabled:
            resolveSetting(state, rootId, 'statusPage.enabled')?.value === true,
        slug: textOf(resolveSetting(state, rootId, 'statusPage.slug')?.value),
        title: textOf(resolveSetting(state, rootId, 'statusPage.title')?.value),
        message: textOf(
            resolveSetting(state, rootId, 'statusPage.message')?.value
        ),
    }
}

function sameDraft(a: Draft, b: Draft): boolean {
    return (
        a.enabled === b.enabled &&
        a.slug === b.slug &&
        a.title === b.title &&
        a.message === b.message
    )
}

/**
 * Publishing is a root-group setting, not a browser state: the same `statusPage.*` keys the
 * public procedure reads, written through the one tree save path. The address is shown as
 * the real `/status/<slug>` URL so Copy/Open act on the page a visitor would reach.
 */
export function PublishingPanel() {
    const { state, ready, apply } = useTree()
    const root = useMemo(
        () => (ready ? rootGroup(state) : undefined),
        [ready, state]
    )
    const rootId = root?.id ?? ROOT_ID

    const configured = useMemo(() => readDraft(state, rootId), [state, rootId])
    const [draft, setDraft] = useState(configured)
    const [origin, setOrigin] = useState('')
    const [error, setError] = useState<string | null>(null)
    const [attempted, setAttempted] = useState(false)

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- window.location is only readable after mount
        setOrigin(window.location.origin)
    }, [])

    // The tree is the source of truth. A save (or an Undo) replaces it; adopt the stored
    // values instead of leaving the form showing an edit that is no longer what is published.
    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the tree read is the source of truth; adopt it when a save or undo replaces it
        setDraft(configured)
        setError(null)
        setAttempted(false)
    }, [configured])

    const normalized: Draft = {
        enabled: draft.enabled,
        slug: draft.slug.trim(),
        title: draft.title.trim(),
        message: draft.message.trim(),
    }
    const dirty = !sameDraft(normalized, configured)

    const titleError =
        normalized.title.length > TITLE_MAX
            ? `Use at most ${String(TITLE_MAX)} characters.`
            : undefined
    const slugError =
        normalized.slug === ''
            ? 'Enter the address the page answers on.'
            : !SLUG.test(normalized.slug)
              ? 'Use lowercase letters, digits and dashes.'
              : normalized.slug.length > 63
                ? 'Use at most 63 characters.'
                : undefined
    const messageError =
        normalized.message.length > MESSAGE_MAX
            ? `Use at most ${String(MESSAGE_MAX)} characters.`
            : undefined

    const liveUrl =
        configured.enabled && configured.slug !== ''
            ? `${origin}/status/${configured.slug}`
            : ''
    const draftUrl =
        normalized.slug === '' ? '' : `${origin}/status/${normalized.slug}`

    function save() {
        if (root === undefined) return
        setAttempted(true)
        const problems = [
            titleError,
            normalized.enabled || normalized.slug !== ''
                ? slugError
                : undefined,
            messageError,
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

        if (problems.length > 0) {
            setError(problems[0] ?? null)
            return
        }
        setError(null)
        apply(
            (current) => {
                let next = setSetting(
                    current,
                    rootId,
                    'statusPage.enabled',
                    normalized.enabled
                )
                next =
                    normalized.slug === ''
                        ? removeSetting(next, rootId, 'statusPage.slug')
                        : setSetting(
                              next,
                              rootId,
                              'statusPage.slug',
                              normalized.slug
                          )
                next = setSetting(
                    next,
                    rootId,
                    'statusPage.title',
                    normalized.title
                )
                next = setSetting(
                    next,
                    rootId,
                    'statusPage.message',
                    normalized.message
                )
                return next
            },
            normalized.enabled && normalized.slug !== ''
                ? `Published the status page at /status/${normalized.slug}`
                : 'Updated the status page'
        )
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
            {!ready || root === undefined ? (
                <div className="space-y-3 p-4" aria-busy="true">
                    <Skeleton className="h-6 w-64" />
                    <Skeleton className="h-9 w-full" />
                    <Skeleton className="h-9 w-full" />
                </div>
            ) : (
                <Form
                    onSubmit={(event) => {
                        event.preventDefault()
                        save()
                    }}
                >
                    <div className="space-y-5 p-4">
                        <Checkbox
                            checked={draft.enabled}
                            onCheckedChange={(enabled) => {
                                setDraft((current) => ({ ...current, enabled }))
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
                                    ? slugError
                                    : undefined
                            }
                            required={draft.enabled}
                        >
                            <TextInput
                                mono
                                value={draft.slug}
                                placeholder="status"
                                autoComplete="off"
                                spellCheck={false}
                                onChange={(event) => {
                                    setDraft((current) => ({
                                        ...current,
                                        slug: event.target.value,
                                    }))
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
                            error={attempted ? titleError : undefined}
                            optional
                        >
                            <TextInput
                                value={draft.title}
                                placeholder="Acme status"
                                maxLength={TITLE_MAX}
                                onChange={(event) => {
                                    setDraft((current) => ({
                                        ...current,
                                        title: event.target.value,
                                    }))
                                }}
                            />
                        </Field>

                        <Field
                            label="Message"
                            hint="One sentence under the title. Leave empty to show only the components and incidents."
                            error={attempted ? messageError : undefined}
                            optional
                        >
                            <Textarea
                                rows={3}
                                value={draft.message}
                                placeholder="We are watching the platform."
                                maxLength={MESSAGE_MAX}
                                onChange={(event) => {
                                    setDraft((current) => ({
                                        ...current,
                                        message: event.target.value,
                                    }))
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
                                disabled={!dirty}
                                onClick={() => {
                                    setDraft(configured)
                                    setError(null)
                                    setAttempted(false)
                                }}
                            >
                                Discard
                            </Button>
                            <Button
                                type="submit"
                                variant="primary"
                                disabled={!dirty}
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
