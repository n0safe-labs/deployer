import { walkProcedureContractsAsync } from '@orpc/server'

import {
    EXCLUDED_PROCEDURES,
    procedurePathKey,
    type ExcludedProcedure,
} from './exclusions'

import type { OpenApiPathItem } from './snapshot-types'
import type { RouterContract } from '@orpc/contract'
import type { OpenAPIDocument } from '@orpc/openapi'

/**
 * The completeness contract: every procedure in the composed contract is
 * either described in the document or named in `exclusions.ts` — and nothing
 * else is described.
 *
 * ── WHY THIS EXISTS ──────────────────────────────────────────────────────────
 * `OpenAPIGenerator` walks the contract and writes `operationId =
 * path.join(".")` per procedure (beta.46 source, verified), overwriting
 * silently when two procedures claim the same path+method. Without a check,
 * a collision or a dropped procedure produces a spec that looks complete and
 * is not. This module compares three sets — walked contract paths, emitted
 * `operationId`s, and the exclusion list — so the failure is a thrown error
 * in generation and a failed spec offline, instead of a missing endpoint
 * discovered by a client.
 *
 * The comparison is by `operationId` because that is the generator's own
 * deterministic derivation from the procedure path: emitted ids are asserted
 * to be exactly the contract paths minus the contract-kind exclusions. If a
 * future generator version changes its default derivation, this check fails
 * loudly rather than stamping a new scheme unreviewed.
 */

/** HTTP methods an OpenAPI path item can carry an operation under (3.1). */
export const OPERATION_METHODS = [
    'get',
    'put',
    'post',
    'delete',
    'options',
    'head',
    'patch',
    'trace',
] as const

export type OperationMethod = (typeof OPERATION_METHODS)[number]

export type CompletenessProblemKind =
    | 'undescribed-procedure'
    | 'unknown-operation'
    | 'missing-operation-id'
    | 'duplicate-operation-id'
    | 'stale-exclusion'
    | 'excluded-but-emitted'
    | 'peer-only-composed'
    | 'duplicate-alias-target-missing'

export interface CompletenessProblem {
    readonly kind: CompletenessProblemKind
    /** Dotted procedure path (or emitted id) the problem is about, when known. */
    readonly procedurePath?: string
    readonly detail: string
}

/**
 * Walk a composed contract and return every procedure's dotted path, in walk
 * order. Uses the same walker the generator uses (`@orpc/server`), so lazy
 * routers are resolved identically on both sides of the comparison.
 */
export async function collectContractProcedurePaths(
    contract: RouterContract
): Promise<readonly string[]> {
    const paths: string[] = []
    await walkProcedureContractsAsync(contract, (_procedure, path) => {
        paths.push(procedurePathKey(path))
    })
    return paths
}

/**
 * The `operationId` of every operation in a generated document, in document
 * order. `undefined` marks an operation with no id at all — the completeness
 * check treats that as a problem, never as a pass.
 */
export function emittedOperationIds(
    document: OpenAPIDocument<'3.1.0'>
): readonly (string | undefined)[] {
    const ids: (string | undefined)[] = []
    // The generator's type package is not resolvable here; narrow once.
    const paths = document.paths as unknown as
        Record<string, OpenApiPathItem> | undefined
    for (const pathItem of Object.values(paths ?? {})) {
        for (const method of OPERATION_METHODS) {
            const operation = pathItem[method]
            if (operation !== undefined) ids.push(operation.operationId)
        }
    }
    return ids
}

export interface CompletenessInput {
    readonly contractPaths: Iterable<string>
    /**
     * One entry per emitted operation: its `operationId`, or `undefined`
     * when the operation carries none.
     */
    readonly emittedOperationIds: Iterable<string | undefined>
}

/**
 * Pure set comparison. Returns every problem found; an empty array means the
 * document describes exactly the composed contract minus the declared
 * exclusions. `exclusions` is injectable so the logic is unit-testable with
 * synthetic lists; production always passes the real `EXCLUDED_PROCEDURES`.
 */
