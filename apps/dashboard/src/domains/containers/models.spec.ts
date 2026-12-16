import { describe, expect, it } from 'vitest'

import {
    applyContainerFileEditDraft,
    base64ToBytes,
    bytesToBase64,
    containerFileEditFromContent,
    isContainerFileEditDirty,
    markContainerFileEditSaved,
    MAX_CONTAINER_UPLOAD_BYTES,
    prepareContainerUpload,
    resetContainerFileEdit,
    terminalHistoryTimeline,
    validateContainerUpload,
} from './models'

describe('container upload model', () => {
    it('round-trips arbitrary binary bytes through base64', () => {
        const bytes = new Uint8Array([0, 1, 127, 128, 254, 255])
        const encoded = bytesToBase64(bytes)
        expect(encoded).toBe('AAF/gP7/')
        expect([...base64ToBytes(encoded)]).toEqual([...bytes])
        expect(bytesToBase64(new Uint8Array())).toBe('')
    })

    it('validates size and name then encodes text as utf8 and binary as base64', async () => {
        expect(
            validateContainerUpload({
                name: 'a.txt',
                type: 'text/plain',
                size: MAX_CONTAINER_UPLOAD_BYTES + 1,
            })
        ).toContain('upload limit')
        expect(
            validateContainerUpload({
                name: 'dir/a.txt',
                type: 'text/plain',
                size: 1,
            })
        ).toContain('path separator')
        expect(
            validateContainerUpload({
                name: 'a.png',
                type: 'image/png',
                size: 10,
            })
        ).toBeNull()

        const text = await prepareContainerUpload({
            name: 'readme.md',
            type: 'text/markdown',
            size: 5,
            text: () => Promise.resolve('hello'),
            arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
        })
        expect(text).toEqual({
            content: 'hello',
            encoding: 'utf8',
            byteLength: 5,
        })

        const binary = await prepareContainerUpload({
            name: 'image.png',
            type: 'image/png',
            size: 3,
            text: () => Promise.resolve('never'),
            arrayBuffer: () =>
                Promise.resolve(new Uint8Array([0, 255, 1]).buffer),
        })
        expect(binary).toEqual({
            content: 'AP8B',
            encoding: 'base64',
            byteLength: 3,
        })

        await expect(
            prepareContainerUpload({
                name: 'huge.bin',
                type: 'application/octet-stream',
                size: MAX_CONTAINER_UPLOAD_BYTES + 1,
                text: () => Promise.resolve(''),
                arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
            })
        ).rejects.toThrow(/upload limit/)
    })
})

describe('container file edit model', () => {
    it('tracks dirty state, reset and save transitions', () => {
        const initial = containerFileEditFromContent('one\ntwo\n')
        expect(isContainerFileEditDirty(initial)).toBe(false)

        const edited = applyContainerFileEditDraft(initial, 'one\nchanged\n')
        expect(isContainerFileEditDirty(edited)).toBe(true)
        expect(resetContainerFileEdit(edited)).toEqual({
            baseline: 'one\ntwo\n',
            draft: 'one\ntwo\n',
        })
        const saved = markContainerFileEditSaved(edited)
        expect(saved).toEqual({
            baseline: 'one\nchanged\n',
            draft: 'one\nchanged\n',
        })
        expect(isContainerFileEditDirty(saved)).toBe(false)
    })
})

describe('terminal history replay model', () => {
    it('renders sequence, type, safety flags and payload per event', () => {
        expect(
            terminalHistoryTimeline([
                {
                    sequence: 1,
                    type: 'input',
                    data: 'echo [REDACTED]',
                    truncated: false,
                    redacted: true,
                    exitCode: null,
                },
                {
                    sequence: 2,
                    type: 'exit',
                    data: 'Session closed',
                    truncated: true,
                    redacted: true,
                    exitCode: 0,
                },
            ])
        ).toBe(
            '[1] input (redacted): echo [REDACTED]\n[2] exit (redacted, truncated, exit=0): Session closed'
        )
    })
})
