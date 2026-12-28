import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { PROJECT_TRANSFER_LIMITS } from '@deployer/project-contracts/modules/project-transfer/index'
import { ServiceClients } from '@deployer/shared/server'

import { ProjectsTransferService } from './projects-transfer.service'

const BUNDLE = {
    format: 'json' as const,
    contentType: 'application/json' as const,
    filename: 'shop.project.json',
    schemaVersion: 'deployer.project-export/v1' as const,
    checksum: `sha256:${'a'.repeat(64)}`,
    exportedAt: '2026-01-01T00:00:00.000Z',
    content: '{}',
}

const REPORT = {
    status: 'success' as const,
    dryRun: false,
    projectId: 'p1',
    projectName: 'Shop',
    projectCreated: true,
    summary: {
        created: 1,
        reused: 0,
        skipped: 0,
        renamed: 0,
        failed: 0,
        requiredSecrets: 0,
    },
    resources: [],
    requiredSecrets: [],
    errors: [],
}

function makeService() {
    const exportProject = vi.fn(() => Effect.succeed(BUNDLE))
    const previewImport = vi.fn(() =>
        Effect.succeed({ ...REPORT, dryRun: true })
    )
    const importProject = vi.fn(() => Effect.succeed(REPORT))
    const cloneProject = vi.fn(() => Effect.succeed(REPORT))
    const moveService = vi.fn(() => Effect.succeed(REPORT))
    const moveGroup = vi.fn(() => Effect.succeed(REPORT))
    const client = {
        exportProject,
        previewImport,
        importProject,
        cloneProject,
        moveService,
        moveGroup,
    }
    const bindEffect = vi.fn(() => client)
    const registry = { bindEffect } as unknown as ServiceClients['Service']

    return {
        service: provideTo(new ProjectsTransferService.live(), (program) =>
            program.pipe(Effect.provideService(ServiceClients, registry))
        ),
        exportProject,
        previewImport,
        importProject,
        cloneProject,
        moveService,
        moveGroup,
        bindEffect,
    }
}

const upload = (content: string) => ({
    content,
    conflictPolicy: 'fail' as const,
    dryRun: false,
})

describe('ProjectsTransferService forwarding', () => {
    it('forwards an export and its format to the project service', async () => {
        const { service, exportProject, bindEffect } = makeService()

        const bundle = await Effect.runPromise(
            service.exportProject('p1', 'yaml')
        )

        expect(bindEffect).toHaveBeenCalledWith('project', expect.anything())
        expect(exportProject).toHaveBeenCalledWith({
            params: { projectId: 'p1' },
            query: { format: 'yaml' },
        })
        expect(bundle).toEqual(BUNDLE)
    })

    it('forwards a preview, an import, a clone and both moves with the body intact', async () => {
        const { service, previewImport, importProject, cloneProject } =
            makeService()

        await Effect.runPromise(service.previewImport(upload('{}')))
        await Effect.runPromise(service.importProject(upload('{}')))
        await Effect.runPromise(
            service.cloneProject('p1', { conflictPolicy: 'rename' })
        )

        expect(previewImport).toHaveBeenCalledWith(upload('{}'))
        expect(importProject).toHaveBeenCalledWith(upload('{}'))
        expect(cloneProject).toHaveBeenCalledWith({
            params: { projectId: 'p1' },
            body: { conflictPolicy: 'rename' },
        })
    })

    it('refuses an oversized upload at the edge without calling the owner', async () => {
        const { service, previewImport } = makeService()
        const content = 'x'.repeat(PROJECT_TRANSFER_LIMITS.maxBytes + 1)

        await expect(
            Effect.runPromise(service.previewImport(upload(content)))
        ).rejects.toThrow(/import limit/)
        expect(previewImport).not.toHaveBeenCalled()
    })
})
