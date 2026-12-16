import { describe, expect, it } from 'vitest'

import type {
    BuildArtifact,
    BuildAttempt,
    BuildFailure,
    BuildProvenance,
    BuildRegistryGcResult,
    BuildSbom,
    BuildVulnerabilitySummary,
} from '@deployer/bff-contracts'

import {
    artifactDigestView,
    attemptBuildLimits,
    attemptDigestView,
    attemptDuration,
    attemptFailure,
    attemptStateView,
    builderView,
    buildServerSummary,
    credentialState,
    failureText,
    formatBuildDuration,
    gcSummary,
    groupGcCandidates,
    isAccessDenied,
    logRedactions,
    logTime,
    logViewerLines,
    logWindowNotice,
    mergeBuildLogLines,
    normalizeRegistryHost,
    parseImageReference,
    provenanceModeLabel,
    provenanceView,
    registryHostHint,
    registryImageReference,
    sbomView,
    scanSummary,
    signatureView,
    shortDigest,
    shortSourceRef,
} from './model'

import type { BuildLogEntry } from './model'

const failure: BuildFailure = {
    stage: 'build',
    exitCode: 1,
    reason: 'The Dockerfile stopped at RUN bun install.',
    logTail: 'error: lockfile changed',
}

const attempted: Pick<BuildAttempt, 'state' | 'failure'> = {
    state: 'failed',
    failure,
}

describe('attempt state', () => {
    it('keeps unavailable distinct from failed', () => {
        expect(attemptStateView('failed').word).toBe('Failed')
        expect(attemptStateView('failed').refusal).toBe(false)
        expect(attemptStateView('unavailable').word).toBe('Unavailable')
        expect(attemptStateView('unavailable').refusal).toBe(true)
        expect(attemptStateView('unavailable').tone).not.toBe(
            attemptStateView('failed').tone
        )
    })

    it('maps running to motion and succeeded to live', () => {
        expect(attemptStateView('running').tone).toBe('motion')
        expect(attemptStateView('succeeded').tone).toBe('live')
    })
})

describe('failure summary', () => {
    it('names the stage and the exit code', () => {
        const view = attemptFailure(attempted)
        expect(view?.title).toBe('Build failed')
        expect(view?.stageLabel).toBe('Build')
        expect(view?.exitLabel).toBe('exit code 1')
        expect(view?.text).toBe(
            'Build (exit code 1): The Dockerfile stopped at RUN bun install.'
        )
    })

    it('says "Builder unavailable" for a refusal with no process', () => {
        const view = attemptFailure({
            state: 'unavailable',
            failure: {
                ...failure,
                stage: 'detect',
                exitCode: null,
                reason: 'nixpacks is not installed on this node.',
            },
        })
        expect(view?.title).toBe('Builder unavailable')
        expect(view?.exitLabel).toBeNull()
        expect(view?.refusal).toBe(true)
    })

    it('does not report a failure on a successful attempt', () => {
        expect(attemptFailure({ state: 'succeeded', failure })).toBeNull()
        expect(failureText({ state: 'cancelled', failure: null })).toBeNull()
    })
})

describe('builder resolution', () => {
    it('shows what ran and what was requested when detection chose', () => {
        const view = builderView({
            builder: 'nixpacks',
            builderRequested: 'dockerfile',
            builderReason: 'The repository has no Dockerfile.',
        })
        expect(view.label).toBe('Nixpacks')
        expect(view.detected).toBe(true)
        expect(view.reason).toBe('The repository has no Dockerfile.')
        expect(view.note).toBe('Detected; Dockerfile was requested')
    })
})

