'use client'

import {
    Badge,
    Button,
    EmptyState,
    Field,
    InlineAlert,
    Panel,
    Select,
    StatusMark,
    Switch,
    Textarea,
    TextInput,
} from '@deployer/ui/dashboard'

import { clusterStatusView } from '@/domains/fleet/models/kubernetes-model'
import type {
    KubernetesClusterDraft,
    KubernetesClusterDraftErrors,
    KubernetesClusterSummary,
} from '@/domains/fleet/models/kubernetes-model'

export interface KubernetesClustersPanelProps {
    readonly clusters: readonly KubernetesClusterSummary[]
    readonly draft: KubernetesClusterDraft
    readonly errors?: KubernetesClusterDraftErrors | undefined
    readonly busy?: boolean | undefined
    readonly selectedId?: string | null | undefined
    readonly onChange: (draft: KubernetesClusterDraft) => void
    readonly onCreate: () => void
    readonly onUpdate: (id: string) => void
    readonly onRemove: (id: string) => void
    readonly onProbe: (id: string) => void
    readonly onSelect: (id: string) => void
}

/**
 * Presentational only: the route owns the query/mutation, this panel renders the
 * registry list and one draft. It never fetches and keeps no state, so the same
 * panel serves the infra settings screen and a test harness.
 */
