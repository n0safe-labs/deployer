import { describe, expect, it } from 'vitest'

import { RuntimeInvalid } from '../../../../core/runtime.errors'
import { BuilderToolFailed } from '../builder-tool-failed.error'
import { builderUnavailable } from '../builder-unavailable.error'

import {
    buildExitCodeOf,
    classifyBuildFailure,
    errorMessageOf,
} from './build-failure'

describe('build failure classification', () => {
    it('extracts the real child-process exit code when the error names one', () => {
        expect(
            buildExitCodeOf(
                new Error('nixpacks build failed: exited with code 125: boom')
            )
        ).toBe(125)
        expect(
            buildExitCodeOf(new Error('the command exited with status 3'))
        ).toBe(3)
        expect(buildExitCodeOf(new Error('exit code: 17'))).toBe(17)
        expect(buildExitCodeOf(new Error('no code here'))).toBeNull()
    })

    it('prefers the domain reason over the Error message', () => {
        expect(
            errorMessageOf(
                new RuntimeInvalid({ reason: 'the dockerfile is missing' })
            )
        ).toBe('the dockerfile is missing')
    })

    it('attributes a process failure to the current stage with its exit code and tail', () => {
        const failure = classifyBuildFailure({
            error: new Error('docker build exited with code 1: secret=***'),
            stage: 'build',
            logTail: 'step 1\nsecret=***',
            unavailableReason: null,
        })

        expect(failure).toEqual({
            state: 'failed',
            stage: 'build',
            exitCode: 1,
            reason: 'docker build exited with code 1: secret=***',
            logTail: 'step 1\nsecret=***',
        })
    })

    it('classifies a typed builder_unavailable by itself, with no out-of-band reason', () => {
        const failure = classifyBuildFailure({
            error: builderUnavailable({
                builderType: 'nixpacks',
                tool: 'nixpacks',
                installHint: 'install nixpacks',
                reason: "'nixpacks' is not available on this node: install nixpacks",
            }),
            stage: 'build',
            logTail: 'nothing ran',
            unavailableReason: null,
        })

        expect(failure).toEqual({
            state: 'unavailable',
            stage: 'detect',
            exitCode: null,
            reason: "'nixpacks' is not available on this node: install nixpacks",
            logTail: 'nothing ran',
        })
    })

    it('classifies a typed tool failure from its structured exit code and tail', () => {
        const failure = classifyBuildFailure({
            error: new BuilderToolFailed({
                tool: 'nixpacks',
                builderType: 'nixpacks',
                stage: 'build',
                exitCode: 125,
                signal: null,
                logTail: 'structured tail',
                reason: 'nixpacks build failed: exited with code 125: structured tail',
            }),
            stage: 'build',
            logTail: 'pipeline tail',
            unavailableReason: null,
        })

        expect(failure).toEqual({
            state: 'failed',
            stage: 'build',
            exitCode: 125,
            reason: 'nixpacks build failed: exited with code 125: structured tail',
            logTail: 'structured tail',
        })
    })

    it('turns a missing toolchain into an unavailable refusal at detect, not a failed build', () => {
        const failure = classifyBuildFailure({
            error: new RuntimeInvalid({
                reason: 'Builder nixpacks is registered but unavailable: install nixpacks',
            }),
            stage: 'build',
            logTail: '',
            unavailableReason:
                'Builder nixpacks is registered but unavailable: install nixpacks. Install the tool named above and retry.',
        })

        expect(failure.state).toBe('unavailable')
        expect(failure.stage).toBe('detect')
        expect(failure.exitCode).toBeNull()
        expect(failure.reason).toContain('install nixpacks')
        expect(failure.reason).toContain('Install the tool')
    })
})
