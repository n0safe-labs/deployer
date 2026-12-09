'use client'

import { useState } from 'react'

import type {
    KubernetesClusterCreateBody,
    KubernetesClusterUpdateBody,
} from '@deployer/bff-contracts'
import {
    PageFrame,
    PageHeader,
    ReadError,
    SkeletonRows,
} from '@deployer/ui/dashboard'

import {
    useCreateKubernetesCluster,
    useKubernetesClusters,
    useProbeKubernetesCluster,
    useRemoveKubernetesCluster,
    useUpdateKubernetesCluster,
} from '@/domains/fleet/kubernetes-hooks'
import {
    clusterDraftFrom,
    validateClusterDraft,
    type KubernetesClusterDraft,
    type KubernetesClusterSummary,
} from '@/domains/fleet/kubernetes-model'
import { KubernetesClustersPanel } from '@/domains/infra/components/kubernetes-clusters-panel'

function createBody(
    draft: KubernetesClusterDraft
): KubernetesClusterCreateBody {
    return {
        name: draft.name.trim(),
        apiUrl: draft.apiUrl.trim(),
        namespace: draft.namespace.trim(),
        authMode: draft.authMode,
        ...(draft.token.trim() === '' ? {} : { token: draft.token }),
        ...(draft.caCert.trim() === '' ? {} : { caCert: draft.caCert }),
        ...(draft.routeBaseUrl.trim() === ''
            ? {}
            : { routeBaseUrl: draft.routeBaseUrl.trim() }),
        ...(draft.ingressClass.trim() === ''
            ? {}
            : { ingressClass: draft.ingressClass.trim() }),
        ...(draft.gatewayName.trim() === ''
            ? {}
            : { gatewayName: draft.gatewayName.trim() }),
        ...(draft.gatewayNamespace.trim() === ''
            ? {}
            : { gatewayNamespace: draft.gatewayNamespace.trim() }),
        ...(draft.storageClass.trim() === ''
            ? {}
            : { storageClass: draft.storageClass.trim() }),
        defaultCluster: draft.defaultCluster,
    }
}

/**
 * A blank field is an explicit clear on update; an omitted token keeps the
 * stored one. The service refuses a token-auth row without a token.
 */
function updateBody(
    draft: KubernetesClusterDraft
): KubernetesClusterUpdateBody {
    return {
        name: draft.name.trim(),
        apiUrl: draft.apiUrl.trim(),
        namespace: draft.namespace.trim(),
        authMode: draft.authMode,
        ...(draft.token.trim() === '' ? {} : { token: draft.token }),
        caCert: draft.caCert,
        routeBaseUrl: draft.routeBaseUrl,
        ingressClass: draft.ingressClass,
        gatewayName: draft.gatewayName,
        gatewayNamespace: draft.gatewayNamespace,
        storageClass: draft.storageClass,
        defaultCluster: draft.defaultCluster,
    }
}

/**
 * Settings → Kubernetes.
 *
 * The route owns the query and the mutations; `KubernetesClustersPanel` is
 * presentational and never fetches. A blank token while editing keeps the
 * stored credential, and a probe records its answer instead of raising.
 */
export default function KubernetesSettingsPage() {
    const query = useKubernetesClusters()
    const create = useCreateKubernetesCluster()
    const update = useUpdateKubernetesCluster()
    const remove = useRemoveKubernetesCluster()
    const probe = useProbeKubernetesCluster()
    const [draft, setDraft] = useState<KubernetesClusterDraft>(
        clusterDraftFrom(null)
    )

    const clusters: readonly KubernetesClusterSummary[] = query.data ?? []
    const errors = validateClusterDraft(draft, clusters)
    const busy =
        create.pending || update.pending || remove.pending || probe.pending

    const reset = () => {
        setDraft(clusterDraftFrom(null))
    }

    return (
        <PageFrame>
            <PageHeader
                title="Kubernetes"
                description="Clusters the runtime deploys to, and the default one a service gets when it names none."
            />

            {query.isError && query.data === undefined ? (
                <ReadError
                    what="the Kubernetes cluster registry"
                    onRetry={() => void query.refetch()}
                />
            ) : query.isPending && query.data === undefined ? (
                <SkeletonRows rows={5} />
            ) : (
                <KubernetesClustersPanel
                    clusters={clusters}
                    draft={draft}
                    errors={errors}
                    busy={busy}
                    selectedId={draft.id}
                    onChange={setDraft}
                    onCreate={() => {
                        if (Object.keys(errors).length > 0) return
                        create.mutate(createBody(draft), {
                            onSuccess: reset,
                        })
                    }}
                    onUpdate={(id) => {
                        if (Object.keys(errors).length > 0) return
                        update.mutate(
                            { clusterId: id, body: updateBody(draft) },
                            { onSuccess: reset }
                        )
                    }}
                    onRemove={(id) => {
                        remove.mutate(id, {
                            onSuccess: () => {
                                if (draft.id === id) reset()
                            },
                        })
                    }}
                    onProbe={(id) => {
                        probe.mutate(id)
                    }}
                    onSelect={(id) => {
                        if (id === '') {
                            reset()
                            return
                        }
                        const cluster = clusters.find(
                            (entry) => entry.id === id
                        )
                        setDraft(clusterDraftFrom(cluster ?? null))
                    }}
                />
            )}
        </PageFrame>
    )
}
