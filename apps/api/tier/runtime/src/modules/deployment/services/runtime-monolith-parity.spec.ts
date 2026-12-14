import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

/**
 * DEPLOY-109 — drift check between the frozen monolith's deployment module and this runtime tier.
 *
 * The monolith (`apps/api/src/modules/deployment` at commit 81fc1af9b) is gone from the tree, so a
 * live diff is no longer possible. What CAN be checked, deterministically and in CI, is that every
 * module the runtime inherited still exists here, and that the behaviour the monolith had and this
 * tier was missing (rollback execution, builder/trigger registries) stays present. A deletion or a
 * rename fails here with the file that regressed, instead of surfacing as a deploy that silently
 * stops reverting.
 *
 * The accepted divergences are listed with WHY. Adding one is a deliberate act; it is not a place
 * to park the check when it is inconvenient.
 */
const RUNTIME_ROOT = fileURLToPath(new URL('..', import.meta.url))

/** Every file the monolith's deployment module had, relative to `deployment/`. */
const MONOLITH_FILES = [
    'builders/base/builder-strategy.interface.ts',
    'builders/builder-registry.service.ts',
    'builders/deployment-artifact-builder.service.spec.ts',
    'builders/deployment-artifact-builder.service.ts',
    'builders/strategies/buildpack-family-builder.strategy.ts',
    'builders/strategies/docker-compose-builder.strategy.ts',
    'builders/strategies/dockerfile-builder.strategy.ts',
    'controllers/deployment.controller.spec.ts',
    'controllers/deployment.controller.ts',
    'deployment.module.ts',
    'events/deployment-event.contracts.ts',
    'events/deployment-event.service.ts',
    'events/deployment-read-model-projector.service.spec.ts',
    'events/deployment-read-model-projector.service.ts',
    'mesh/entities/deployment-resource.entity.ts',
    'mesh/registrars/deployment-mesh-handler-registrar.service.spec.ts',
    'mesh/registrars/deployment-mesh-handler-registrar.service.ts',
    'mesh/services/deployment-mesh.service.spec.ts',
    'mesh/services/deployment-mesh.service.ts',
    'mesh/services/deployments.mesh.service.spec.ts',
    'mesh/services/deployments.mesh.service.ts',
    'mesh/services/deployment-stream-bridge.service.ts',
    'mesh/services/deployment-stream-orchestrator.service.spec.ts',
    'mesh/services/deployment-stream-orchestrator.service.ts',
    'preview/preview-env-overlay.service.ts',
    'queue/deployment-queue-event.contracts.ts',
    'queue/deployment-queue-event.service.ts',
    'queue/deployment-queue-lifecycle.service.spec.ts',
    'queue/deployment-queue-lifecycle.service.ts',
    'queue/deployment-queue-reconciliation.service.spec.ts',
    'queue/deployment-queue-reconciliation.service.ts',
    'queue/deployment-queue.worker.service.spec.ts',
    'queue/deployment-queue.worker.service.ts',
    'repositories/deployment.repository.ts',
    'services/container-link.service.ts',
    'services/deployment-execution-workflow.service.spec.ts',
    'services/deployment-execution-workflow.service.ts',
    'services/deployment.service.spec.ts',
    'services/deployment.service.ts',
    'services/preview-cleanup-policy.service.spec.ts',
    'services/preview-naming.service.spec.ts',
    'storage/base/storage-policy-resolver.interface.ts',
    'storage/base/storage-policy-resolver.token.ts',
    'storage/base/storage-policy.schema.ts',
    'storage/base/storage-provider.interface.ts',
    'storage/base/storage-provider.token.ts',
    'storage/base/storage-provider.utils.ts',
    'storage/local/local-storage-provider.service.ts',
    'storage/nfs/nfs-storage-provider.service.ts',
    'storage/policy/runtime-configuration-storage-policy-resolver.service.ts',
    'storage/policy/service-custom-data-storage-policy-resolver.service.ts',
    'storage/policy/service-top-level-storage-policy-resolver.service.ts',
    'storage/policy/storage-policy-resolver-registry.service.spec.ts',
    'storage/policy/storage-policy-resolver-registry.service.ts',
    'storage/s3/s3-storage-provider.service.ts',
    'storage/storage-provider-registry.service.spec.ts',
    'storage/storage-provider-registry.service.ts',
    'storage/storage-providers.module.ts',
    'storage/volume/volume-storage-provider.service.ts',
    'triggers/api-trigger.source.ts',
    'triggers/base/deployment-trigger-source.interface.ts',
    'triggers/deployment-trigger-registry.service.spec.ts',
    'triggers/deployment-trigger-registry.service.ts',
    'triggers/github-push-trigger.source.ts',
] as const

