import { RuntimeInvalid } from '../../../core/runtime.errors'
import { staticRunnerOptionsSchema } from '../base/runner-option-policies.schema'

import type { RuntimeExecutionInput } from '../runtime-runner.interface'

/**
 * Resolves the static runner options on top of the nginx image the `static`
 * builder produced. There is no start command and no runtime toolchain: the
 * publish output is already baked into the image.
 */
export function prepareStaticSiteExecutionInput(
    input: RuntimeExecutionInput
): RuntimeExecutionInput {
    const parsedOptions = staticRunnerOptionsSchema.safeParse({
        runner: 'static',
        ...(input.runtimeRunnerOptions ?? {}),
    })
    if (!parsedOptions.success) {
        throw new RuntimeInvalid({
            reason: "Static runner options are invalid for runner type 'static'",
        })
    }

    if (
        !input.artifact.containerImage &&
        !input.deployment.deploymentContainerImage
    ) {
        throw new RuntimeInvalid({
            reason: 'Static runner requires the image produced by the static builder',
        })
    }

    const indexFile = parsedOptions.data.staticSite?.indexFile
    const resolvedContainerName =
        parsedOptions.data.containerName ??
        input.deployment.deploymentContainerName ??
        `${input.deployment.serviceId.slice(0, 16)}-static-runtime`

    return {
        ...input,
        deployment: {
            ...input.deployment,
            deploymentContainerName: resolvedContainerName,
        },
        executorOptions: {
            ...(input.executorOptions ?? {}),
            labels: {
                ...(input.executorOptions?.labels ?? {}),
                // `deployer.*` is reserved for platform-managed labels; these
                // describe the static preparation and are safe for a user label.
                'static.runner': 'true',
                ...(indexFile ? { 'static.index': indexFile } : {}),
            },
        },
    }
}