describe('build limits', () => {
    it('formats the recorded timeout, CPU and memory limits', () => {
        expect(
            attemptBuildLimits({
                buildLimits: {
                    timeoutMs: 120_000,
                    cpuCores: 2,
                    memoryMiB: 2048,
                },
            })
        ).toEqual({
            timeout: '2m 00s',
            cpu: '2 cores',
            memory: '2 GiB',
        })
        expect(
            attemptBuildLimits({
                buildLimits: {
                    timeoutMs: 60_000,
                    cpuCores: 1,
                    memoryMiB: 512,
                },
            })
        ).toEqual({ timeout: '1m 00s', cpu: '1 core', memory: '512 MiB' })
        expect(attemptBuildLimits({ buildLimits: null })).toBeNull()
    })
})

describe('duration', () => {
    it('formats the recorded duration and says Running otherwise', () => {
        expect(formatBuildDuration(950)).toBe('950 ms')
        expect(formatBuildDuration(4_200)).toBe('4.2 s')
        expect(formatBuildDuration(185_000)).toBe('3m 05s')
        expect(formatBuildDuration(null)).toBe('—')
        expect(attemptDuration({ state: 'running', durationMs: null })).toBe(
            'Running'
        )
        expect(attemptDuration({ state: 'failed', durationMs: null })).toBe('—')
    })
})

describe('digests', () => {
    const artifact = (
        patch: Partial<BuildArtifact>
    ): Pick<
        BuildArtifact,
        'digest' | 'digestState' | 'digestFailureReason'
    > => ({
        digest: 'sha256:0123456789abcdef0123456789abcdef',
        digestState: 'recorded',
        digestFailureReason: null,
        ...patch,
    })

    it('shortens a recorded digest and keeps the full value', () => {
        const view = artifactDigestView(artifact({}))
        expect(view.state).toBe('recorded')
        expect(view.short).toBe('sha256:0123456789ab…')
        expect(view.full).toBe('sha256:0123456789abcdef0123456789abcdef')
    })

    it('never shows a fake digest when the state is missing', () => {
        const view = artifactDigestView(
            artifact({
                digest: null,
                digestState: 'missing',
                digestFailureReason:
                    'The registry did not return a manifest digest.',
            })
        )
        expect(view.state).toBe('missing')
        expect(view.short).toBeNull()
        expect(view.note).toBe('The registry did not return a manifest digest.')
    })

    it('treats an early attempt as pending, not as missing', () => {
        expect(
            attemptDigestView({ state: 'running', imageDigest: null }).state
        ).toBe('pending')
        expect(
            attemptDigestView({ state: 'succeeded', imageDigest: null }).state
        ).toBe('missing')
    })

    it('falls back to a documented note for a missing artifact digest', () => {
        expect(
            artifactDigestView(
                artifact({
                    digest: null,
                    digestState: 'missing',
                    digestFailureReason: null,
                })
            ).note
        ).toBe('The digest was not recorded for this artifact.')
        expect(shortDigest(null)).toBeNull()
    })
})

describe('source refs', () => {
    it('shortens a commit but not a branch', () => {
        expect(shortSourceRef('0123456789abcdef0123456789abcdef01234567')).toBe(
            '0123456'
        )
        expect(shortSourceRef('main')).toBe('main')
        expect(shortSourceRef('')).toBeNull()
    })
})

