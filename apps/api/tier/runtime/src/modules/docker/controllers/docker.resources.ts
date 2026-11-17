import { defineResource } from '@deployer/nest-effect'

/**
 * The docker surface's access vocabulary.
 *
 * Containers are a platform observation: the `docker` bundle grants lifecycle, exec and file writes to
 * admin/operator, while a platform viewer keeps only `container:read` from `platform-read`. Project tenancy for a
 * project-owned container is `CLUSTER-005`; this declaration is the platform half (`SEC-003`, `CLUSTER-001`).
 */
export const Container = defineResource('container', { scope: 'platform' })
