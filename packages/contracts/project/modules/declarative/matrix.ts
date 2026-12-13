import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    matrixCopyInputSchema,
    matrixCopyResultSchema,
    matrixPreviewInputSchema,
    matrixPreviewSchema,
    matrixSaveInputSchema,
    matrixViewSchema,
} from './schemas'

const declarativeMatrixOps = standard.zod(matrixViewSchema, 'declarativeMatrix')

/**
 * GET /projects/{projectId}/declarative/matrix
 *
 * The grid: every environment, every declared key, and per-cell presence,
 * masked secret state and problems. Values are hashed or masked; a secret cell
 * is always null.
 */
export const declarativeMatrixReadContract = declarativeMatrixOps
    .read()
    .summary('Read the environment variable matrix')
    .path('/declarative/matrix')
    .input((b) =>
        b.params((p) => p`/${p('projectId', z.uuid())}/declarative/matrix`)
    )
    .output(matrixViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * POST /projects/{projectId}/declarative/matrix/preview
 *
 * Diff in, diff out — NO effects. The returned `hash` is what a save must
 * carry, so the grid the operator reviewed is the grid that is written.
 */
export const declarativeMatrixPreviewContract = declarativeMatrixOps
    .create()
    .summary('Preview a matrix write (no effects)')
    .path('/declarative/matrix/preview')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('projectId', z.uuid())}/declarative/matrix/preview`
            )
            .body(matrixPreviewInputSchema)
    )
    .output(matrixPreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * PUT /projects/{projectId}/declarative/matrix
 *
 * Write the approved preview. `expectedHash` refuses a grid that moved between
 * preview and save.
 */
export const declarativeMatrixSaveContract = declarativeMatrixOps
    .update()
    .summary('Save the approved environment variable matrix')
    .path('/declarative/matrix')
    .input((b) =>
        b
            .params((p) => p`/${p('projectId', z.uuid())}/declarative/matrix`)
            .body(matrixSaveInputSchema)
    )
    .output(matrixPreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * POST /projects/{projectId}/declarative/matrix/copy
 *
 * Copy declarations from one environment to another. `dryRun` defaults to true:
 * a copy is a preview until the caller says otherwise.
 */
export const declarativeMatrixCopyContract = declarativeMatrixOps
    .create()
    .summary('Copy matrix rows between environments (dry-run by default)')
    .path('/declarative/matrix/copy')
    .input((b) =>
        b
            .params(
                (p) => p`/${p('projectId', z.uuid())}/declarative/matrix/copy`
            )
            .body(matrixCopyInputSchema)
    )
    .output(matrixCopyResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
