import { Context, Layer } from 'effect'

import { LiveFileSystem } from './live'
import { MemoryFileSystem } from './memory'

import type { FileSystemShape } from './types'

/**
 * Filesystem port. `live` is the real filesystem (see `live.ts`); `test` is a behaviour-faithful
 * in-memory tree (see `memory.ts`).
 */
export class FileSystem extends Context.Service<FileSystem, FileSystemShape>()(
    'infra/FileSystem'
) {
    static readonly live = LiveFileSystem

    static readonly layer: Layer.Layer<FileSystem> = Layer.succeed(
        FileSystem,
        FileSystem.of(new FileSystem.live())
    )

    static readonly test = (): {
        readonly layer: Layer.Layer<FileSystem>
        readonly files: Map<string, { bytes: Uint8Array; mode: number }>
        readonly dirs: Set<string>
    } => {
        const memory = new MemoryFileSystem()
        return {
            layer: Layer.succeed(FileSystem, FileSystem.of(memory)),
            files: memory.files,
            dirs: memory.dirs,
        }
    }
}
