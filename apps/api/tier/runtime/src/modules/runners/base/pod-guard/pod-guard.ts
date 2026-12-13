import { RuntimeInvalid } from '../../../../core/runtime.errors'

import type { RuntimeExecutionInput } from '../../runtime-runner.interface'

/**
 * POD boundary: only the compose runner can start a primary container plus
 * sidecars and mount files from config. A single-container runner that ignored
 * them would report success while running less than the service declares, so
 * it refuses instead. Names and counts only — never an env or file value.
 */
export function assertSingleContainerRunnerSupportsPod(
    input: RuntimeExecutionInput,
    runnerType: string
): void {
    const sidecars = input.runtimeRunnerOptions?.sidecars ?? []
    const configFiles = input.runtimeRunnerOptions?.configFiles ?? []
    if (sidecars.length === 0 && configFiles.length === 0) {
        return
    }

    const declared = [
        sidecars.length > 0
            ? `${String(sidecars.length)} sidecar(s) (${sidecars
                  .map((sidecar) => sidecar.name)
                  .join(', ')})`
            : null,
        configFiles.length > 0
            ? `${String(configFiles.length)} config file mount(s) (${configFiles
                  .map((file) => file.name)
                  .join(', ')})`
            : null,
    ]
        .filter((entry): entry is string => entry !== null)
        .join(' and ')

    throw new RuntimeInvalid({
        reason: `The '${runnerType}' runner starts a single container, but this service declares ${declared}. Shared-pod semantics need the 'compose' runner, which starts the primary container and its sidecars on one network and mounts the config files.`,
    })
}
