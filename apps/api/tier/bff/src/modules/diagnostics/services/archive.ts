import { gunzipSync, gzipSync } from 'node:zlib'

/**
 * A deterministic `.tar.gz` for diagnostic bundles — pure, no I/O.
 *
 * Hand-rolled ustar (512-byte headers, octal fields, checksum, two zero end
 * blocks) gzipped at level 6 with a zero gzip mtime, so the same files at the
 * same `mtimeSeconds` always produce the same bytes — and therefore the same
 * SHA-256 a download can be checked against.
 */

export type DiagnosticArchiveFile = {
    readonly path: string
    readonly content: string | Buffer
}

const BLOCK = 512
const NAME_MAX = 100

function octal(value: number, width: number): string {
    // width includes the trailing NUL, like tar's numeric fields.
    const digits = Math.trunc(value).toString(8)
    if (digits.length > width - 1) {
        throw new Error(`archive field overflow: ${String(value)}`)
    }
    return digits.padStart(width - 1, '0') + '\0'
}

function headerFor(
    file: DiagnosticArchiveFile,
    bytes: Buffer,
    mtimeSeconds: number
): Buffer {
    if (Buffer.byteLength(file.path, 'utf8') > NAME_MAX) {
        throw new Error(
            `diagnostic archive path exceeds ${String(NAME_MAX)} characters: ${file.path}`
        )
    }
    const header = Buffer.alloc(BLOCK, 0)
    header.write(file.path, 0, NAME_MAX, 'utf8')
    header.write(octal(0o644, 8), 100, 'latin1')
    header.write(octal(0, 8), 108, 'latin1')
    header.write(octal(0, 8), 116, 'latin1')
    header.write(octal(bytes.length, 12), 124, 'latin1')
    header.write(octal(mtimeSeconds, 12), 136, 'latin1')
    // Checksum field is spaces while the sum is computed.
    header.fill(0x20, 148, 156)
    header.write('0', 156, 'latin1')
    header.write('ustar\0', 257, 'latin1')
    header.write('00', 263, 'latin1')
    header.write('deployer', 265, 'utf8')
    header.write('deployer', 297, 'utf8')
    header.write(octal(0, 8), 329, 'latin1')
    header.write(octal(0, 8), 337, 'latin1')
    let sum = 0
    for (const byte of header) sum += byte
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'latin1')
    return header
}

export async function buildDiagnosticArchive(
    files: readonly DiagnosticArchiveFile[],
    mtimeSeconds: number
): Promise<Buffer> {
    const parts: Buffer[] = []
    for (const file of files) {
        const bytes =
            typeof file.content === 'string'
                ? Buffer.from(file.content, 'utf8')
                : file.content
        parts.push(headerFor(file, bytes, mtimeSeconds), bytes)
        const padding = (BLOCK - (bytes.length % BLOCK)) % BLOCK
        if (padding > 0) parts.push(Buffer.alloc(padding, 0))
    }
    parts.push(Buffer.alloc(2 * BLOCK, 0))
    const gzipped = gzipSync(Buffer.concat(parts), { level: 6 })
    // Pin the gzip header mtime (bytes 4-7) to zero: the header is not covered
    // by the trailer CRC, so this keeps the bytes deterministic across runs.
    gzipped.writeUInt32LE(0, 4)
    return await Promise.resolve(gzipped)
}

/**
 * Read an archive this module wrote: gunzip, then walk 512-byte blocks.
 * Used to reconstruct a bundle from stored bytes (`bundle.json`) when the
 * schema carries no payload column.
 */
export function readDiagnosticArchive(
    buffer: Buffer
): ReadonlyMap<string, Buffer> {
    const tar = gunzipSync(buffer)
    const files = new Map<string, Buffer>()
    let offset = 0
    while (offset + BLOCK <= tar.length) {
        const header = tar.subarray(offset, offset + BLOCK)
        if (header.every((byte) => byte === 0)) break
        const name = header
            .subarray(0, NAME_MAX)
            .toString('utf8')
            .replace(/\0.*$/s, '')
        const prefix = header
            .subarray(345, 500)
            .toString('utf8')
            .replace(/\0.*$/s, '')
        const path = prefix === '' ? name : `${prefix}/${name}`
        const sizeText = header
            .subarray(124, 136)
            .toString('latin1')
            .replace(/\0.*$/s, '')
            .trim()
        const size = sizeText === '' ? 0 : parseInt(sizeText, 8)
        const dataStart = offset + BLOCK
        files.set(path, Buffer.from(tar.subarray(dataStart, dataStart + size)))
        offset = dataStart + Math.ceil(size / BLOCK) * BLOCK
    }
    return files
}
