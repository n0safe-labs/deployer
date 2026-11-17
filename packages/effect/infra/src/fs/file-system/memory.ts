import { Effect } from 'effect'

import { FsError } from './errors'
import { dirname, normalize } from './helpers'

import type { FileSystemShape } from './types'

/**
 * An in-memory tree with the same errors and create-only semantics as the live filesystem, for
 * specs. `realpath` is the identity: this tree has no symlinks.
 */
export class MemoryFileSystem implements FileSystemShape {
    readonly files = new Map<string, { bytes: Uint8Array; mode: number }>()
    readonly dirs = new Set<string>(['/'])
    private counter = 0

    private err(op: string, path: string, kind: FsError['kind']): FsError {
        return new FsError({
            op,
            path,
            kind,
            message: `${op} ${path}: ${kind}`,
        })
    }

    private ensureParents(path: string): void {
        let current = ''
        for (const part of dirname(path).split('/').filter(Boolean)) {
            current += `/${part}`
            this.dirs.add(current)
        }
    }

    readFile(
        path: string,
        options?: { readonly maxBytes?: number }
    ): ReturnType<FileSystemShape['readFile']> {
        const file = this.files.get(normalize(path))
        if (file === undefined)
            return Effect.fail(this.err('readFile', path, 'NotFound'))
        if (
            options?.maxBytes !== undefined &&
            file.bytes.length > options.maxBytes
        ) {
            return Effect.fail(this.err('readFile', path, 'TooLarge'))
        }
        return Effect.succeed(file.bytes)
    }

    kindOf(path: string): ReturnType<FileSystemShape['kindOf']> {
        const p = normalize(path)
        return Effect.succeed(
            this.files.has(p)
                ? 'file'
                : this.dirs.has(p)
                  ? 'directory'
                  : undefined
        )
    }

    size(path: string): ReturnType<FileSystemShape['size']> {
        const file = this.files.get(normalize(path))
        return file === undefined
            ? Effect.fail(this.err('size', path, 'NotFound'))
            : Effect.succeed(file.bytes.length)
    }

    mkdirp(path: string): ReturnType<FileSystemShape['mkdirp']> {
        return Effect.sync(() => {
            const p = normalize(path)
            this.ensureParents(`${p}/x`)
            this.dirs.add(p)
        })
    }

    writeFileExclusive(
        path: string,
        bytes: Uint8Array,
        options?: { readonly mode?: number }
    ): ReturnType<FileSystemShape['writeFileExclusive']> {
        return Effect.suspend(() => {
            const p = normalize(path)
            if (this.files.has(p) || this.dirs.has(p))
                return Effect.fail(
                    this.err('writeFileExclusive', path, 'AlreadyExists')
                )
            if (!this.dirs.has(dirname(p)))
                return Effect.fail(
                    this.err('writeFileExclusive', path, 'NotFound')
                )
            this.files.set(p, {
                bytes: new Uint8Array(bytes),
                mode: options?.mode ?? 0o644,
            })
            return Effect.void
        })
    }

    realpath(path: string): ReturnType<FileSystemShape['realpath']> {
        const p = normalize(path)
        return this.files.has(p) || this.dirs.has(p)
            ? Effect.succeed(p)
            : Effect.fail(this.err('realpath', path, 'NotFound'))
    }

    readdir(path: string): ReturnType<FileSystemShape['readdir']> {
        const p = normalize(path)
        if (!this.dirs.has(p))
            return Effect.fail(this.err('readdir', path, 'NotFound'))
        const prefix = p === '/' ? '/' : `${p}/`
        const names = new Set<string>()
        for (const entry of [...this.files.keys(), ...this.dirs]) {
            if (entry === p || !entry.startsWith(prefix)) continue
            const name = entry.slice(prefix.length).split('/')[0]
            if (name !== undefined) names.add(name)
        }
        return Effect.succeed([...names].sort())
    }

    remove(
        path: string,
        options?: { readonly recursive?: boolean }
    ): ReturnType<FileSystemShape['remove']> {
        return Effect.suspend(() => {
            const p = normalize(path)
            const prefix = `${p}/`
            const children = [...this.files.keys(), ...this.dirs].filter((e) =>
                e.startsWith(prefix)
            )
            if (children.length > 0 && options?.recursive !== true)
                return Effect.fail(this.err('remove', path, 'NotEmpty'))
            for (const child of children) {
                this.files.delete(child)
                this.dirs.delete(child)
            }
            if (!this.files.delete(p) && !this.dirs.delete(p))
                return Effect.fail(this.err('remove', path, 'NotFound'))
            return Effect.void
        })
    }

    makeTempDirectory(
        prefix: string
    ): ReturnType<FileSystemShape['makeTempDirectory']> {
        return Effect.acquireRelease(
            Effect.sync(() => {
                const dir = `/tmp/${prefix}${String(++this.counter)}`
                this.ensureParents(`${dir}/x`)
                this.dirs.add(dir)
                return dir
            }),
            (dir) =>
                Effect.sync(() => {
                    for (const entry of [...this.files.keys(), ...this.dirs]) {
                        if (entry === dir || entry.startsWith(`${dir}/`)) {
                            this.files.delete(entry)
                            this.dirs.delete(entry)
                        }
                    }
                })
        )
    }
}
