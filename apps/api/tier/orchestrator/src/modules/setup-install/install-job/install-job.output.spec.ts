import { describe, expect, it } from 'vitest'

import {
    InstallJobOutputParser,
    judgeInstallRun,
    parseInstallJobLine,
    parseInstallJobOutput,
    type InstallJobLine,
} from './install-job.output'

const json = (value: unknown): string => JSON.stringify(value)

describe('parseInstallJobLine', () => {
    it('parses a step line, with and without detail', () => {
        expect(
            parseInstallJobLine(
                json({
                    type: 'step',
                    id: 'run_migrations',
                    status: 'in_progress',
                    detail: '12 migrations',
                })
            )
        ).toEqual({
            type: 'step',
            id: 'run_migrations',
            status: 'in_progress',
            detail: '12 migrations',
        })
        expect(
            parseInstallJobLine(
                json({ type: 'step', id: 'ensure_empty', status: 'skipped' })
            )
        ).toEqual({ type: 'step', id: 'ensure_empty', status: 'skipped' })
    })

    it('parses log, done and failed lines', () => {
        expect(
            parseInstallJobLine(
                json({ type: 'log', stepId: 'seed_initial_data', line: 'x' })
            )
        ).toEqual({ type: 'log', stepId: 'seed_initial_data', line: 'x' })
        expect(parseInstallJobLine(json({ type: 'done' }))).toEqual({
            type: 'done',
        })
        expect(
            parseInstallJobLine(
                json({
                    type: 'failed',
                    stepId: 'run_migrations',
                    reason: 'boom',
                })
            )
        ).toEqual({ type: 'failed', stepId: 'run_migrations', reason: 'boom' })
    })

    it('gives a failed line without a reason a default one', () => {
        expect(parseInstallJobLine(json({ type: 'failed' }))).toEqual({
            type: 'failed',
            reason: 'the install job reported a failure',
        })
    })

    it.each([
        'Welcome to bun 1.2',
        '',
        '   ',
        '{not json',
        '[1,2,3]',
        '"a string"',
        json({ type: 'unknown' }),
        json({ type: 'step', id: 'finalize', status: 'completed' }),
        json({ type: 'step', id: 'run_migrations', status: 'exploded' }),
        json({ type: 'log', stepId: 'nope', line: 'x' }),
        json({ type: 'log', stepId: 'run_migrations' }),
    ])('ignores %j as noise', (raw) => {
        expect(parseInstallJobLine(raw)).toBeNull()
    })
})

describe('InstallJobOutputParser', () => {
    it('holds a partial line until its newline arrives', () => {
        const parser = new InstallJobOutputParser()
        const line = json({ type: 'done' })
        expect(parser.push(line.slice(0, 6))).toEqual([])
        expect(parser.push(`${line.slice(6)}\n`)).toEqual([{ type: 'done' }])
    })

    it('yields several lines from one chunk and skips noise between them', () => {
        const parser = new InstallJobOutputParser()
        const lines = parser.push(
            [
                'banner',
                json({
                    type: 'step',
                    id: 'ensure_empty',
                    status: 'in_progress',
                }),
                'DEBUG something',
                json({ type: 'step', id: 'ensure_empty', status: 'completed' }),
                '',
            ].join('\n')
        )
        expect(lines.map((line) => line.type)).toEqual(['step', 'step'])
    })

    it('flushes a final line that never got its newline', () => {
        const parser = new InstallJobOutputParser()
        expect(parser.push(json({ type: 'done' }))).toEqual([])
        expect(parser.flush()).toEqual([{ type: 'done' }])
        expect(parser.flush()).toEqual([])
    })

    it('tolerates CRLF line endings', () => {
        const parser = new InstallJobOutputParser()
        expect(parser.push(`${json({ type: 'done' })}\r\n`)).toEqual([
            { type: 'done' },
        ])
    })
})

describe('parseInstallJobOutput', () => {
    it('parses a whole log, including an unterminated last line', () => {
        const text = `${json({ type: 'step', id: 'run_migrations', status: 'completed' })}\nnoise\n${json({ type: 'done' })}`
        expect(parseInstallJobOutput(text)).toHaveLength(2)
    })
})

describe('judgeInstallRun', () => {
    const done: InstallJobLine = { type: 'done' }

    it('succeeds only on exit 0 AND a done line', () => {
        expect(judgeInstallRun(0, [done])).toEqual({ ok: true })
    })

    it('fails on exit 0 without a done line', () => {
        const verdict = judgeInstallRun(0, [
            { type: 'step', id: 'ensure_empty', status: 'completed' },
        ])
        expect(verdict.ok).toBe(false)
        if (!verdict.ok) expect(verdict.reason).toMatch(/exited with code 0/)
    })

    it('fails on a non-zero exit even after a done line', () => {
        expect(judgeInstallRun(2, [done])).toEqual({
            ok: false,
            reason: 'the install job exited with code 2',
        })
    })

    it('carries the reason and step of a failed line', () => {
        expect(
            judgeInstallRun(1, [
                {
                    type: 'failed',
                    stepId: 'run_migrations',
                    reason: 'no space',
                },
            ])
        ).toEqual({ ok: false, reason: 'no space', stepId: 'run_migrations' })
    })

    it('lets the LAST terminal line decide', () => {
        expect(
            judgeInstallRun(0, [{ type: 'failed', reason: 'retrying' }, done])
        ).toEqual({ ok: true })
        expect(
            judgeInstallRun(0, [done, { type: 'failed', reason: 'late' }]).ok
        ).toBe(false)
    })

    it('falls back to the detail of a failed step, then to the exit code', () => {
        expect(
            judgeInstallRun(1, [
                {
                    type: 'step',
                    id: 'seed_initial_data',
                    status: 'failed',
                    detail: 'duplicate email',
                },
            ])
        ).toEqual({
            ok: false,
            reason: 'duplicate email',
            stepId: 'seed_initial_data',
        })
        expect(judgeInstallRun(137, [])).toEqual({
            ok: false,
            reason: 'the install job exited with code 137',
        })
    })
})
