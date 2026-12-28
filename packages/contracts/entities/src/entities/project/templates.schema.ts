import z from 'zod/v4'

export const templateVariableSchema = z.object({
    key: z.string(),
    template: z.string(),
    description: z.string().nullable(),
    category: z.string().nullable(),
    required: z.boolean().default(false),
    defaultValue: z.string().nullable(),
})

export const variableTemplateSchema = z.object({
    id: z.uuid(),
    /** Owning project; null marks a platform-curated template readable by every project. */
    projectId: z.uuid().nullable(),
    name: z.string(),
    description: z.string().nullable(),
    variables: z.array(templateVariableSchema),
    isSystem: z.boolean(),
    createdBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
