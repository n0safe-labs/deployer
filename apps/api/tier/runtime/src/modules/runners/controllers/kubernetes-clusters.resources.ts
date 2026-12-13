import { defineResource } from '@deployer/nest-effect'

/**
 * The Kubernetes cluster registry's access vocabulary.
 *
 * The permission catalogue has no `kubernetesCluster` resource: `cluster:read` and `cluster:operate` are the
 * existing platform cluster grants, held by the same `platform-read`/`platform-operate` bundles. A registration
 * carries a sealed control-plane credential, so the BFF narrows writes and the probe to operators; this
 * declaration is the platform half.
 */
export const KubernetesCluster = defineResource('cluster', {
    scope: 'platform',
})
