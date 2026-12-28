export type ZipFiles = Record<string, string | Uint8Array | Blob>

/**
 * Build a zip archive from in-memory entries.
 *
 * Bun normalises entry names (resolves `.`/`..`, strips leading `/` and converts
 * backslashes to `/`), rejects NUL bytes and rejects collisions after
 * normalisation. `ponytail:` in-memory deflated zip only; add entry mode or
 * compression options when callers need them.
 */
export const createZip = async (files: ZipFiles): Promise<Uint8Array> =>
    new Bun.Archive(files, { format: 'zip' }).bytes()

/** Write a zip archive to `path`, resolving with the number of bytes written. */
export const writeZip = async (
    path: string,
    files: ZipFiles
): Promise<number> => Bun.write(path, new Bun.Archive(files, { format: 'zip' }))
