import z from 'zod/v4'

export const providerConfigValidators: Record<
    string,
    z.ZodType<Record<string, unknown>>
> = {
    github: z.object({
        repositoryUrl: z.url(),
        branch: z.string().min(1).optional(),
        buildContext: z.string().min(1).optional(),
        dockerfilePath: z.string().optional(),
        rootPath: z.string().min(1).optional(),
    }),
    gitlab: z.object({
        repositoryUrl: z.url(),
        branch: z.string().min(1).optional(),
        buildContext: z.string().min(1).optional(),
        dockerfilePath: z.string().optional(),
        rootPath: z.string().min(1).optional(),
    }),
    gitea: z.object({
        repositoryUrl: z.url(),
        branch: z.string().min(1).optional(),
        buildContext: z.string().min(1).optional(),
        dockerfilePath: z.string().optional(),
        rootPath: z.string().min(1).optional(),
    }),
    bitbucket: z.object({
        repositoryUrl: z.url(),
        branch: z.string().min(1).optional(),
        buildContext: z.string().min(1).optional(),
        dockerfilePath: z.string().optional(),
        rootPath: z.string().min(1).optional(),
    }),
    // An uploaded bundle is per-trigger work product: nothing is saved on the service.
    upload: z.object({}),
    custom: z.object({
        image: z.string().min(1),
    }),
}
