import { Injectable } from '@nestjs/common'

import { NoEnabledApplicationsError } from '../../core/errors'
import { scopedLogger } from '../../core/logger'

import { TurboRunner } from '../turbo-runner/turbo-runner.service'
import { WorkspaceScanner } from '../workspace-scanner/workspace-scanner.service'

import type { Workspace } from '../../core/schemas'

/**
 * Which applications this repository has, as Turbo resolves them.
 *
 * ── WHY TURBO, AND NOT A LIST OR A MANIFEST WALK ────────────────────────────
 * This used to be a hard-written `COMPOSE_PROFILES -> workspace[]` map: the
 * builder had to be told, in code, which application each compose profile
 * started, and every migration made it lie (v1 apps, `bff-v2`, `setup-v2`, a
 * renamed workspace was a silent hole in the union until a container failed to
 * boot with a missing package).
 *
 * Turbo already resolves the workspace graph for every build, so the builder asks
 * it instead of re-deriving it: `turbo run build --dry=json --filter=./apps/**`
 * returns the task graph with each task's `package`, its `directory`, and its
 * `dependencies`/`dependents` edges after `^build` expansion. Two facts follow
 * from that single answer, both by construction rather than by a list:
 *
 *   - `apps/` is where an application lives. That is the convention the workspace
 *     globs, the images and `stripApplications` already share.
 *   - an APPLICATION is a workspace under `apps/` that nothing else depends on. A
 *     library can live there too (`apps/api/shared` is `@deployer/shared`), and the
 *     graph — not a heuristic — is what tells them apart.
 *
 * The union of what to build is the closure of that graph, which the planner walks
 * for the artifacts it publishes.
 */
@Injectable()
export class ApplicationDetector {
    private readonly logger = scopedLogger(ApplicationDetector.name)

    /** The directory applications live in: a convention, not a list of names. */
    static readonly APPLICATIONS_ROOT = 'apps'

    constructor(
        /**
         * Turbo's graph, when it can see the applications. The CLASS, not a structural type — Nest
         * resolves constructor metadata at runtime, and `Pick<>` erases to `Object`.
         */
        private readonly turbo: TurboRunner,
        /**
         * The fallback the CONTAINER needs: the dev image removes `apps/**` from the root manifest
         * (`stripApplications`) so the watch never builds an application inside this container, and
         * Turbo cannot report a workspace it does not know. The scanner reads the manifests on disk,
         * which still exist, so the same graph is available without re-adding the globs.
         */
        private readonly scanner: WorkspaceScanner
    ) {}

    /**
     * Resolve the applications from Turbo's build graph.
     *
     * @param root Repository root Turbo runs against.
     */
    async detect(root: string): Promise<string[]> {
        const fromTurbo = await this.fromTurbo(root)
        if (fromTurbo.length > 0) {
            this.logger.info(
                `Applications (Turbo's build graph): ${fromTurbo.join(', ')}`
            )
            return fromTurbo
        }

        // Turbo reports nothing under `apps/` only when the manifest no longer lists them, which is
        // the dev image (`stripApplications`). The manifests are still on disk, so the scanner has the
        // same edges — it is the same graph, read one layer lower.
        const fromManifests = ApplicationDetector.applications([
            ...this.scanner.scan(root).workspaces.values(),
        ])
        if (fromManifests.length === 0) {
            throw new NoEnabledApplicationsError(
                `no application workspace under ${ApplicationDetector.APPLICATIONS_ROOT}/ — every one of them is imported by another package`
            )
        }
        this.logger.info(
            `Applications (workspace manifests; apps/ is stripped from the root manifest here): ${fromManifests.join(', ')}`
        )
        return fromManifests
    }

    /** Turbo's answer, or `[]` when the manifest it can see has no application in it. */
    private async fromTurbo(root: string): Promise<string[]> {
        const plan = await this.turbo.buildPlan(root)

        // One task per package, but a task list is the wrong place to assume it: fold by package and keep
        // "something imports me" sticky.
        const packages = new Map<
            string,
            { dir: string; internalDeps: string[] }
        >()
        for (const task of plan.tasks) {
            const previous = packages.get(task.package)
            const deps = task.dependencies.map((entry) => {
                const [name] = entry.split('#')
                return name ?? entry
            })
            packages.set(task.package, {
                dir: task.directory,
                internalDeps: [
                    ...new Set([...(previous?.internalDeps ?? []), ...deps]),
                ],
            })
        }

        // Same shape the scanner returns: each workspace lists what IT imports. Turbo's edges are
        // task ids (`@deployer/x#build`), so the package name is the part before the `#`.
        return ApplicationDetector.applications(
            [...packages.entries()].map(([name, found]) => ({
                name,
                dir: found.dir,
                internalDeps: found.internalDeps,
            }))
        )
    }

    /** The shared rule: a leaf under `apps/`. Both sources answer with the same shape. */
    private static applications(workspaces: readonly Workspace[]): string[] {
        const imported = new Set(
            workspaces.flatMap((entry) => entry.internalDeps)
        )
        return workspaces
            .filter(
                (entry) =>
                    ApplicationDetector.underApplicationsRoot(entry.dir) &&
                    !imported.has(entry.name)
            )
            .map((entry) => entry.name)
            .sort()
    }

    private static underApplicationsRoot(dir: string): boolean {
        const root = ApplicationDetector.APPLICATIONS_ROOT
        return dir === root || dir.startsWith(`${root}/`)
    }
}
