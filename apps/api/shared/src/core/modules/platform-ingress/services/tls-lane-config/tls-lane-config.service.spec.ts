import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import {
    certificateBaseName,
    certificateFileName,
    TlsLaneConfigService,
    TLS_MATERIAL_MANIFEST,
    writeCertificateMaterial,
    type CertificateMaterialRow,
} from './tls-lane-config.service'

const dirs: string[] = []

async function tempDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'tls-lane-config-'))
    dirs.push(dir)
    return dir
}

afterEach(async () => {
    await Promise.all(
        dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
    )
})

const row = (
    hostname: string,
    version: number,
    certificateChainPem = '-----BEGIN CERTIFICATE-----\nchain\n-----END CERTIFICATE-----\n',
    privateKeyPem = '-----BEGIN PRIVATE KEY-----\nkey\n-----END PRIVATE KEY-----\n'
): CertificateMaterialRow => ({
    hostname,
    host: hostname,
    version,
    certificateChainPem,
    privateKeyPem,
})

describe('certificate file naming', () => {
    it('is deterministic, sanitized and lowercased', () => {
        expect(certificateBaseName('App.Example.com', 2)).toBe(
            'tls-app.example.com-v2'
        )
        expect(certificateBaseName('*.Example.com', 1)).toBe(
            'tls-_.example.com-v1'
        )
        expect(certificateFileName('API.Example.com', 3)).toEqual({
            certFile: '/config/tls-api.example.com-v3.crt',
            keyFile: '/config/tls-api.example.com-v3.key',
        })
    })
})

describe('writeCertificateMaterial', () => {
    it('writes chain and key atomically, records the manifest and cleans stale files', async () => {
        const dir = await tempDir()
        const first = await writeCertificateMaterial(dir, [
            row('api.example.com', 1),
            row('web.example.com', 2),
        ])
        expect(first.files).toEqual([
            'tls-api.example.com-v1.crt',
            'tls-api.example.com-v1.key',
            'tls-web.example.com-v2.crt',
            'tls-web.example.com-v2.key',
        ])
        expect(first.refs).toEqual([
            {
                host: 'api.example.com',
                certFile: '/config/tls-api.example.com-v1.crt',
                keyFile: '/config/tls-api.example.com-v1.key',
            },
            {
                host: 'web.example.com',
                certFile: '/config/tls-web.example.com-v2.crt',
                keyFile: '/config/tls-web.example.com-v2.key',
            },
        ])
        expect(
            await readFile(join(dir, 'tls-api.example.com-v1.crt'), 'utf8')
        ).toContain('BEGIN CERTIFICATE')
        expect(
            await readFile(join(dir, 'tls-api.example.com-v1.key'), 'utf8')
        ).toContain('BEGIN PRIVATE KEY')
        expect(
            (await stat(join(dir, 'tls-api.example.com-v1.key'))).mode & 0o777
        ).toBe(0o600)
        expect(
            (await stat(join(dir, 'tls-api.example.com-v1.crt'))).mode & 0o777
        ).toBe(0o644)
        const manifest = JSON.parse(
            await readFile(join(dir, TLS_MATERIAL_MANIFEST), 'utf8')
        ) as { files: string[]; generatedAt: string }
        expect(manifest.files).toEqual(first.files)
        expect(Number.isNaN(Date.parse(manifest.generatedAt))).toBe(false)
        const firstListing = await readdir(dir)
        expect(firstListing.sort()).toEqual([
            'tls-api.example.com-v1.crt',
            'tls-api.example.com-v1.key',
            'tls-material.json',
            'tls-web.example.com-v2.crt',
            'tls-web.example.com-v2.key',
        ])

        const second = await writeCertificateMaterial(dir, [
            row('api.example.com', 2),
        ])
        expect(second.files).toEqual([
            'tls-api.example.com-v2.crt',
            'tls-api.example.com-v2.key',
        ])
        expect((await readdir(dir)).sort()).toEqual([
            'tls-api.example.com-v2.crt',
            'tls-api.example.com-v2.key',
            'tls-material.json',
        ])

        const cleared = await writeCertificateMaterial(dir, [])
        expect(cleared.files).toEqual([])
        expect((await readdir(dir)).sort()).toEqual([TLS_MATERIAL_MANIFEST])
    })
})

describe('TlsLaneConfigService.status', () => {
    const env = (path: string | undefined) => ({
        get: (_key: 'TRAEFIK_CONFIG_BASE_PATH') => path,
    })

    it('reports a writable mounted directory', async () => {
        const dir = await tempDir()
        const service = new TlsLaneConfigService.live({} as never, env(dir))
        await expect(Effect.runPromise(service.status())).resolves.toEqual({
            writable: true,
            basePath: dir,
            detail: null,
        })
    })

    it('names TRAEFIK_CONFIG_BASE_PATH when unset or absent', async () => {
        const unset = new TlsLaneConfigService.live({} as never, env(undefined))
        const unsetStatus = await Effect.runPromise(unset.status())
        expect(unsetStatus.writable).toBe(false)
        expect(unsetStatus.basePath).toBeNull()
        expect(unsetStatus.detail).toContain('TRAEFIK_CONFIG_BASE_PATH')

        const missingPath = join(tmpdir(), 'definitely-not-a-mounted-tls-dir')
        const missing = new TlsLaneConfigService.live(
            {} as never,
            env(missingPath)
        )
        const missingStatus = await Effect.runPromise(missing.status())
        expect(missingStatus).toEqual({
            writable: false,
            basePath: missingPath,
            detail: expect.stringContaining('TRAEFIK_CONFIG_BASE_PATH'),
        })
    })
})
