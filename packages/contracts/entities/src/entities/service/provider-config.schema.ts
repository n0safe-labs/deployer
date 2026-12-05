import z from 'zod/v4'

import { watchPathsSchema } from './watch-paths'

/**
 * PROJ-046 / DEPLOY-041: `watchPaths` is carried by every repository-backed
 * provider (gitlab/bitbucket reuse this shape). A push that touches none of
 * them does not deploy the service; an absent list keeps the old behaviour.
 */
export const githubProviderConfigSchema = z
    .object({
        providerAppId: z.string().optional(),
        sourceUrl: z.string().min(1),
        branch: z.string().min(1),
        rootPath: z.string().min(1),
        buildContext: z.string().min(1),
        dockerfilePath: z.string().optional(),
        image: z.string().optional(),
        autoSyncEnabled: z.boolean(),
        webhookEnabled: z.boolean(),
        authSecretRef: z.string().min(1),
        watchPaths: watchPathsSchema,
        /**
         * Branch globs that get a PREVIEW instead of a deploy of the tracked branch
         * (`preview*`, `preview/**`). A push to a matching branch provisions a preview named
         * after the branch; an absent list changes nothing.
         */
        previewBranches: z.array(z.string().min(1)).optional(),
    })
    .strict()

export const gitlabProviderConfigSchema = githubProviderConfigSchema
export const giteaProviderConfigSchema = githubProviderConfigSchema
export const bitbucketProviderConfigSchema = githubProviderConfigSchema

export const artifactBundleProviderConfigSchema = z
    .object({
        sourceUrl: z.string().min(1),
        branch: z.string().min(1),
        rootPath: z.string().min(1),
        buildContext: z.string().min(1),
        image: z.string().min(1),
        autoSyncEnabled: z.boolean(),
        webhookEnabled: z.boolean(),
        authSecretRef: z.string().min(1),
        watchPaths: watchPathsSchema,
        /**
         * Branch globs that get a PREVIEW instead of a deploy of the tracked branch
         * (`preview*`, `preview/**`). A push to a matching branch provisions a preview named
         * after the branch; an absent list changes nothing.
         */
        previewBranches: z.array(z.string().min(1)).optional(),
    })
    .strict()

export const containerRegistryProviderConfigSchema =
    artifactBundleProviderConfigSchema

export const manualProviderConfigSchema = z
    .object({
        sourceUrl: z.string().min(1),
        branch: z.string().min(1),
        rootPath: z.string().min(1),
        buildContext: z.string().min(1),
        dockerfilePath: z.string().optional(),
        image: z.string().optional(),
        autoSyncEnabled: z.boolean(),
        webhookEnabled: z.boolean(),
        authSecretRef: z.string().min(1),
        watchPaths: watchPathsSchema,
        /**
         * Branch globs that get a PREVIEW instead of a deploy of the tracked branch
         * (`preview*`, `preview/**`). A push to a matching branch provisions a preview named
         * after the branch; an absent list changes nothing.
         */
        previewBranches: z.array(z.string().min(1)).optional(),
    })
    .strict()

export const providerConfigSchemaById = {
    github: githubProviderConfigSchema,
    gitlab: gitlabProviderConfigSchema,
    gitea: giteaProviderConfigSchema,
    bitbucket: bitbucketProviderConfigSchema,
    'artifact-bundle': artifactBundleProviderConfigSchema,
    'container-registry': containerRegistryProviderConfigSchema,
    manual: manualProviderConfigSchema,
} as const

export const serviceProviderConfigUnionSchema = z.union([
    githubProviderConfigSchema,
    gitlabProviderConfigSchema,
    giteaProviderConfigSchema,
    bitbucketProviderConfigSchema,
    artifactBundleProviderConfigSchema,
    containerRegistryProviderConfigSchema,
    manualProviderConfigSchema,
])