export function KubernetesClustersPanel({
    clusters,
    draft,
    errors = {},
    busy = false,
    selectedId = null,
    onChange,
    onCreate,
    onUpdate,
    onRemove,
    onProbe,
    onSelect,
}: KubernetesClustersPanelProps) {
    const editing = draft.id !== null
    const set =
        <K extends keyof KubernetesClusterDraft>(key: K) =>
        (value: KubernetesClusterDraft[K]) => {
            onChange({ ...draft, [key]: value })
        }

    return (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
            <Panel
                title="Kubernetes clusters"
                meta={`${String(clusters.length)} configured`}
                description="Deploys run against the selected cluster. The default cluster is used when a service names none."
            >
                {clusters.length === 0 ? (
                    <EmptyState
                        title="No clusters yet"
                        hint="Add the API URL and a token (or run in-cluster with a service-account). A deploy without a registry row falls back to KUBERNETES_API_URL + KUBERNETES_TOKEN."
                    />
                ) : (
                    <ul>
                        {clusters.map((cluster) => {
                            const status = clusterStatusView(cluster.status)
                            return (
                                <li
                                    key={cluster.id}
                                    className="border-border border-b last:border-b-0"
                                >
                                    <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                                        <button
                                            type="button"
                                            onClick={() => {
                                                onSelect(cluster.id)
                                            }}
                                            className="min-w-0 text-left"
                                            aria-pressed={
                                                selectedId === cluster.id
                                            }
                                        >
                                            <span className="flex flex-wrap items-center gap-2">
                                                <span className="font-medium">
                                                    {cluster.name}
                                                </span>
                                                <StatusMark
                                                    tone={status.tone}
                                                    word={status.word}
                                                />
                                                {cluster.defaultCluster ? (
                                                    <Badge>Default</Badge>
                                                ) : null}
                                                <Badge>
                                                    {cluster.authMode ===
                                                    'service-account'
                                                        ? 'Service account'
                                                        : 'Token'}
                                                </Badge>
                                            </span>
                                            <span className="text-muted-foreground mt-1 block truncate font-mono text-xs">
                                                {cluster.apiUrl} ·{' '}
                                                {cluster.namespace}
                                            </span>
                                            {cluster.lastError !== null &&
                                            cluster.lastError !== '' ? (
                                                <span className="text-fault mt-1 block text-sm">
                                                    {cluster.lastError}
                                                </span>
                                            ) : null}
                                        </button>
                                        <div className="flex shrink-0 items-center gap-1">
                                            <Button
                                                variant="quiet"
                                                size="sm"
                                                disabled={busy}
                                                onClick={() => {
                                                    onSelect(cluster.id)
                                                }}
                                            >
                                                Edit
                                            </Button>
                                            <Button
                                                variant="quiet"
                                                size="sm"
                                                disabled={busy}
                                                onClick={() => {
                                                    onProbe(cluster.id)
                                                }}
                                            >
                                                Probe
                                            </Button>
                                            <Button
                                                variant="quiet"
                                                size="sm"
                                                disabled={busy}
                                                onClick={() => {
                                                    onRemove(cluster.id)
                                                }}
                                            >
                                                Remove
                                            </Button>
                                        </div>
                                    </div>
                                </li>
                            )
                        })}
                    </ul>
                )}
            </Panel>

            <Panel
                title={editing ? 'Edit cluster' : 'Add a cluster'}
                description="The token and CA are sealed at rest and never read back; leave the token blank while editing to keep the stored one."
            >
                <div className="space-y-4 p-4">
                    <Field label="Name" error={errors.name} required>
                        <TextInput
                            value={draft.name}
                            onChange={(event) => {
                                set('name')(event.target.value)
                            }}
                            placeholder="production-eu"
                        />
                    </Field>
                    <Field
                        label="API URL"
                        hint="The control-plane endpoint, without embedded credentials."
                        error={errors.apiUrl}
                        required
                    >
                        <TextInput
                            mono
                            value={draft.apiUrl}
                            onChange={(event) => {
                                set('apiUrl')(event.target.value)
                            }}
                            placeholder="https://k8s.example.com:6443"
                        />
                    </Field>
                    <Field label="Namespace" error={errors.namespace} required>
                        <TextInput
                            mono
                            value={draft.namespace}
                            onChange={(event) => {
                                set('namespace')(event.target.value)
                            }}
                        />
                    </Field>
                    <Field label="Authentication">
                        <Select
                            value={draft.authMode}
                            onValueChange={(value) => {
                                set('authMode')(
                                    value === 'service-account'
                                        ? 'service-account'
                                        : 'token'
                                )
                            }}
                            options={[
                                {
                                    value: 'token',
                                    label: 'Bearer token',
                                },
                                {
                                    value: 'service-account',
                                    label: 'Mounted service account',
                                    description:
                                        'Reads the token and CA the pod already has',
                                },
                            ]}
                        />
                    </Field>
                    <Field
                        label="Token"
                        hint={
                            draft.authMode === 'service-account'
                                ? 'Not used in service-account mode.'
                                : 'Stored sealed; never returned by the API.'
                        }
                        error={errors.token}
                        required={!editing && draft.authMode === 'token'}
                        optional={
                            editing || draft.authMode === 'service-account'
                        }
                    >
                        <TextInput
                            mono
                            type="password"
                            autoComplete="off"
                            disabled={draft.authMode === 'service-account'}
                            value={draft.token}
                            onChange={(event) => {
                                set('token')(event.target.value)
                            }}
                            placeholder={
                                editing
                                    ? 'Leave blank to keep the stored token'
                                    : ''
                            }
                        />
                    </Field>
                    <Field
                        label="CA certificate"
                        hint="PEM bundle for a private CA; blank uses the system trust store."
                        optional
                    >
                        <Textarea
                            mono
                            value={draft.caCert}
                            onChange={(event) => {
                                set('caCert')(event.target.value)
                            }}
                            rows={3}
                        />
                    </Field>
                    <Field
                        label="Route base URL"
                        hint="The public base the platform ingress can dial. Blank publishes a cluster-local URL."
                        error={errors.routeBaseUrl}
                        optional
                    >
                        <TextInput
                            mono
                            value={draft.routeBaseUrl}
                            onChange={(event) => {
                                set('routeBaseUrl')(event.target.value)
                            }}
                            placeholder="https://apps.example.com"
                        />
                    </Field>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field
                            label="Ingress class"
                            hint="Enables a generated Ingress."
                            error={errors.ingressClass}
                            optional
                        >
                            <TextInput
                                mono
                                value={draft.ingressClass}
                                onChange={(event) => {
                                    set('ingressClass')(event.target.value)
                                }}
                                placeholder="nginx"
                            />
                        </Field>
                        <Field
                            label="Storage class"
                            hint="Used by generated PVCs; blank keeps the cluster default."
                            error={errors.storageClass}
                            optional
                        >
                            <TextInput
                                mono
                                value={draft.storageClass}
                                onChange={(event) => {
                                    set('storageClass')(event.target.value)
                                }}
                                placeholder="standard"
                            />
                        </Field>
                        <Field
                            label="Gateway name"
                            hint="Gateway API parent; an HTTPRoute replaces the Ingress."
                            error={errors.gatewayName}
                            optional
                        >
                            <TextInput
                                mono
                                value={draft.gatewayName}
                                onChange={(event) => {
                                    set('gatewayName')(event.target.value)
                                }}
                            />
                        </Field>
                        <Field
                            label="Gateway namespace"
                            error={errors.gatewayNamespace}
                            optional
                        >
                            <TextInput
                                mono
                                value={draft.gatewayNamespace}
                                onChange={(event) => {
                                    set('gatewayNamespace')(event.target.value)
                                }}
                            />
                        </Field>
                    </div>
                    <Field
                        label="Default cluster"
                        error={errors.defaultCluster}
                        hint="The default serves a runner that names no cluster."
                    >
                        <Switch
                            checked={draft.defaultCluster}
                            onCheckedChange={set('defaultCluster')}
                            label="Use as the default cluster"
                        />
                    </Field>
                    {busy ? (
                        <InlineAlert tone="info" title="Working">
                            The request is in flight.
                        </InlineAlert>
                    ) : null}
                    <div className="flex items-center gap-2">
                        <Button
                            variant="primary"
                            disabled={busy}
                            onClick={() => {
                                if (editing) {
                                    onUpdate(draft.id)
                                } else {
                                    onCreate()
                                }
                            }}
                        >
                            {editing ? 'Save cluster' : 'Add cluster'}
                        </Button>
                        {editing ? (
                            <Button
                                variant="quiet"
                                disabled={busy}
                                onClick={() => {
                                    onSelect('')
                                }}
                            >
                                Cancel
                            </Button>
                        ) : null}
                    </div>
                </div>
            </Panel>
        </div>
    )
}