describe('log window', () => {
    const line = (
        seq: number,
        text = `line ${String(seq)}`
    ): BuildLogEntry => ({
        seq,
        at: `2026-01-01T00:00:${String(seq % 60).padStart(2, '0')}.000Z`,
        stream: 'stdout',
        text,
        redactions: 0,
    })

    it('prepends history without duplicating a re-delivered line', () => {
        const window = mergeBuildLogLines(
            [line(2), line(3)],
            [line(1), line(2)]
        )
        expect(window.lines.map((entry) => entry.seq)).toEqual([1, 2, 3])
        expect(window.dropped).toBe(0)
    })

    it('caps the window from the front, keeping the newest lines', () => {
        const window = mergeBuildLogLines(
            [line(1), line(2), line(3)],
            [line(4), line(5)],
            3
        )
        expect(window.lines.map((entry) => entry.seq)).toEqual([3, 4, 5])
        expect(window.dropped).toBe(2)
    })

    it('sums redactions and formats the time in UTC', () => {
        expect(
            logRedactions([
                { ...line(1), redactions: 2 },
                { ...line(2), redactions: 1 },
            ])
        ).toBe(3)
        expect(logTime('2026-01-01T12:34:56.000Z')).toBe('12:34:56')
        expect(logTime('not a time')).toBe('not a time')
    })

    it('marks the runtime capture bound separately from the window bound', () => {
        expect(
            logWindowNotice({
                serverTruncated: true,
                totalLines: 100,
                shown: 100,
                dropped: 0,
            }).truncated
        ).toBe(true)
        expect(
            logWindowNotice({
                serverTruncated: false,
                totalLines: 100,
                shown: 60,
                dropped: 40,
            }).text
        ).toBe('Showing the newest 60 of 100 lines.')
        expect(
            logWindowNotice({
                serverTruncated: false,
                totalLines: 3,
                shown: 3,
                dropped: 0,
            })
        ).toEqual({ truncated: false, text: null })
    })

    it('prefixes stage markers and reads a level from the text, not the stream', () => {
        const lines = logViewerLines([
            { ...line(1), stream: 'stage', text: 'Detecting builder' },
            { ...line(2), stream: 'stderr', text: 'downloading layer' },
            { ...line(3), stream: 'stdout', text: 'error: lockfile changed' },
        ])
        expect(lines[0]?.text).toBe('[stage] Detecting builder')
        expect(lines[0]?.level).toBeUndefined()
        expect(lines[1]?.level).toBeUndefined()
        expect(lines[2]?.level).toBe('error')
    })
})

describe('scan summary', () => {
    const summary = (
        patch: Partial<BuildVulnerabilitySummary>
    ): BuildVulnerabilitySummary => ({
        status: 'scanned',
        scanner: 'trivy',
        scannedAt: '2026-01-01T00:00:00.000Z',
        counts: { critical: 2, high: 1, medium: 0, low: 4, unknown: 0 },
        findings: [],
        reason: null,
        manualCommand: null,
        ...patch,
    })

    it('words the counts the scanner reported', () => {
        const view = scanSummary(summary({}))
        expect(view.available).toBe(true)
        expect(view.total).toBe(7)
        expect(view.words).toBe('2 critical, 1 high, 4 low')
    })

    it('says "No known vulnerabilities" only for a scanned, empty verdict', () => {
        expect(
            scanSummary(
                summary({
                    counts: {
                        critical: 0,
                        high: 0,
                        medium: 0,
                        low: 0,
                        unknown: 0,
                    },
                })
            ).words
        ).toBe('No known vulnerabilities')
    })

    it('never paints an unavailable scan as zero findings', () => {
        const view = scanSummary(
            summary({
                status: 'unavailable',
                counts: {
                    critical: 0,
                    high: 0,
                    medium: 0,
                    low: 0,
                    unknown: 0,
                },
                reason: 'No scan is stored for this digest.',
                manualCommand: 'trivy image registry.example/app:tag',
            })
        )
        expect(view.available).toBe(false)
        expect(view.words).toBe('Not scanned')
        expect(view.reason).toBe('No scan is stored for this digest.')
        expect(view.manualCommand).toBe('trivy image registry.example/app:tag')
    })
})

