import z from 'zod/v4'

/**
 * POD SHAPE — a service may run several containers as one unit (Kubernetes
 * pod semantics): the primary container plus `sidecars`, sharing a network and
 * a lifecycle. Files declared in `configFiles` (a ConfigMap equivalent) are
 * materialized per deployment and bind-mounted read-only at their target.
 *
 * Only the compose runner realizes a pod; the single-container runners refuse
 * it instead of silently dropping the extra containers or files.
 */

/** One file is bounded so a stored config cannot become an arbitrary blob. */
export const SERVICE_CONFIG_FILE_MAX_BYTES = 1024 * 1024

const utf8Bytes = (value: string): number =>
    new TextEncoder().encode(value).length

/** RFC 1123 DNS label: a container name a compose service can carry. */
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/** The compose runner names the primary container this; a sidecar may not take it. */
export const POD_PRIMARY_CONTAINER_NAME = 'primary'

export const serviceSidecarNameSchema = z
    .string()
    .regex(
        DNS_LABEL,
        'Sidecar names are lowercase DNS labels (letters, digits, "-"), at most 63 characters'
    )

export const serviceSidecarSchema = z
    .object({
        name: serviceSidecarNameSchema,
        /** Required: a sidecar is a prebuilt image, it is never built from this service. */
        image: z.string().min(1),
        /** Entrypoint override (ContainerSpec.Command). */
        command: z.array(z.string().min(1)).max(64).optional(),
        /** Arguments passed to the entrypoint (ContainerSpec.Args). */
        args: z.array(z.string()).max(128).optional(),
        env: z.record(z.string(), z.string()).optional(),
        /**
         * Keys of `env` whose value is a secret: names only, so an error or a
         * read model never carries the value.
         */
        envSecretKeys: z
            .array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/))
            .optional(),
        cpu: z
            .string()
            .regex(/^(\d+(\.\d+)?)?$/)
            .optional(),
        memory: z
            .string()
            .regex(/^(\d+(\.\d+)?\s*[kmgKMG]?)?$/)
            .optional(),
        /** Container ports the sidecar listens on (not published by the platform). */
        ports: z.array(z.int().positive().max(65_535)).optional(),
        readOnlyRoot: z.boolean().optional(),
    })
    .strict()

export const serviceSidecarsSchema = z.array(serviceSidecarSchema)

/** A pod is a primary container plus a handful of companions, not a fleet. */
export const SERVICE_MAX_SIDECARS = 8

export type ServiceSidecar = z.infer<typeof serviceSidecarSchema>

export const serviceConfigFileSchema = z
    .object({
        /** Stable identifier; also the file name inside the per-deployment directory. */
        name: z
            .string()
            .regex(
                /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/,
                'Config file names are letters, digits, ".", "_" and "-"'
            ),
        /** Absolute path inside every container of the pod. */
        target: z
            .string()
            .startsWith('/', 'Config file targets must be absolute paths')
            .refine(
                (target) =>
                    !target.includes('\0') && !target.split('/').includes('..'),
                'Config file targets must not contain ".."'
            ),
        content: z
            .string()
            .refine(
                (content) =>
                    utf8Bytes(content) <= SERVICE_CONFIG_FILE_MAX_BYTES,
                `Config file content exceeds ${String(SERVICE_CONFIG_FILE_MAX_BYTES)} bytes`
            ),
        /** Always mounted read-only; kept in the shape so a read DTO states it. */
        readOnly: z.boolean().optional(),
    })
    .strict()

export const serviceConfigFilesSchema = z.array(serviceConfigFileSchema)

export type ServiceConfigFile = z.infer<typeof serviceConfigFileSchema>

export type ServicePodIssue = {
    field: 'sidecars' | 'configFiles'
    message: string
}

/**
 * Cross-entry rules zod shapes cannot express. Names and paths only: no value
 * from `content` or `env` ever reaches an issue message.
 */
export function servicePodIssues(input: {
    sidecars?: readonly ServiceSidecar[] | null
    configFiles?: readonly ServiceConfigFile[] | null
}): ServicePodIssue[] {
    const issues: ServicePodIssue[] = []

    const sidecarNames = new Set<string>()
    for (const sidecar of input.sidecars ?? []) {
        if (sidecar.name === POD_PRIMARY_CONTAINER_NAME) {
            issues.push({
                field: 'sidecars',
                message: `sidecar name '${POD_PRIMARY_CONTAINER_NAME}' is reserved for the primary container`,
            })
        }
        if (sidecarNames.has(sidecar.name)) {
            issues.push({
                field: 'sidecars',
                message: `sidecar name '${sidecar.name}' is used twice`,
            })
        }
        sidecarNames.add(sidecar.name)
    }

    const fileNames = new Set<string>()
    const targets = new Set<string>()
    for (const file of input.configFiles ?? []) {
        if (fileNames.has(file.name)) {
            issues.push({
                field: 'configFiles',
                message: `config file '${file.name}' is declared twice`,
            })
        }
        fileNames.add(file.name)
        if (targets.has(file.target)) {
            issues.push({
                field: 'configFiles',
                message: `mount target '${file.target}' is used twice`,
            })
        }
        targets.add(file.target)
    }

    return issues
}

/**
 * Write-side shapes: bounded and cross-entry validated, so the BFF and the
 * project tier accept the same pod a deploy will later realize. Each list is
 * refined alone — the cross-entry rules are per-list (unique names, unique
 * targets), so a PATCH of one array cannot be checked against the other.
 */
export const serviceSidecarsInputSchema = z
    .array(serviceSidecarSchema)
    .max(
        SERVICE_MAX_SIDECARS,
        `At most ${String(SERVICE_MAX_SIDECARS)} sidecars are allowed`
    )
    .superRefine((sidecars, ctx) => {
        for (const issue of servicePodIssues({ sidecars })) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: issue.message,
            })
        }
    })

export const serviceConfigFilesInputSchema = z
    .array(serviceConfigFileSchema)
    .superRefine((configFiles, ctx) => {
        for (const issue of servicePodIssues({ configFiles })) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: issue.message,
            })
        }
    })
