import type { ProviderMetadata } from '@deployer/provider-schema/domain/index'

/**
 * Provider catalog — the deploy SOURCE KINDS the pipeline can execute.
 *
 * ── THE IDS ARE THE TRIGGER VOCABULARY, NOT A UI GUESS ─────────────────────
 * The ids below are exactly the members of the deployment provider kind enum the runtime
 * dispatches on (`apps/api/shared/.../deployment-provider-builder-runner-state-machine.service.ts`,
 * `deploymentProviderKindSchema`) and of the source checkout union
 * (`@deployer/contracts-entities`): `github`, `gitlab`, `gitea`, `bitbucket`, `upload`,
 * `custom`. A provider the registry does not dispatch (fleet
 * `CodeProviderRegistryService.listProviderTypes()` returns exactly these six) has no id
 * here, so the UI cannot offer it.
 *
 * `static` used to be listed. It is not a provider: no code path resolves a static source
 * (a static SITE is a build/runner concern — DEPLOY-039), so choosing it could only fail
 * once the deploy ran.
 *
 * `custom` covers a prebuilt image: it is the only kind that cannot build, hence `external`.
 */
export const providersCatalog: ProviderMetadata[] = [
    {
        id: 'github',
        name: 'GitHub',
        description: 'Deploy from a GitHub repository',
        icon: 'github',
        category: 'git',
        supportedBuilders: [
            'dockerfile',
            'docker_compose',
            'nixpacks',
            'buildpack',
            'railpack',
            'static',
            'external',
        ],
        tags: ['git', 'github', 'ci-cd'],
    },
    {
        id: 'gitlab',
        name: 'GitLab',
        description:
            'Deploy from a GitLab repository (clone authenticated with the stored account token)',
        icon: 'gitlab',
        category: 'git',
        supportedBuilders: [
            'dockerfile',
            'docker_compose',
            'nixpacks',
            'buildpack',
            'railpack',
            'static',
            'external',
        ],
        tags: ['git', 'gitlab', 'ci-cd'],
    },
    {
        id: 'gitea',
        name: 'Gitea',
        description:
            'Deploy from a Gitea repository (clone authenticated with the stored account token)',
        icon: 'git',
        category: 'git',
        supportedBuilders: [
            'dockerfile',
            'docker_compose',
            'nixpacks',
            'buildpack',
            'railpack',
            'static',
            'external',
        ],
        tags: ['git', 'gitea', 'ci-cd'],
    },
    {
        id: 'bitbucket',
        name: 'Bitbucket Cloud',
        description:
            'Deploy from a Bitbucket Cloud repository (clone authenticated with the stored workspace account)',
        icon: 'git',
        category: 'git',
        supportedBuilders: [
            'dockerfile',
            'docker_compose',
            'nixpacks',
            'buildpack',
            'railpack',
            'static',
            'external',
        ],
        tags: ['git', 'bitbucket', 'ci-cd'],
    },
    {
        id: 'upload',
        name: 'Uploaded archive',
        description:
            'Deploy from a zip/tar bundle uploaded with the deployment',
        icon: 'upload',
        category: 'manual',
        supportedBuilders: [
            'dockerfile',
            'docker_compose',
            'nixpacks',
            'buildpack',
            'railpack',
            'static',
            'external',
        ],
        tags: ['upload', 'archive'],
    },
    {
        id: 'custom',
        name: 'Pre-built image',
        description: 'Deploy a container image built elsewhere — no build step',
        icon: 'container',
        category: 'registry',
        supportedBuilders: ['external'],
        tags: ['image', 'registry', 'byo'],
    },
]
