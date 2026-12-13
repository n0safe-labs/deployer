import {
    collectSecretReferences,
    hashSecretValue,
    matrixDiff,
    matrixHash,
    parseSecretReference,
    validateMatrixRows,
    type DeclarativeDiagnostic,
    type MatrixCell,
    type MatrixCurrentRow,
    type MatrixDiffEntry,
    type MatrixEnvironment,
    type MatrixRowInput,
    type MatrixRowView,
    type MatrixScope,
    type MatrixValueType,
    type MatrixView,
} from '@deployer/project-contracts/modules/declarative/index'

import { stableStringify } from '@/modules/manifest/services/manifest-diff'

/**
 * Pure declarative helpers.
 *
 * Everything here is a value in, a value out: the service layer loads the rows
 * and this module decides the shape. No clock, no database, no randomness — the
 * only secret that crosses is a SHA-256 (`hashSecretValue`), never a value.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Diagnostics
// ─────────────────────────────────────────────────────────────────────────────

/** The slice of a Zod issue this mapping reads (kept structural so v4 changes do not leak). */
export type ZodIssueLike = {
    readonly path: readonly PropertyKey[]
    readonly code: string
    readonly message: string
}

/** A Zod path in the document's own notation; an empty path is the root. */
export function diagnosticPath(path: readonly PropertyKey[]): string {
    if (path.length === 0) return '$'
    return path
        .map((part) =>
            typeof part === 'symbol'
                ? (part.description ?? 'symbol')
                : String(part)
        )
        .join('.')
}

/**
 * Turn a failed `safeParse` into typed diagnostics.
 *
 * The document is `z.unknown()` at the transport boundary, so an invalid file
 * is DATA: this is the only place it becomes what a screen renders. `code` is
 * Zod's own code (`invalid_type`, `too_small`, …), stable across runs.
 */
export function zodDiagnostics(
    issues: readonly ZodIssueLike[]
): DeclarativeDiagnostic[] {
    return issues.map((issue) => ({
        path: diagnosticPath(issue.path),
        code: issue.code,
        message: issue.message,
        severity: 'error',
    }))
}

/**
 * The hash of an invalid plan: the diagnostics ARE the plan when nothing can be
 * read. Deterministic, so the same broken file always answers the same hash.
 */
export function diagnosticsHash(
    diagnostics: readonly DeclarativeDiagnostic[]
): string {
    return hashSecretValue(stableStringify(diagnostics))
}

// ─────────────────────────────────────────────────────────────────────────────
// Secret references
// ─────────────────────────────────────────────────────────────────────────────

/** The stored subset of one secret reference (`declarative_plans.secret_references`). */
export type StoredSecretReference = {
    readonly name: string
    readonly ref: string
    readonly hash: string | null
    readonly present: boolean
}

/**
 * Stable hash of the plan the operator approves.
 *
 * It combines the manifest planner's hash with the secret facts, so a rotation
 * (a changed value hash) refuses an apply that was planned before it. Sorted by
 * name and built through `stableStringify`, so key order in the document cannot
 * move the hash.
 */
export function declarativePlanHash(
    innerPlanHash: string,
    references: readonly StoredSecretReference[]
): string {
    const secrets = [...references]
        .map(({ name, hash, present }) => ({ name, hash, present }))
        .sort((left, right) =>
            left.name < right.name ? -1 : left.name > right.name ? 1 : 0
        )
    return hashSecretValue(stableStringify({ inner: innerPlanHash, secrets }))
}

/** One `secret://<name>` value, where it is used in the document. */
export type SecretUsage = {
    readonly name: string
    readonly service: string
    readonly key: string
}

/**
 * Every `services[].env.<key>` whose value is a plain `secret://<name>`
 * string. `{ ref: … }` / `{ sync: false }` are resolved elsewhere and are not
 * registry references.
 */