/**
 * Moved by the runtime's one-directory-per-unit restructure. The file is still
 * present, at this path; the monolith path stays in `MONOLITH_FILES` so the
 * inherited-file list keeps every module the tier took over.
 */
const RENAMED: Readonly<
    Record<string, { readonly path: string; readonly reason: string }>
> = {
    'builders/builder-registry.service.ts': {
        path: 'builders/builder-registry/builder-registry.service.ts',
        reason: 'restructured into one directory per unit (builders/builder-registry/); same service',
    },
    'builders/deployment-artifact-builder.service.ts': {
        path: 'builders/deployment-artifact-builder/deployment-artifact-builder.service.ts',
        reason: 'restructured into one directory per unit (builders/deployment-artifact-builder/); same service',
    },
    'builders/deployment-artifact-builder.service.spec.ts': {
        path: 'builders/deployment-artifact-builder/deployment-artifact-builder.service.spec.ts',
        reason: 'restructured into one directory per unit (builders/deployment-artifact-builder/); same spec',
    },
    'builders/strategies/docker-compose-builder.strategy.ts': {
        path: 'builders/strategies/docker-compose-builder/docker-compose-builder.strategy.ts',
        reason: 'restructured into one directory per unit (builders/strategies/docker-compose-builder/); same strategy',
    },
    'queue/deployment-queue-lifecycle.service.ts': {
        path: 'queue/deployment-queue-lifecycle/deployment-queue-lifecycle.service.ts',
        reason: 'restructured into one directory per unit (queue/deployment-queue-lifecycle/); same service',
    },
    'queue/deployment-queue-lifecycle.service.spec.ts': {
        path: 'queue/deployment-queue-lifecycle/deployment-queue-lifecycle.service.spec.ts',
        reason: 'restructured into one directory per unit (queue/deployment-queue-lifecycle/); same spec',
    },
    'queue/deployment-queue-reconciliation.service.ts': {
        path: 'queue/deployment-queue-reconciliation/deployment-queue-reconciliation.service.ts',
        reason: 'restructured into one directory per unit (queue/deployment-queue-reconciliation/); same service',
    },
    'queue/deployment-queue-reconciliation.service.spec.ts': {
        path: 'queue/deployment-queue-reconciliation/deployment-queue-reconciliation.service.spec.ts',
        reason: 'restructured into one directory per unit (queue/deployment-queue-reconciliation/); same spec',
    },
    'queue/deployment-queue.worker.service.ts': {
        path: 'queue/deployment-queue/deployment-queue.worker.service.ts',
        reason: 'restructured into one directory per unit (queue/deployment-queue/); same worker service',
    },
    'queue/deployment-queue.worker.service.spec.ts': {
        path: 'queue/deployment-queue/deployment-queue.worker.service.spec.ts',
        reason: 'restructured into one directory per unit (queue/deployment-queue/); same worker spec',
    },
    'services/deployment-execution-workflow.service.ts': {
        path: 'services/deployment-execution-workflow/deployment-execution-workflow.service.ts',
        reason: 'restructured into one directory per unit (services/deployment-execution-workflow/); same service',
    },
    'services/deployment-execution-workflow.service.spec.ts': {
        path: 'services/deployment-execution-workflow/deployment-execution-workflow.service.spec.ts',
        reason: 'restructured into one directory per unit (services/deployment-execution-workflow/); same spec',
    },
    'services/deployment.service.ts': {
        path: 'services/deployment/deployment.service.ts',
        reason: 'restructured into one directory per unit (services/deployment/); same service',
    },
    'services/deployment.service.spec.ts': {
        path: 'services/deployment/deployment.service.spec.ts',
        reason: 'restructured into one directory per unit (services/deployment/); same spec',
    },
    'triggers/deployment-trigger-registry.service.ts': {
        path: 'triggers/deployment-trigger-registry/deployment-trigger-registry.service.ts',
        reason: 'restructured into one directory per unit (triggers/deployment-trigger-registry/); same service',
    },
    'triggers/deployment-trigger-registry.service.spec.ts': {
        path: 'triggers/deployment-trigger-registry/deployment-trigger-registry.service.spec.ts',
        reason: 'restructured into one directory per unit (triggers/deployment-trigger-registry/); same spec',
    },
    'triggers/github-push-trigger.source.ts': {
        path: 'triggers/github-push-trigger/github-push-trigger.source.ts',
        reason: 'restructured into one directory per unit (triggers/github-push-trigger/); same trigger source',
    },
}

