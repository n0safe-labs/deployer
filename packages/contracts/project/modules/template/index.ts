import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import {
    templateGetCompatibilityMatrixContract,
    templateValidateCompatibilityContract,
} from './compatibility'
import { templateCreateContract } from './create'
import { templateDeleteContract } from './delete'
import { templateFindByIdContract } from './findById'
import {
    templateInstallContract,
    templateListInstallationsContract,
} from './install'
import { templateListContract } from './list'
import {
    templateBrowseCatalogueContract,
    templateGetVerificationContract,
    templateRunVerificationContract,
    templateValidateParametersContract,
} from './marketplace'
import {
    templateApplyVersionMigrationContract,
    templateListVersionMigrationsContract,
    templatePreviewVersionMigrationContract,
} from './migration'
import {
    templateCreateRegistrySourceContract,
    templateDeleteRegistrySourceContract,
    templateImportRegistryManifestContract,
    templateListRegistryEventsContract,
    templateListRegistryManifestsContract,
    templateListRegistrySourcesContract,
    templatePublishRegistryManifestContract,
    templateSyncRegistrySourceContract,
    templateUpdateRegistrySourceContract,
    templateVerifyRegistrySignatureContract,
} from './registry'
import {
    templateListRolloutsContract,
    templateRolloutVersionContract,
} from './rollout'
import { templateResolveContract, templateResolveSetContract } from './resolver'
import { templateUpdateContract } from './update'
import {
    templateValidateContract,
    templateValidateSemanticContract,
    templateValidateSetContract,
    templateValidateStructuralContract,
} from './validation'
import { templateVersionViewContract } from './versioning'

/**
 * Templates (FEAT-001), owned and served by the project service.
 *
 * ── WHY THE CONTRACT LIVES HERE NOW ─────────────────────────────────────────
 * The rows, the catalogue rules, compatibility and install all belong to the project
 * service, so its published surface belongs in its own package. The BFF mounts only a
 * screen contract (`@deployer/bff-contracts`): one composed catalogue read, one composed
 * detail read, and the writes that need the edge gate. The procedures below remain the
 * owner surface the BFF composes from — they are not re-exported one-to-one.
 */
export const templateContract = oc
    .meta(openapi({ tags: ['Template'], prefix: '/templates' }))
    .router({
        list: templateListContract,
        findById: templateFindByIdContract,
        versionView: templateVersionViewContract,
        create: templateCreateContract,
        update: templateUpdateContract,
        delete: templateDeleteContract,
        getCompatibilityMatrix: templateGetCompatibilityMatrixContract,
        validateCompatibility: templateValidateCompatibilityContract,
        validate: templateValidateContract,
        validateStructural: templateValidateStructuralContract,
        validateSemantic: templateValidateSemanticContract,
        validateSet: templateValidateSetContract,
        resolve: templateResolveContract,
        resolveSet: templateResolveSetContract,
        listVersionMigrations: templateListVersionMigrationsContract,
        previewVersionMigration: templatePreviewVersionMigrationContract,
        applyVersionMigration: templateApplyVersionMigrationContract,
        install: templateInstallContract,
        listInstallations: templateListInstallationsContract,
        browseCatalogue: templateBrowseCatalogueContract,
        validateParameters: templateValidateParametersContract,
        runVerification: templateRunVerificationContract,
        getVerification: templateGetVerificationContract,
        listRegistryManifests: templateListRegistryManifestsContract,
        importRegistryManifest: templateImportRegistryManifestContract,
        listRegistrySources: templateListRegistrySourcesContract,
        createRegistrySource: templateCreateRegistrySourceContract,
        updateRegistrySource: templateUpdateRegistrySourceContract,
        deleteRegistrySource: templateDeleteRegistrySourceContract,
        listRegistryEvents: templateListRegistryEventsContract,
        syncRegistrySource: templateSyncRegistrySourceContract,
        publishRegistryManifest: templatePublishRegistryManifestContract,
        verifyRegistrySignature: templateVerifyRegistrySignatureContract,
        rolloutVersion: templateRolloutVersionContract,
        listRollouts: templateListRolloutsContract,
    })

export type TemplateContract = typeof templateContract

export * from './list'
export * from './findById'
export * from './create'
export * from './update'
export * from './delete'
export * from './compatibility'
export * from './validation'
export * from './resolver'
export * from './migration'
export * from './install'
export * from './versioning'
export * from './registry'
export * from './marketplace'
export * from './rollout'
