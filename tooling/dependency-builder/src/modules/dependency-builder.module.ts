import { Module } from '@nestjs/common'

import { BuildCommand } from '../commands/build.command'
import { ApplicationDetector } from '../services/application-detector/application-detector.service'
import { TurboRunner } from '../services/turbo-runner/turbo-runner.service'
import { UnionPlanner } from '../services/union-planner/union-planner.service'
import { WorkspaceScanner } from '../services/workspace-scanner/workspace-scanner.service'

/**
 * The dependency-builder's Nest module.
 *
 * Providers, each with one job:
 *   ApplicationDetector — which applications the repository has (Turbo's build graph)
 *   WorkspaceScanner    — read the workspace graph from the manifests on disk
 *   UnionPlanner        — compute and deduplicate the enabled applications' union
 *   TurboRunner         — link outputs, build the union once, then watch
 *
 * The command wires them; it holds no logic of its own beyond ordering.
 */
@Module({
    providers: [
        ApplicationDetector,
        WorkspaceScanner,
        UnionPlanner,
        TurboRunner,
        BuildCommand,
    ],
})
export class DependencyBuilderModule {}