describe('image references', () => {
    it('parses a tag and a digest without mistaking a port for a tag', () => {
        expect(parseImageReference('ghcr.io/acme/api:v1')).toEqual({
            repository: 'ghcr.io/acme/api',
            tag: 'v1',
            digest: null,
        })
        expect(
            parseImageReference('registry.example:5000/acme/api@sha256:abcd')
        ).toEqual({
            repository: 'registry.example:5000/acme/api',
            tag: null,
            digest: 'sha256:abcd',
        })
    })

    it('lets the server fields win over the reference parse', () => {
        const view = registryImageReference({
            reference: 'ghcr.io/acme/api:latest',
            tag: 'v2',
            digest: null,
        })
        expect(view.tag).toBe('v2')
        expect(view.label).toBe('v2')
    })

    it('normalizes a host and says when it will be saved differently', () => {
        expect(normalizeRegistryHost('https://GHCR.io/team/')).toBe('ghcr.io')
        expect(normalizeRegistryHost('  ')).toBeNull()
        expect(registryHostHint('https://ghcr.io/team')).toBe(
            'Saved as ghcr.io.'
        )
        expect(registryHostHint('ghcr.io')).toBeNull()
    })
})

describe('credentials and capabilities', () => {
    it('calls a disabled credential disabled and a secretless one a problem', () => {
        expect(
            credentialState({ isActive: false, hasPassword: true })
        ).toMatchObject({ word: 'Disabled', tone: 'idle' })
        expect(
            credentialState({ isActive: true, hasPassword: false })
        ).toMatchObject({ word: 'No secret', tone: 'fault' })
        expect(
            credentialState({ isActive: true, hasPassword: true })
        ).toMatchObject({ word: 'Ready', tone: 'live' })
    })

    it('words the provenance mode and the build server', () => {
        expect(provenanceModeLabel('buildx')).toBe('Buildx attestation')
        expect(provenanceModeLabel('unavailable')).toBe('Unavailable')
        expect(
            buildServerSummary({
                enabled: false,
                name: null,
                label: null,
                concurrency: null,
                fallbackPolicy: null,
            })
        ).toBe('No remote build server is enabled.')
        expect(
            buildServerSummary({
                enabled: true,
                name: 'builder-1',
                label: 'Build server',
                concurrency: 2,
                fallbackPolicy: 'fail',
            })
        ).toBe('Build server, 2 concurrent builds.')
    })

    it('recognises a scope refusal as a refusal, not an outage', () => {
        expect(isAccessDenied({ code: 'FORBIDDEN' })).toBe(true)
        expect(isAccessDenied({ data: { status: 403 } })).toBe(true)
        expect(isAccessDenied({ status: 500 })).toBe(false)
        expect(isAccessDenied(null)).toBe(false)
    })
})

describe('garbage collection', () => {
    const result = (
        patch: Partial<BuildRegistryGcResult>
    ): BuildRegistryGcResult => ({
        dryRun: true,
        candidates: [
            {
                repository: 'acme/api',
                tag: 'v1',
                digest: 'sha256:1',
                reason: 'Older than the newest 5.',
            },
            {
                repository: 'acme/web',
                tag: 'v1',
                digest: 'sha256:2',
                reason: 'Older than the newest 5.',
            },
        ],
        deleted: [],
        refused: [],
        reclaimedBytes: null,
        registryError: null,
        completedAt: '2026-01-01T00:00:00.000Z',
        ...patch,
    })

    it('groups candidates by repository in lexical order', () => {
        const groups = groupGcCandidates([
            ...result({}).candidates,
            {
                repository: 'acme/api',
                tag: 'v2',
                digest: 'sha256:3',
                reason: 'Older than the newest 5.',
            },
        ])
        expect(groups.map((group) => group.repository)).toEqual([
            'acme/api',
            'acme/web',
        ])
        expect(groups[0]?.candidates.map((candidate) => candidate.tag)).toEqual(
            ['v1', 'v2']
        )
    })

    it('summarizes a dry run without claiming a delete', () => {
        const view = gcSummary(result({}))
        expect(view.dryRun).toBe(true)
        expect(view.candidateCount).toBe(2)
        expect(view.deletedCount).toBe(0)
        expect(view.reclaimedBytes).toBeNull()
        expect(view.headline).toBe('Dry run: 2 tags would be deleted')
        expect(view.detail).toBe(
            '2 candidates across 2 repositories; 0 refused.'
        )
    })

    it('reports a real delete and the registry error beside it', () => {
        const view = gcSummary(
            result({
                dryRun: false,
                deleted: [{ repository: 'acme/api', tag: 'v1' }],
                refused: [
                    {
                        repository: 'acme/web',
                        tag: 'v1',
                        reason: 'The registry refused the delete.',
                    },
                ],
                reclaimedBytes: 2048,
                registryError: 'The registry refused two tag deletes.',
            })
        )
        expect(view.headline).toBe('Deleted 1 tag')
        expect(view.deletedCount).toBe(1)
        expect(view.refusedCount).toBe(1)
        expect(view.reclaimedBytes).toBe(2048)
        expect(view.registryError).toBe('The registry refused two tag deletes.')
    })

    it('does not call an empty dry run a delete', () => {
        const view = gcSummary(result({ candidates: [], refused: [] }))
        expect(view.headline).toBe('Dry run: nothing would be deleted')
    })
})

