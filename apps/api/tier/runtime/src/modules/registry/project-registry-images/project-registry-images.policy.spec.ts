import { describe, expect, it } from 'vitest'

import {
    canonicalRepository,
    manualTrivyCommand,
    parseRepositoryIdentity,
    planProjectRegistryGc,
    repositoryOfImage,
    scanIdentifiersForDigest,
    summarizeStoredScan,
    tagOfImage,
    unavailableVulnerabilities,
} from './project-registry-images.policy'

const NOW = Date.parse('2026-12-13T12:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000
const created = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString()

describe('project registry repository identity', () => {
    it('splits an explicit host from the repository path', () => {
        expect(parseRepositoryIdentity('ghcr.io/team/app')).toEqual({
            host: 'ghcr.io',
            path: 'team/app',
        })
        expect(parseRepositoryIdentity('127.0.0.1:5000/deployer/svc')).toEqual({
            host: '127.0.0.1:5000',
            path: 'deployer/svc',
        })
        expect(parseRepositoryIdentity('team/app')).toEqual({
            host: 'docker.io',
            path: 'team/app',
        })
        expect(parseRepositoryIdentity('https://ghcr.io/team/app/')).toEqual({
            host: 'ghcr.io',
            path: 'team/app',
        })
    })

    it('derives the repository and tag from an image reference', () => {
        expect(repositoryOfImage('ghcr.io/team/app:v1')).toBe(
            'ghcr.io/team/app'
        )
        expect(repositoryOfImage('ghcr.io/team/app@sha256:abc')).toBe(
            'ghcr.io/team/app'
        )
        expect(canonicalRepository('nginx:1.27')).toBe('docker.io/nginx')
        expect(tagOfImage('ghcr.io/team/app:v1')).toBe('v1')
        expect(tagOfImage('ghcr.io/team/app@sha256:abc')).toBeNull()
    })
})

describe('registry retention policy', () => {
    const tags = [
        { tag: 'v5', digest: 'sha256:5', createdAt: created(1) },
        { tag: 'v4', digest: 'sha256:4', createdAt: created(2) },
        { tag: 'v3', digest: 'sha256:3', createdAt: created(3) },
        { tag: 'v2', digest: 'sha256:2', createdAt: created(40) },
        { tag: 'legacy', digest: 'sha256:x', createdAt: null },
    ]

    it('keeps the newest N and selects the rest', () => {
        const plan = planProjectRegistryGc({
            repository: 'ghcr.io/team/app',
            tags,
            keepLast: 3,
            olderThanDays: null,
            now: NOW,
        })
        expect(
            plan.candidates.map((candidate) => candidate.tag).sort()
        ).toEqual(['v2'])
        expect(plan.refused.map((entry) => entry.tag)).toEqual(['legacy'])
        expect(plan.candidates[0]?.reason).toContain('newest 3 tags')
    })

    it('selects age-rule matches and everything outside keepLast', () => {
        const plan = planProjectRegistryGc({
            repository: 'ghcr.io/team/app',
            tags,
            keepLast: 2,
            olderThanDays: 10,
            now: NOW,
        })
        expect(plan.candidates.map((entry) => entry.tag).sort()).toEqual([
            'v2',
            'v3',
        ])
        const old = plan.candidates.find((entry) => entry.tag === 'v2')
        expect(old?.reason).toContain('older than 10 day(s)')
    })

    it('never deletes a tag with an unknown creation time', () => {
        const plan = planProjectRegistryGc({
            repository: 'ghcr.io/team/app',
            tags,
            keepLast: 1,
            olderThanDays: null,
            now: NOW,
        })
        expect(plan.candidates.map((entry) => entry.tag)).not.toContain(
            'legacy'
        )
        expect(plan.refused).toContainEqual(
            expect.objectContaining({ tag: 'legacy' })
        )
    })

    it('selects nothing when keepLast covers every dated tag', () => {
        const plan = planProjectRegistryGc({
            repository: 'ghcr.io/team/app',
            tags: tags.filter((entry) => entry.createdAt !== null),
            keepLast: 50,
            olderThanDays: 1,
            now: NOW,
        })
        expect(plan.candidates).toEqual([])
        expect(plan.refused).toEqual([])
    })
})

describe('stored scan summaries', () => {
    it('maps a completed scan to the scanner’s real counts', () => {
        const summary = summarizeStoredScan(
            {
                scanStatus: 'completed',
                lastUpdated: new Date(NOW),
                scanSummary: {
                    scannedAt: '2026-12-12T10:00:00.000Z',
                    scanners: [
                        {
                            scanner: 'trivy',
                            status: 'completed',
                            findingsCount: 2,
                        },
                        {
                            scanner: 'grype',
                            status: 'failed',
                            findingsCount: 0,
                        },
                    ],
                },
                vulnerabilities: [
                    {
                        id: 'CVE-1',
                        severity: 'critical',
                        packageName: 'openssl',
                        currentVersion: '3.0.0',
                        fixedVersion: '3.0.1',
                        description: 'openssl flaw',
                    },
                    {
                        id: 'CVE-2',
                        severity: 'low',
                        packageName: 'zlib',
                        currentVersion: '1.2',
                        fixedVersion: null,
                        description: 'zlib flaw',
                    },
                ],
            },
            100,
            'ghcr.io/team/app@sha256:abc'
        )

        expect(summary).toMatchObject({
            status: 'scanned',
            scanner: 'trivy',
            scannedAt: '2026-12-12T10:00:00.000Z',
            counts: {
                critical: 1,
                high: 0,
                medium: 0,
                low: 1,
                unknown: 0,
            },
            reason: null,
            manualCommand: null,
        })
        expect(summary.findings[0]).toMatchObject({
            id: 'CVE-1',
            package: 'openssl',
            version: '3.0.0',
            severity: 'critical',
            title: 'openssl flaw',
            fixedIn: '3.0.1',
        })
        expect(summary.findings).toHaveLength(2)
    })

    it('bounds the findings list', () => {
        const vulnerabilities = Array.from({ length: 10 }, (_, index) => ({
            id: `CVE-${String(index)}`,
            severity: 'high',
            packageName: 'pkg',
            currentVersion: '1',
            fixedVersion: null,
            description: 'flaw',
        }))
        const summary = summarizeStoredScan(
            {
                scanStatus: 'completed',
                lastUpdated: new Date(NOW),
                scanSummary: { scanners: [] },
                vulnerabilities,
            },
            3,
            'ref'
        )
        expect(summary.findings).toHaveLength(3)
        expect(summary.counts.high).toBe(10)
    })

    it('reports a persisted error row as unavailable, not clean', () => {
        const summary = summarizeStoredScan(
            {
                scanStatus: 'error',
                lastUpdated: new Date(NOW),
                scanSummary: {
                    scanners: [
                        {
                            scanner: 'trivy',
                            status: 'failed',
                            error: 'exit_code_1',
                        },
                    ],
                },
                vulnerabilities: [],
            },
            100,
            'ghcr.io/team/app@sha256:abc'
        )
        expect(summary.status).toBe('unavailable')
        expect(summary.reason).toContain('exit_code_1')
        expect(summary.manualCommand).toBe(
            manualTrivyCommand('ghcr.io/team/app@sha256:abc')
        )
    })

    it('carries the scanner’s manual command for a missing scan', () => {
        const summary = unavailableVulnerabilities(
            'No stored scan exists for this digest.',
            'ghcr.io/team/app@sha256:abc'
        )
        expect(summary.status).toBe('unavailable')
        expect(summary.manualCommand).toBe(
            'trivy image --quiet --format json --severity CRITICAL,HIGH,MEDIUM,LOW --timeout 10m ghcr.io/team/app@sha256:abc'
        )
    })
})

describe('scan identity candidates', () => {
    it('queries the canonical identifier first and never invents a host', () => {
        expect(
            scanIdentifiersForDigest('ghcr.io/team/app', 'sha256:abc')
        ).toEqual(['ghcr.io/team/app@abc', 'team/app@abc', 'abc'])
        expect(scanIdentifiersForDigest('nginx', 'sha256:abc')).toEqual([
            'docker.io/nginx@abc',
            'nginx@abc',
            'abc',
        ])
    })
})
