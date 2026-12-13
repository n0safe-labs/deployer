import { gunzipSync } from 'node:zlib'

import { describe, expect, it } from 'vitest'

import { buildDiagnosticArchive, readDiagnosticArchive } from './archive'

const MTIME = 1_700_000_000

function walkTar(
    tar: Buffer
): { name: string; size: number; content: Buffer }[] {
    const files: { name: string; size: number; content: Buffer }[] = []
    let offset = 0
    while (offset + 512 <= tar.length) {
        const header = tar.subarray(offset, offset + 512)
        if (header.every((byte) => byte === 0)) break
        const name = header
            .subarray(0, 100)
            .toString('utf8')
            .replace(/\0.*$/s, '')
        const size = parseInt(
            header
                .subarray(124, 136)
                .toString('latin1')
                .replace(/\0.*$/s, '')
                .trim() || '0',
            8
        )
        const mtime = parseInt(
            header
                .subarray(136, 148)
                .toString('latin1')
                .replace(/\0.*$/s, '')
                .trim() || '0',
            8
        )
        expect(mtime).toBe(MTIME)
        // Recompute the header checksum with the field as spaces.
        const checkField = Buffer.from(header.subarray(148, 156))
        header.fill(0x20, 148, 156)
        let sum = 0
        for (const byte of header) sum += byte
        const stored = parseInt(
            checkField.toString('latin1').replace(/\0.*$/s, '').trim(),
            8
        )
        expect(stored).toBe(sum)
        const data = tar.subarray(offset + 512, offset + 512 + size)
        // Padding to the next 512 boundary must be zeros.
        const paddedEnd = offset + 512 + Math.ceil(size / 512) * 512
        expect(
            tar.subarray(offset + 512 + size, paddedEnd).every((b) => b === 0)
        ).toBe(true)
        files.push({ name, size, content: Buffer.from(data) })
        offset = paddedEnd
    }
    return files
}

describe('buildDiagnosticArchive', () => {
    it('writes a deterministic ustar tar.gz with byte-exact contents', async () => {
        const files = [
            { path: 'bundle.json', content: '{"a":1}' },
            {
                path: 'sections/versions.json',
                content: Buffer.from([0, 1, 2, 255]),
            },
            { path: 'sections/config.json', content: 'x'.repeat(513) },
        ]
        const first = await buildDiagnosticArchive(files, MTIME)
        const second = await buildDiagnosticArchive(files, MTIME)
        expect(second.equals(first)).toBe(true)

        const tar = gunzipSync(first)
        expect(tar.length % 512).toBe(0)
        // Two zero end blocks close the archive.
        expect(tar.subarray(tar.length - 1024).every((b) => b === 0)).toBe(true)

        const walked = walkTar(Buffer.from(tar))
        expect(walked.map((f) => f.name)).toEqual(files.map((f) => f.path))
        expect(walked[0]?.content.toString('utf8')).toBe('{"a":1}')
        expect([...(walked[1]?.content ?? [])]).toEqual([0, 1, 2, 255])
        expect(walked[2]?.content.toString('utf8')).toBe('x'.repeat(513))
    })

    it('round-trips through readDiagnosticArchive', async () => {
        const archive = await buildDiagnosticArchive(
            [{ path: 'bundle.json', content: '{"ok":true}' }],
            MTIME
        )
        const read = readDiagnosticArchive(archive)
        expect(read.get('bundle.json')?.toString('utf8')).toBe('{"ok":true}')
    })

    it('refuses a path longer than the ustar name field', async () => {
        await expect(
            buildDiagnosticArchive(
                [{ path: 'x'.repeat(101), content: 'a' }],
                MTIME
            )
        ).rejects.toThrow(/100 characters/)
    })
})