describe('evidence states', () => {
    const sbom = (patch: Partial<BuildSbom>): BuildSbom => ({
        status: 'unavailable',
        format: null,
        generator: null,
        packageCount: null,
        documentSha256: null,
        reason: 'syft is not installed on this node.',
        manualCommand: 'syft packages registry.example/app:tag -o spdx-json',
        ...patch,
    })

    const provenance = (patch: Partial<BuildProvenance>): BuildProvenance => ({
        status: 'missing',
        predicateType: null,
        documentSha256: null,
        builder: null,
        reason: 'No attestation was attached to this image.',
        manualCommand:
            'docker buildx imagetools inspect registry.example/app:tag',
        ...patch,
    })

    it('keeps an unavailable SBOM distinct from a generated one and carries its command', () => {
        const view = sbomView(sbom({}))
        expect(view.word).toBe('Unavailable')
        expect(view.tone).toBe('idle')
        expect(view.note).toBe('syft is not installed on this node.')
        expect(view.command).toBe(
            'syft packages registry.example/app:tag -o spdx-json'
        )
        const generated = sbomView(
            sbom({
                status: 'generated',
                format: 'spdx-json',
                packageCount: 42,
                reason: null,
                manualCommand: null,
            })
        )
        expect(generated.word).toBe('Generated')
        expect(generated.tone).toBe('live')
        expect(generated.note).toBe('spdx-json, 42 packages')
        expect(generated.command).toBeNull()
    })

    it('words a skipped SBOM as skipped, never as generated', () => {
        const view = sbomView(
            sbom({ status: 'skipped', reason: null, manualCommand: null })
        )
        expect(view.word).toBe('Skipped')
        expect(view.note).toBe('No SBOM was requested for this build.')
    })

    it('keeps missing provenance distinct from attested and carries its command', () => {
        const view = provenanceView(provenance({}))
        expect(view.word).toBe('Missing')
        expect(view.tone).toBe('idle')
        expect(view.command).toBe(
            'docker buildx imagetools inspect registry.example/app:tag'
        )
        const attested = provenanceView(
            provenance({
                status: 'attested',
                predicateType: 'https://slsa.dev/provenance/v1',
                reason: null,
                manualCommand: null,
            })
        )
        expect(attested.word).toBe('Attested')
        expect(attested.tone).toBe('live')
        expect(attested.command).toBeNull()
    })

    it('never paints an unverifiable signature as verified', () => {
        expect(
            signatureView({ status: 'unavailable', detail: null }).word
        ).toBe('Unavailable')
        expect(
            signatureView({ status: 'failed', detail: 'bad sig' })
        ).toMatchObject({
            word: 'Failed',
            tone: 'fault',
            note: 'bad sig',
        })
        expect(signatureView({ status: 'verified', detail: null }).word).toBe(
            'Verified'
        )
    })
})