export function checkCompleteness(
    input: CompletenessInput,
    exclusions: readonly ExcludedProcedure[] = EXCLUDED_PROCEDURES
): CompletenessProblem[] {
    const problems: CompletenessProblem[] = []
    const contractPaths = new Set(input.contractPaths)
    const emitted: (string | undefined)[] = [...input.emittedOperationIds]
    const emittedIds = new Set<string>()
    const emittedCounts = new Map<string, number>()

    for (const id of emitted) {
        if (id === undefined) {
            problems.push({
                kind: 'missing-operation-id',
                detail:
                    'An operation was emitted without an operationId; ' +
                    'the generator default derivation changed, or a ' +
                    'contract-level spec override replaced the operation.',
            })
            continue
        }
        emittedIds.add(id)
        emittedCounts.set(id, (emittedCounts.get(id) ?? 0) + 1)
    }
    for (const [id, count] of emittedCounts) {
        if (count > 1) {
            problems.push({
                kind: 'duplicate-operation-id',
                procedurePath: id,
                detail: `operationId "${id}" is emitted ${String(count)} times; operationIds must be unique.`,
            })
        }
    }

    const contractExcluded = new Set(
        exclusions
            .filter((entry) => entry.kind === 'contract')
            .map((entry) => entry.procedurePath)
    )
    const peerOnly = new Set(
        exclusions
            .filter((entry) => entry.kind === 'peer-only')
            .map((entry) => entry.procedurePath)
    )
    for (const path of contractPaths) {
        if (peerOnly.has(path)) {
            problems.push({
                kind: 'peer-only-composed',
                procedurePath: path,
                detail:
                    `"${path}" is declared peer-only in exclusions.ts but ` +
                    'now appears in the composed contract. Publishing it ' +
                    'requires an explicit decision, not a composition side ' +
                    'effect.',
            })
        } else if (!emittedIds.has(path) && !contractExcluded.has(path)) {
            problems.push({
                kind: 'undescribed-procedure',
                procedurePath: path,
                detail:
                    `"${path}" is in the contract but neither described ` +
                    'in the document nor listed in exclusions.ts. Describe ' +
                    'it, or exclude it there with a reason.',
            })
        }
    }

    for (const id of emittedIds) {
        if (!contractPaths.has(id)) {
            problems.push({
                kind: 'unknown-operation',
                procedurePath: id,
                detail:
                    `Emitted operationId "${id}" matches no procedure in ` +
                    'the composed contract.',
            })
        }
        if (contractExcluded.has(id)) {
            problems.push({
                kind: 'excluded-but-emitted',
                procedurePath: id,
                detail:
                    `"${id}" is listed in exclusions.ts but was emitted ` +
                    'anyway; the generator filter and the list disagree.',
            })
        }
        if (peerOnly.has(id)) {
            problems.push({
                kind: 'peer-only-composed',
                procedurePath: id,
                detail:
                    `"${id}" is declared peer-only but was emitted into ` +
                    'the public document.',
            })
        }
    }

    for (const entry of exclusions) {
        if (
            entry.kind === 'contract' &&
            !contractPaths.has(entry.procedurePath)
        ) {
            problems.push({
                kind: 'stale-exclusion',
                procedurePath: entry.procedurePath,
                detail:
                    `"${entry.procedurePath}" is excluded in exclusions.ts ` +
                    'but no longer exists in the composed contract. Remove ' +
                    'the entry (or the contract lost a procedure).',
            })
        }
        if (entry.emittedAs !== undefined && !emittedIds.has(entry.emittedAs)) {
            problems.push({
                kind: 'duplicate-alias-target-missing',
                procedurePath: entry.procedurePath,
                detail:
                    `"${entry.procedurePath}" is a duplicate alias of ` +
                    `"${entry.emittedAs}", but "${entry.emittedAs}" was ` +
                    'not emitted; the surviving description disappeared.',
            })
        }
    }

    return problems.sort((a, b) => {
        const byKind = a.kind.localeCompare(b.kind)
        if (byKind !== 0) return byKind
        return (a.procedurePath ?? '').localeCompare(b.procedurePath ?? '')
    })
}

/** Thrown when the generated document and the contract disagree. */
export class OpenApiCompletenessError extends Error {
    readonly problems: readonly CompletenessProblem[]

    constructor(problems: readonly CompletenessProblem[]) {
        super(
            `[openapi] Document is not complete against the composed contract (${String(problems.length)} problem${problems.length === 1 ? '' : 's'}):\n\n` +
                problems
                    .map(
                        (problem) =>
                            `- [${problem.kind}] ${problem.procedurePath ?? '(operation without id)'}: ${problem.detail}`
                    )
                    .join('\n')
        )
        this.name = 'OpenApiCompletenessError'
        this.problems = problems
    }
}

/** Throw `OpenApiCompletenessError` when `checkCompleteness` finds problems. */
export function assertCompleteness(input: CompletenessInput): void {
    const problems = checkCompleteness(input)
    if (problems.length > 0) throw new OpenApiCompletenessError(problems)
}