export function secretReferenceUsages(document: unknown): SecretUsage[] {
    if (!isRecord(document) || !Array.isArray(document.services)) return []
    const usages: SecretUsage[] = []
    for (const [index, service] of document.services.entries()) {
        if (!isRecord(service)) continue
        const serviceName =
            typeof service.name === 'string' && service.name !== ''
                ? service.name
                : `services[${String(index)}]`
        if (!isRecord(service.env)) continue
        for (const [key, entry] of Object.entries(service.env)) {
            const parsed = parseSecretReference(entry)
            if (parsed === null) continue
            usages.push({ name: parsed.name, service: serviceName, key })
        }
    }
    return usages
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Deep-copy the document and replace every `secret://<name>` env value with the
 * planner's `{ sync: false, key }` form.
 *
 * The planner must never see the reference as a literal: apply would write the
 * string `secret://name` into the service environment (or, worse, adopt it as a
 * value the file owns). `sync: false` says "declared, owned elsewhere", which
 * is exactly the pointer semantics the registry provides.
 */
export function preprocessSecretReferences(document: unknown): unknown {
    const copy = deepCopy(document)
    if (!isRecord(copy) || !Array.isArray(copy.services)) return copy
    for (const service of copy.services) {
        if (!isRecord(service) || !isRecord(service.env)) continue
        for (const [key, entry] of Object.entries(service.env)) {
            if (parseSecretReference(entry) === null) continue
            service.env[key] = { sync: false, key }
        }
    }
    return copy
}

function deepCopy(value: unknown): unknown {
    if (typeof structuredClone === 'function') return structuredClone(value)
    return JSON.parse(JSON.stringify(value)) as unknown
}

/** The persisted form of the resolved references: no `usedBy`, no interaction with a value. */
export function storedSecretReferences(
    references: readonly {
        readonly name: string
        readonly ref: string
        readonly hash: string | null
        readonly present: boolean
    }[]
): StoredSecretReference[] {
    return references.map(({ name, ref, hash, present }) => ({
        name,
        ref,
        hash,
        present,
    }))
}

/** Names referenced by the document, in document order and deduplicated. */
export function referencedSecretNames(document: unknown): string[] {
    return collectSecretReferences(document).map((reference) => reference.name)
}

// ─────────────────────────────────────────────────────────────────────────────
// Environment matrix
// ─────────────────────────────────────────────────────────────────────────────

/** The environment columns a matrix cell needs. */
export type MatrixEnvironmentFacts = {
    readonly id: string
    readonly name: string
    readonly isActive: boolean
    readonly kind: MatrixEnvironment['kind']
}

/** One `environment_matrix_rows` declaration (shape only). */
export type MatrixMetadataFacts = {
    readonly environmentId: string
    readonly key: string
    readonly scope: MatrixScope
    readonly required: boolean
    readonly valueType: MatrixValueType
    readonly allowedValues: readonly string[]
    readonly secretRef: string | null
    readonly description: string | null
}

/** One environment-layer `environment_variables` row (a value; never returned for a secret). */
export type MatrixVariableFacts = {
    readonly key: string
    readonly value: string
    readonly isSecret: boolean
}

/** What the registry says about one `secret://<name>` binding. */
export type MatrixSecretFacts = {
    readonly hash: string | null
    readonly present: boolean
}

/** Rows a preview/save writes for ONE environment. */
export type MatrixDesiredRows = {
    readonly environmentId: string
    readonly rows: readonly MatrixRowInput[]
}

export type MatrixViewInput = {
    readonly projectId: string
    readonly environments: readonly MatrixEnvironmentFacts[]
    readonly metadata: readonly MatrixMetadataFacts[]
    readonly variables: ReadonlyMap<string, readonly MatrixVariableFacts[]>
    /** Registered secret names → value hash + presence. */
    readonly secrets: ReadonlyMap<string, MatrixSecretFacts>
    /** When set, this environment shows the rows a preview would write. */
    readonly desired?: MatrixDesiredRows
}

const compareText = (left: string, right: string): number =>
    left < right ? -1 : left > right ? 1 : 0

function groupMetadata(
    metadata: readonly MatrixMetadataFacts[]
): Map<string, Map<string, MatrixMetadataFacts>> {
    const byEnvironment = new Map<string, Map<string, MatrixMetadataFacts>>()
    for (const row of metadata) {
        const rows =
            byEnvironment.get(row.environmentId) ??
            new Map<string, MatrixMetadataFacts>()
        rows.set(row.key, row)
        byEnvironment.set(row.environmentId, rows)
    }
    return byEnvironment
}

function groupVariables(
    variables: ReadonlyMap<string, readonly MatrixVariableFacts[]>
): Map<string, Map<string, MatrixVariableFacts>> {
    const byEnvironment = new Map<string, Map<string, MatrixVariableFacts>>()
    for (const [environmentId, rows] of variables) {
        byEnvironment.set(
            environmentId,
            new Map(rows.map((row) => [row.key, row]))
        )
    }
    return byEnvironment
}

function problemKey(environmentId: string, key: string): string {
    return `${environmentId}\u0000${key}`
}

function pushDiagnostic(
    diagnostics: DeclarativeDiagnostic[],
    seen: Set<string>,
    diagnostic: DeclarativeDiagnostic
): void {
    const id = `${diagnostic.path}\u0000${diagnostic.code}\u0000${diagnostic.message}`
    if (seen.has(id)) return
    seen.add(id)
    diagnostics.push(diagnostic)
}

/**
 * Build the grid for every environment.
 *
 * Cells follow the declaration (`environment_matrix_rows`) when one exists, the
 * desired rows when this is a preview, and the defaults otherwise. Presence and
 * the hash come from the environment-layer variable — or, for a `secret://`
 * cell, from the registry binding, so the cell reflects whether the NAME
 * resolves rather than whether a pointer was copied.
 *
 * `validateMatrixRows` runs per environment so a required/type/allowed problem
 * is reported against the exact cell, and each problem also lands in the cell's
 * own `problems` list (a screen does not have to join the two).
 */
export function buildMatrixView(input: MatrixViewInput): MatrixView {
    const metadataByEnvironment = groupMetadata(input.metadata)
    const variablesByEnvironment = groupVariables(input.variables)
    const desiredByKey = new Map<string, MatrixRowInput>(
        (input.desired?.rows ?? []).map((row) => [row.key, row] as const)
    )
    const desiredEnvironmentId = input.desired?.environmentId ?? null

    const keys = new Set<string>()
    for (const rows of metadataByEnvironment.values()) {
        for (const key of rows.keys()) keys.add(key)
    }
    for (const rows of variablesByEnvironment.values()) {
        for (const key of rows.keys()) keys.add(key)
    }
    for (const key of desiredByKey.keys()) keys.add(key)
    const sortedKeys = [...keys].sort(compareText)

    const environments: MatrixEnvironment[] = input.environments.map(
        (environment) => ({
            id: environment.id,
            name: environment.name,
            paused: !environment.isActive,
            kind: environment.kind,
        })
    )

    const diagnostics: DeclarativeDiagnostic[] = []
    const seenDiagnostics = new Set<string>()
    const problems = new Map<string, string[]>()

    for (const environment of input.environments) {
        const declared =
            metadataByEnvironment.get(environment.id) ??
            new Map<string, MatrixMetadataFacts>()
        const variables =
            variablesByEnvironment.get(environment.id) ??
            new Map<string, MatrixVariableFacts>()
        const isDesired = environment.id === desiredEnvironmentId

        const rowShapes = sortedKeys.map((key) => {
            const desired = isDesired ? desiredByKey.get(key) : undefined
            const metadata = desired ?? declared.get(key)
            return {
                key,
                scope: metadata?.scope ?? 'runtime',
                required: metadata?.required ?? false,
                valueType: metadata?.valueType ?? 'string',
                allowedValues: [...(metadata?.allowedValues ?? [])],
                secretRef: metadata?.secretRef ?? null,
                value:
                    desired !== undefined &&
                    typeof desired.value === 'string' &&
                    desired.value !== ''
                        ? desired.value
                        : null,
                isSecret:
                    desired?.isSecret === true ||
                    (metadata?.secretRef ?? null) !== null,
            }
        })
        const cells = sortedKeys.map((key) => {
            const variable = variables.get(key)
            const metadata = isDesired
                ? (desiredByKey.get(key) ?? declared.get(key))
                : declared.get(key)
            return {
                key,
                present: metadata !== undefined || variable !== undefined,
                hasValue: variable !== undefined && variable.value.length > 0,
                value:
                    variable !== undefined && !variable.isSecret
                        ? variable.value
                        : null,
            }
        })

        const found = validateMatrixRows(rowShapes, cells)
        for (const diagnostic of found) {
            const match = /^rows\[(\d+)\]/.exec(diagnostic.path)
            const index = match === null ? 0 : Number(match[1])
            const key = sortedKeys[index]
            if (key === undefined) continue
            const list = problems.get(problemKey(environment.id, key)) ?? []
            list.push(diagnostic.message)
            problems.set(problemKey(environment.id, key), list)
            const keyedPath = diagnostic.path.replace(
                /^rows\[\d+\]/,
                `rows.${key}`
            )
            pushDiagnostic(diagnostics, seenDiagnostics, {
                ...diagnostic,
                path: `${keyedPath}.${environment.name}`,
            })
        }
    }

    const rows: MatrixRowView[] = sortedKeys.map((key) => ({
        key,
        cells: input.environments.map((environment): MatrixCell => {
            const declared =
                metadataByEnvironment.get(environment.id) ??
                new Map<string, MatrixMetadataFacts>()
            const variables =
                variablesByEnvironment.get(environment.id) ??
                new Map<string, MatrixVariableFacts>()
            const isDesired = environment.id === desiredEnvironmentId
            const desired = isDesired ? desiredByKey.get(key) : undefined
            const metadata = desired ?? declared.get(key)
            const variable = variables.get(key)
            const secretRef = metadata?.secretRef ?? null
            const secret =
                secretRef === null ? null : parseSecretReference(secretRef)
            const binding =
                secret === null ? undefined : input.secrets.get(secret.name)
            const inlineValue =
                desired !== undefined &&
                typeof desired.value === 'string' &&
                desired.value !== ''
                    ? desired.value
                    : null
            const isSecret =
                desired?.isSecret === true ||
                secretRef !== null ||
                variable?.isSecret === true
            const hasValue =
                binding !== undefined
                    ? binding.present
                    : variable !== undefined
                      ? variable.value.length > 0
                      : inlineValue !== null
            const hash =
                binding !== undefined
                    ? binding.hash
                    : variable !== undefined
                      ? hashSecretValue(variable.value)
                      : inlineValue !== null
                        ? hashSecretValue(inlineValue)
                        : null
            const cellProblems = [
                ...(problems.get(problemKey(environment.id, key)) ?? []),
            ]
            if (secret !== null && binding === undefined) {
                const message = `Secret reference "secret://${secret.name}" is not registered; apply will not write a value.`
                cellProblems.push(message)
                pushDiagnostic(diagnostics, seenDiagnostics, {
                    path: `rows.${key}.${environment.name}.secretRef`,
                    code: 'secret_reference_missing',
                    message,
                    severity: 'error',
                })
            }
            return {
                environmentId: environment.id,
                present: metadata !== undefined || variable !== undefined,
                hasValue,
                masked: isSecret,
                hash,
                value: isSecret
                    ? null
                    : (inlineValue ?? variable?.value ?? null),
                scope: metadata?.scope ?? 'runtime',
                required: metadata?.required ?? false,
                valueType: metadata?.valueType ?? 'string',
                allowedValues: [...(metadata?.allowedValues ?? [])],
                secretRef,
                problems: cellProblems,
            }
        }),
    }))

    return {
        projectId: input.projectId,
        environments,
        rows,
        diagnostics,
        hash: matrixHash(rows),
    }
}

/** The current rows `matrixDiff` compares a desired set against; a value is a hash. */
export function matrixCurrentRows(
    metadata: readonly MatrixMetadataFacts[],
    variables: readonly MatrixVariableFacts[]
): MatrixCurrentRow[] {
    const declared = new Map(metadata.map((row) => [row.key, row] as const))
    const values = new Map(variables.map((row) => [row.key, row] as const))
    const keys = [...new Set([...declared.keys(), ...values.keys()])].sort(
        compareText
    )
    return keys.map((key) => {
        const declaration = declared.get(key)
        const variable = values.get(key)
        return {
            key,
            scope: declaration?.scope ?? 'runtime',
            required: declaration?.required ?? false,
            valueType: declaration?.valueType ?? 'string',
            allowedValues: [...(declaration?.allowedValues ?? [])],
            secretRef: declaration?.secretRef ?? null,
            description: declaration?.description ?? null,
            valueHash:
                variable === undefined ? null : hashSecretValue(variable.value),
            present: declaration !== undefined || variable !== undefined,
            hasValue: variable !== undefined && variable.value.length > 0,
        }
    })
}

/** The field-name diff of a matrix write; never a value. */
export function matrixChanges(
    desired: readonly MatrixRowInput[],
    metadata: readonly MatrixMetadataFacts[],
    variables: readonly MatrixVariableFacts[]
): MatrixDiffEntry[] {
    return matrixDiff(desired, matrixCurrentRows(metadata, variables))
}

/**
 * A source environment rendered as desired rows, for a copy.
 *
 * `value` is the row's current value. It stays in memory: the view masks a
 * secret cell and nothing on the wire carries a value except a caller-supplied
 * write-only field.
 */
export function matrixRowsFromEnvironment(
    metadata: readonly MatrixMetadataFacts[],
    variables: readonly MatrixVariableFacts[]
): MatrixRowInput[] {
    const declared = new Map(metadata.map((row) => [row.key, row] as const))
    const values = new Map(variables.map((row) => [row.key, row] as const))
    const keys = [...new Set([...declared.keys(), ...values.keys()])].sort(
        compareText
    )
    return keys.map((key) => {
        const declaration = declared.get(key)
        const variable = values.get(key)
        const secretRef = declaration?.secretRef ?? null
        return {
            key,
            scope: declaration?.scope ?? 'runtime',
            required: declaration?.required ?? false,
            valueType: declaration?.valueType ?? 'string',
            allowedValues: [...(declaration?.allowedValues ?? [])],
            secretRef,
            value: variable?.value ?? null,
            isSecret: secretRef !== null || variable?.isSecret === true,
            description: declaration?.description ?? null,
        }
    })
}
