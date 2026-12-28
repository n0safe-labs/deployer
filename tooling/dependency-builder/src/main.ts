import { writeSync, fsyncSync } from 'node:fs'

import 'reflect-metadata'

import { CommandFactory } from 'nest-commander'

import {
    hasProperty,
    isObjectWithMessage,
} from '@n0safe-labs/type-guards'

import { formatFatalError } from './core/errors'
import { DependencyBuilderModule } from './modules/dependency-builder.module'

/**
 * Entry point for the dependency-builder CLI.
 *
 * This process is the single owner of internal workspace package builds in the
 * dev stack. It discovers which applications compose has enabled, computes the
 * union of the internal packages they need, publishes those artifacts from the
 * IMAGE into the shared volume, and then stays in Turbo watch mode.
 *
 * ── THE IMAGE ALREADY BUILT THEM ────────────────────────────────────────────
 * The Dockerfile runs a full `turbo run build`, so by the time this process
 * starts every package is built. Its job is to PUBLISH that work — adopt the
 * image's `dist/` trees into the volume and open the gate — not to repeat it.
 * A build only runs when something is genuinely missing (a partial volume, a
 * host run, a package the image did not know about).
 *
 * It is a Nest + nest-commander app for the same reason `apps/api`'s CLI is: the
 * build orchestration has real dependencies (a discovery service, a planner, a
 * Turbo runner) that are easier to reason about as injected providers than as
 * free functions, and the repo already standardises on that shape.
 */

/** Was this thrown by commander to report `--help`? Not a failure. */
function isHelpDisplayed(err: unknown): boolean {
    return (
        isObjectWithMessage(err) &&
        hasProperty(err, 'code') &&
        err.code === 'commander.helpDisplayed'
    )
}

/**
 * Write the whole buffer to `fd`, looping over partial writes.
 *
 * `process.exit` does not flush async streams, and a logger that drops its last
 * bytes leaves the fatal line concatenated with the next process line. Writing
 * synchronously to the fd and fsyncing stdout/stderr before exiting guarantees a
 * complete newline-terminated diagnostic.
 */
function writeAllSync(fd: number, data: Buffer): void {
    let offset = 0
    while (offset < data.length) {
        const written = writeSync(fd, data, offset, data.length - offset)
        if (written <= 0) {
            throw new Error(`writeSync(${String(fd)}) made no progress`)
        }
        offset += written
    }
}

/** Emit a complete fatal diagnostic synchronously, then exit non-zero. */
function fatal(err: unknown): never {
    const text = formatFatalError(err)
    try {
        const bytes = Buffer.from(text, 'utf8')
        try {
            writeAllSync(2, bytes)
        } catch {
            // Fallback: try stdout directly, then async stream as a last resort.
            try {
                writeAllSync(1, bytes)
            } catch {
                try {
                    process.stderr.write(text)
                } catch {
                    // Nothing left to report to.
                }
            }
        }
        try {
            fsyncSync(1)
        } catch {
            // stdout may be a pipe/closed; best effort only.
        }
        try {
            fsyncSync(2)
        } catch {
            // stderr may be a pipe/closed; best effort only.
        }
    } finally {
        process.exit(1)
    }
}

async function bootstrap(): Promise<void> {
    try {
        await CommandFactory.run(DependencyBuilderModule, {
            logger: ['error', 'warn', 'log'],
            errorHandler: (err: unknown) => {
                // Commander exits through this handler for `--help`; that is not
                // a failure, so it must not be reported as one.
                if (isHelpDisplayed(err)) {
                    process.exit(0)
                }

                fatal(err)
            },
            // nest-commander sends command-runner rejections here (not through
            // `errorHandler`), and its default merely does an async
            // `stderr.write(err.toString())` — no newline, exit code 0. Use the
            // same synchronous complete-line fatal path for both.
            serviceErrorHandler: (err: unknown) => {
                if (isHelpDisplayed(err)) {
                    process.exit(0)
                }
                fatal(err)
            },
        })
    } catch (err: unknown) {
        fatal(err)
    }
}

// Not a top-level `await`: this package is built to both ESM and CJS, and CJS
// has no top-level await. The floating promise is deliberate — `bootstrap`
// owns every exit path and never resolves into a state worth awaiting.
void bootstrap()
