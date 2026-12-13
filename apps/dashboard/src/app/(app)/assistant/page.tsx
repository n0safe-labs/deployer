'use client'

import { RefreshCw } from 'lucide-react'

import {
    Button,
    Field,
    InlineAlert,
    PageFrame,
    PageHeader,
    Panel,
    SegmentedControl,
    Select,
    Textarea,
} from '@deployer/ui/dashboard'

import { useCan } from '@/domains/access/hooks/use-can'
import { AI_KINDS, AI_KIND_VALUES, isAiKind } from '@/domains/ai/models'
import {
    hasAiReference,
    useAiControlSet,
    useAiStatus,
    useAiSuggest,
    useAiSuggestions,
    useAiUsage,
    type AiReference,
} from '@/domains/ai/hooks'
import { EvidencePanel } from '@/domains/ai/components/evidence-panel'
import { ProviderPanel } from '@/domains/ai/components/provider-panel'
import { RecentSuggestions } from '@/domains/ai/components/recent-suggestions'
import { SuggestionPanel } from '@/domains/ai/components/suggestion-panel'
import { useIncidents } from '@/domains/inbox/hooks'
import { useReleases } from '@/domains/releases/hooks'
import { AppLink } from '@/lib/nav/app-link'
import { useOnline } from '@/lib/offline/use-online'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { InboxIncidentsIncidentId, ReleasesReleaseId } from '@/routes'

const QUESTION_MAX = 500

const ASSISTANT = {
    kind: param.oneOf(AI_KIND_VALUES, 'incident_summary'),
    incident: param.string(),
    release: param.string(),
    question: param.string(),
}

/**
 * The AI assistant: evidence first, a clearly advisory suggestion second.
 *
 * The URL owns the question and its reference (`?kind=`, `?incident=`,
 * `?release=`, `?question=`), so a suggestion is linkable and Back leaves it.
 * The screen imports the incident/release reads instead of copying them, shows
 * no deploy/rollback/approve/secret control, and offers no control that claims to
 * apply a suggestion. A typed refusal is shown in words; no success is invented.
 */
