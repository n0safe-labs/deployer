import { createHash } from 'node:crypto'
import { lstat, mkdir, realpath, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import {
    servicePatchPathIssue,
    servicePatchesSchema,
    type ServicePatch,
} from '@deployer/contracts-entities'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

/**
 * FEAT-046: apply a service's file overlays to the checked-out build context.
 *
 * This runs AFTER the clone/extraction and BEFORE builder detection, so a
 * patch can add the Dockerfile (or compose file, nginx config, static publish
 * file) that decides how the image is built. It never writes outside the
 * context: every path is resolved against the checkout, `..`/absolute/drive
 * forms are refused by the contract, and each existing component is checked so
 * a symlink cannot carry the write out of the workspace. A target that is a
 * directory is refused rather than replaced.
 *
 * The result records identity only (`path`, byte size, SHA-256); the content
 * never enters a manifest or a log. Any failure fails the build, so a half-
 * applied overlay is never handed to a builder.
 */
export type AppliedServicePatch = {
    readonly path: string
    readonly sizeBytes: number
    readonly sha256: string
}

/** Identity of one overlay, safe to seal into a manifest or a deployment log. */
export function summarizeServicePatch(
    patch: ServicePatch
): AppliedServicePatch {
    const bytes = Buffer.byteLength(patch.content, 'utf8')
    return {
        path: patch.path,
        sizeBytes: bytes,
        sha256: createHash('sha256').update(patch.content).digest('hex'),
    }
}

export function summarizeServicePatches(
    patches: readonly ServicePatch[]
): AppliedServicePatch[] {
    return patches.map(summarizeServicePatch)
}

/** A readable, content-free reason for a rejected overlay list. */
export function servicePatchesInvalidReason(error: {
    issues: { path: PropertyKey[]; message: string }[]
}): string {
    const details = error.issues
        .map((issue) => {
            const field = issue.path.map(String).join('.')
            return field.length > 0
                ? `${field}: ${issue.message}`
                : issue.message
        })
        .join('; ')
    return `Service file patches are invalid: ${details}`
}

/**
 * Apply every patch, in the saved order, and return their identity. The
 * caller seals the summaries into the release manifest.
 */
export function applyServicePatches(input: {
    buildContextPath: string
    patches: readonly ServicePatch[]
}): Effect.Effect<AppliedServicePatch[], RuntimeInvalid> {
    return Effect.gen(function* () {
        const parsed = servicePatchesSchema.safeParse(input.patches)
        if (!parsed.success) {
            return yield* new RuntimeInvalid({
                reason: servicePatchesInvalidReason(parsed.error),
            })
        }
        const root = path.resolve(input.buildContextPath)
        const rootReal = yield* fromAbortable(
            async (signal) => {
                // realpath has no AbortSignal, so guard before and after:
                // an interrupted fiber stops as soon as the call returns.
                signal.throwIfAborted()
                const resolved = await realpath(root)
                signal.throwIfAborted()
                return resolved
            },
            (cause) =>
                new RuntimeInvalid({
                    reason: `The build context '${input.buildContextPath}' cannot be resolved: ${errorText(cause)}`,
                })
        )

        const applied: AppliedServicePatch[] = []
        for (const patch of parsed.data) {
            const summary = yield* fromAbortable(
                (signal) =>
                    writeServicePatch({ root, rootReal, patch }, signal),
                (cause) =>
                    new RuntimeInvalid({
                        reason: `Service file patch '${patch.path}' could not be applied: ${errorText(cause)}`,
                    })
            )
            applied.push(summary)
        }
        return applied
    })
}

async function writeServicePatch(
    input: {
        root: string
        rootReal: string
        patch: ServicePatch
    },
    signal: AbortSignal
): Promise<AppliedServicePatch> {
    signal.throwIfAborted()

    const issue = servicePatchPathIssue(input.patch.path)
    if (issue !== null) {
        throw new Error(issue)
    }

    const segments = input.patch.path
        .split('/')
        .filter((segment) => segment !== '' && segment !== '.')
    const target = path.resolve(input.root, ...segments)
    if (!isWithin(input.root, target)) {
        throw new Error('the path resolves outside the build context')
    }

    let current = input.root
    for (const [index, segment] of segments.entries()) {
        signal.throwIfAborted()
        const last = index === segments.length - 1
        const next = path.join(current, segment)
        const info = await lstatOrNull(next)
        signal.throwIfAborted()

        if (info === null) {
            current = next
            continue
        }
        if (info.isSymbolicLink()) {
            const followedReal = await realpath(next)
            signal.throwIfAborted()
            if (!isWithin(input.rootReal, followedReal)) {
                throw new Error(
                    'the path resolves through a symlink outside the build context'
                )
            }
            const followed = await stat(next)
            signal.throwIfAborted()
            if (last) {
                if (followed.isDirectory()) {
                    throw new Error('a patch cannot overwrite a directory')
                }
                if (!followed.isFile()) {
                    throw new Error('a patch must target a regular file')
                }
            } else if (!followed.isDirectory()) {
                throw new Error('a path component is not a directory')
            }
            current = followedReal
            continue
        }
        if (info.isDirectory()) {
            if (last) {
                throw new Error('a patch cannot overwrite a directory')
            }
            current = next
            continue
        }
        if (!info.isFile()) {
            throw new Error('a patch must target a regular file')
        }
        if (!last) {
            throw new Error('a path component is not a directory')
        }
        current = next
    }

    // Parent directories may be created; the check above already proved every
    // existing component stays inside the context, and this re-checks the real
    // path mkdir is about to use.
    const parent = path.dirname(current)
    signal.throwIfAborted()
    await mkdir(parent, { recursive: true })
    signal.throwIfAborted()
    const parentReal = await realpath(parent)
    signal.throwIfAborted()
    if (
        parentReal !== input.rootReal &&
        !isWithin(input.rootReal, parentReal)
    ) {
        throw new Error(
            'the parent directory resolves outside the build context'
        )
    }

    await writeFile(current, input.patch.content, { encoding: 'utf8', signal })

    const writtenReal = await realpath(current)
    signal.throwIfAborted()
    if (!isWithin(input.rootReal, writtenReal)) {
        throw new Error('the file resolves outside the build context')
    }
    const written = await stat(current)
    signal.throwIfAborted()
    if (!written.isFile()) {
        throw new Error('the patch did not produce a regular file')
    }
    return summarizeServicePatch(input.patch)
}

async function lstatOrNull(candidate: string) {
    try {
        return await lstat(candidate)
    } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code === 'ENOENT') {
            return null
        }
        throw cause
    }
}

/** True when `child` is strictly below `parent` (the parent itself is not a file). */
function isWithin(parent: string, child: string): boolean {
    const relative = path.relative(parent, child)
    return (
        relative !== '' &&
        relative !== '..' &&
        !relative.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(relative)
    )
}

function errorText(cause: unknown): string {
    return cause instanceof Error ? cause.message : String(cause)
}