/**
 * Intentionally not ported. Each is a real divergence, not an omission:
 *
 *  - `mesh/*`: the monolith's mesh resource services were built on `@/core/modules/mesh`
 *    (`BaseMeshService`, `MeshResourceService`, dispatcher), an architecture the tier does not
 *    have. The runtime publishes deployment state through its own mesh/stream modules instead.
 *  - `storage/base/*.token.ts`: the tier uses `Context.Service` tags declared beside their
 *    interfaces; a Nest injection token per collaborator does not exist here.
 */
const ACCEPTED_DIVERGENCES: Readonly<Record<string, string>> = {
    'mesh/entities/deployment-resource.entity.ts':
        'monolith mesh architecture removed',
    'mesh/registrars/deployment-mesh-handler-registrar.service.spec.ts':
        'monolith mesh architecture removed',
    'mesh/registrars/deployment-mesh-handler-registrar.service.ts':
        'monolith mesh architecture removed',
    'mesh/services/deployment-mesh.service.spec.ts':
        'monolith mesh architecture removed',
    'mesh/services/deployment-mesh.service.ts':
        'monolith mesh architecture removed',
    'mesh/services/deployments.mesh.service.spec.ts':
        'monolith mesh architecture removed',
    'mesh/services/deployments.mesh.service.ts':
        'monolith mesh architecture removed',
    'mesh/services/deployment-stream-bridge.service.ts':
        'stream bridge replaced by the runtime stream orchestrator',
    'preview/preview-env-overlay.service.ts':
        'moved to @deployer/shared so project and runtime share one overlay',
    'storage/base/storage-policy-resolver.token.ts':
        'ports are Context.Service tags in this tier',
    'storage/base/storage-provider.token.ts':
        'ports are Context.Service tags in this tier',
}

function read(relativePath: string): string {
    return readFileSync(resolve(RUNTIME_ROOT, relativePath), 'utf8')
}

describe('runtime deployment parity with the frozen monolith (DEPLOY-109)', () => {
    it('keeps every inherited deployment module, or records the divergence with a reason', () => {
        const missing = MONOLITH_FILES.filter(
            (file) =>
                !existsSync(
                    resolve(RUNTIME_ROOT, RENAMED[file]?.path ?? file)
                ) && ACCEPTED_DIVERGENCES[file] === undefined
        )
        // A rename mapping that points nowhere is itself a regression.
        const missingRenameTargets = Object.entries(RENAMED)
            .filter(
                ([, moved]) => !existsSync(resolve(RUNTIME_ROOT, moved.path))
            )
            .map(([file]) => file)

        expect(
            missingRenameTargets,
            'rename mapping points at a file that does not exist; fix the path or drop the mapping'
        ).toEqual([])
        expect(
            missing,
            `deployment modules missing from the runtime tier; ` +
                'port them or add an accepted divergence with its reason'
        ).toEqual([])
    })

    it('keeps the behaviour this tier was missing: builder and trigger registries', () => {
        expect(
            existsSync(
                resolve(
                    RUNTIME_ROOT,
                    'builders/builder-registry/builder-registry.service.ts'
                )
            )
        ).toBe(true)
        expect(
            existsSync(
                resolve(
                    RUNTIME_ROOT,
                    'triggers/deployment-trigger-registry/deployment-trigger-registry.service.ts'
                )
            )
        ).toBe(true)
    })

    it('keeps a real rollback executor and calls it before recording success (DEPLOY-074)', () => {
        const workflow = read(
            'services/deployment-execution-workflow/deployment-execution-workflow.service.ts'
        )
        const service = read('services/deployment/deployment.service.ts')

        expect(workflow).toContain('executeRollbackDeployment')
        expect(workflow).toContain('sealed release manifest')
        expect(service).toContain('workflow.deployFromManifest')
        // The execution must be awaited BEFORE the completion is recorded.
        const executeAt = service.indexOf('workflow.deployFromManifest')
        const persistAt = service.indexOf(
            'workflow.persistRollbackExecutionResult'
        )
        expect(executeAt).toBeGreaterThan(-1)
        expect(persistAt).toBeGreaterThan(executeAt)
    })

    it('has no nginx fallback image left in the runtime paths it inherited', () => {
        expect(read('services/deployment/deployment.service.ts')).not.toContain(
            'nginx:alpine'
        )
        expect(
            read(
                'services/deployment-execution-workflow/deployment-execution-workflow.service.ts'
            )
        ).not.toContain('nginx:alpine')
    })
})