export default function AssistantPage() {
    const { state, set } = useUrlState(ASSISTANT)
    const online = useOnline()
    const canManage = useCan('settings:manage')

    const status = useAiStatus()
    const usage = useAiUsage()
    const suggest = useAiSuggest()
    const control = useAiControlSet()

    const kind = state.kind
    const reference: AiReference =
        kind === 'failure_explanation'
            ? state.release === ''
                ? {}
                : { releaseId: state.release }
            : state.incident === ''
              ? {}
              : { incidentId: state.incident }
    const hasReference = hasAiReference(reference)

    const suggestions = useAiSuggestions(reference, {
        enabled: hasReference,
    })
    const incidents = useIncidents({ limit: 50, offset: 0 })
    const releases = useReleases({
        limit: 50,
        offset: 0,
        sortBy: 'createdAt',
        sortDirection: 'desc',
    })

    // An unknown status is not "ready": while it is pending or failed the ask
    // control stays disabled with the reason in words, never optimistically on.
    const configured = status.data?.configured ?? false
    const enabled = status.data?.canSuggest ?? false
    const canAsk =
        online && hasReference && configured && enabled && !suggest.isPending

    const blockedReason = !online
        ? 'Offline — the assistant is read-only. No request is queued, and any action is refused with offline_read_only.'
        : status.data === undefined && status.isPending
          ? 'Checking whether the assistant is available…'
          : status.data === undefined && status.isError
            ? 'The assistant status could not be checked. Refresh before asking; no request is sent while the state is unknown.'
            : !hasReference
              ? 'Choose an incident or a deployment first, so the suggestion has evidence to cite.'
              : !configured
                ? 'AI is not configured on this platform; a request would be refused with ai_not_configured.'
                : !enabled
                  ? 'The kill switch is off; a request would be refused with ai_disabled.'
                  : null

    const resetSuggestion = () => {
        suggest.reset()
    }

    const ask = () => {
        if (!canAsk) return
        const question = state.question.trim()
        suggest.mutate({
            kind,
            ...reference,
            ...(question === '' ? {} : { question }),
        })
    }

    const latestSuggestion =
        suggest.isSuccess && !suggest.isPending ? suggest.data : null
    const items = suggestions.data?.items ?? []

    return (
        <PageFrame>
            <PageHeader
                title="Assistant"
                description="Ask for a summary, a failure explanation or a runbook step. The console shows its own evidence beside the answer, and a person decides what to do."
                actions={
                    <Button
                        size="sm"
                        variant="secondary"
                        loading={status.isFetching}
                        onClick={() => {
                            void status.refetch()
                            void usage.refetch()
                            void suggestions.refetch()
                        }}
                    >
                        <RefreshCw aria-hidden />
                        Refresh
                    </Button>
                }
            />

            {online ? null : (
                <InlineAlert tone="warn" title="Offline — read-only">
                    The evidence already on this page may come from the cache.
                    Asking for a suggestion is refused with{' '}
                    <code className="font-mono">offline_read_only</code>; no
                    request is queued.
                </InlineAlert>
            )}

            <ProviderPanel
                status={status.data}
                usage={usage.data}
                pending={status.isPending}
                usagePending={usage.isPending}
                error={status.error}
                usageError={usage.error}
                onRetry={() => {
                    void status.refetch()
                    void usage.refetch()
                }}
                onRetryUsage={() => void usage.refetch()}
                canManage={canManage}
                controlPending={control.isPending}
                controlError={control.error}
                onSetEnabled={(next) => {
                    // Defence in depth: the switch is disabled offline too.
                    if (!online) return
                    control.mutate({ enabled: next })
                }}
            />

            <Panel
                title="Ask about"
                description="The reference is the evidence, not a prompt injection surface: ids are resolved server-side and the model has no tools."
                padded
            >
                <div className="space-y-4">
                    <Field label="Question kind" group>
                        <SegmentedControl
                            aria-label="Suggestion kind"
                            value={kind}
                            onValueChange={(value) => {
                                if (!isAiKind(value)) return
                                resetSuggestion()
                                set({
                                    kind: value,
                                    incident: '',
                                    release: '',
                                })
                            }}
                            options={AI_KINDS.map((entry) => ({
                                value: entry.value,
                                label: entry.label,
                                disabled: suggest.isPending,
                            }))}
                        />
                    </Field>

                    {kind === 'failure_explanation' ? (
                        <Field label="Deployment">
                            <Select
                                value={
                                    state.release === ''
                                        ? undefined
                                        : state.release
                                }
                                onValueChange={(value) => {
                                    resetSuggestion()
                                    set({ release: value, incident: '' })
                                }}
                                placeholder="Choose a deployment"
                                disabled={suggest.isPending}
                                options={(releases.data?.items ?? []).map(
                                    (release) => ({
                                        value: release.id,
                                        label: `${release.serviceName ?? release.name} in ${release.environment}`,
                                        description: release.status,
                                    })
                                )}
                            />
                            {state.release === '' ? null : (
                                <AppLink
                                    href={ReleasesReleaseId({
                                        releaseId: state.release,
                                    })}
                                    className="text-sm font-medium underline underline-offset-2"
                                >
                                    Open the deployment record
                                </AppLink>
                            )}
                        </Field>
                    ) : (
                        <Field label="Incident">
                            <Select
                                value={
                                    state.incident === ''
                                        ? undefined
                                        : state.incident
                                }
                                onValueChange={(value) => {
                                    resetSuggestion()
                                    set({ incident: value, release: '' })
                                }}
                                placeholder="Choose an incident"
                                disabled={suggest.isPending}
                                options={(incidents.data?.items ?? []).map(
                                    (incident) => ({
                                        value: incident.id,
                                        label: incident.title,
                                        description: `${incident.severity} · ${incident.state}`,
                                    })
                                )}
                            />
                            {state.incident === '' ? null : (
                                <AppLink
                                    href={InboxIncidentsIncidentId({
                                        incidentId: state.incident,
                                    })}
                                    className="text-sm font-medium underline underline-offset-2"
                                >
                                    Open the incident record
                                </AppLink>
                            )}
                        </Field>
                    )}

                    <Field
                        label="Question"
                        optional
                        hint={`${String(state.question.length)} of ${String(QUESTION_MAX)} characters. The server bounds the same field.`}
                    >
                        <Textarea
                            rows={3}
                            maxLength={QUESTION_MAX}
                            value={state.question}
                            disabled={suggest.isPending}
                            placeholder="What changed before this failed?"
                            onChange={(event) => {
                                resetSuggestion()
                                set({
                                    question: event.target.value.slice(
                                        0,
                                        QUESTION_MAX
                                    ),
                                })
                            }}
                        />
                    </Field>

                    {incidents.isError || releases.isError ? (
                        <InlineAlert
                            tone="warn"
                            title="The reference list could not be read"
                        >
                            The selection above may be incomplete. The assistant
                            still resolves a pasted reference when the server
                            can.
                        </InlineAlert>
                    ) : null}
                </div>
            </Panel>

            <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                <EvidencePanel
                    incidentId={
                        kind === 'failure_explanation'
                            ? null
                            : state.incident === ''
                              ? null
                              : state.incident
                    }
                    releaseId={
                        kind === 'failure_explanation' && state.release !== ''
                            ? state.release
                            : null
                    }
                />

                <div className="space-y-6">
                    <SuggestionPanel
                        suggestion={latestSuggestion}
                        pending={suggest.isPending}
                        error={suggest.isError ? suggest.error : null}
                        canAsk={canAsk}
                        blockedReason={blockedReason}
                        onAsk={ask}
                    />
                    {hasReference ? (
                        <RecentSuggestions
                            items={items}
                            pending={suggestions.isPending}
                            error={suggestions.error}
                            notChecked={false}
                            onRetry={() => void suggestions.refetch()}
                        />
                    ) : (
                        <Panel
                            title="Recent suggestions for this reference"
                            padded
                        >
                            <p className="text-muted-foreground text-sm">
                                Choose a reference to read its recorded
                                suggestions.
                            </p>
                        </Panel>
                    )}
                </div>
            </div>
        </PageFrame>
    )
}
