# @deployer/cli

The Deployer command line. It is a client of the public BFF: device-flow login,
projects, services, releases, approvals, release sets, previews, domains,
environment variables, managed databases, platform backups, access and audit.

```bash
bun add --global @deployer/cli
deployer login --api https://deployer.example.com
deployer projects list
```

`--json` prints one machine-readable envelope on stdout. `--quiet` suppresses
human output; diagnostics always go to stderr.

## Command groups

| Group                  | Commands                                                                                                         |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Projects               | `projects list`, `show`, `create`, `logs`                                                                        |
| Services               | `services list`, `create`, `redeploy`                                                                            |
| Deployments (releases) | `deployments list`, `logs`, `create`, `cancel`, `retry`, `rollback`, `promote`, `approve`, `reject`, `approvals` |
| Release sets           | `deployments sets list`, `show`, `create`, `rollback`                                                            |
| Previews               | `deployments previews list`, `extend`, `destroy`                                                                 |
| Domains                | `domains list`, `add`, `verify`, `remove`                                                                        |
| Environment            | `env list`, `set`, `unset`                                                                                       |
| Databases              | `databases list`, `show`, `create`, `delete`, `start`, `stop`, `restart`, `connection`, `backups`                |
| Backups                | `backups list`, `create`, `restore`, `drill`, `copy`, `delete`                                                   |
| Access                 | `access overview`, `users`, `user`, `roles`, `keys`, `invitations`, `audit`                                      |
| Audit                  | `audit list`, `verify`, `export`, `retention`                                                                    |
| Platform               | `health`, `nodes`, `whoami`                                                                                      |

`backups restore` and `backups delete` require `--yes`. `databases connection`
prints a one-time secret; treat stdout as sensitive.

## Build and publish

```bash
bun run --cwd apps/cli build         # bundled dist/main.js (Bun target)
bun run --cwd apps/cli pack:prepare  # dist/package.json + README for the tarball
bun run --cwd apps/cli test:install  # packs, installs and runs the installed bin
```

The build bundles every workspace package and runtime dependency into one
`dist/main.js`; the publishable manifest is generated in `dist` so npm never
tries to resolve a private `@deployer/*` package. The source workspace package
stays private; `dist/package.json` is the published one. The workflow publishes
on a `cli-vX.Y.Z` tag after the install smoke test passes. It requires Bun 1.4+
at runtime.

See `apps/doc/content/docs/guides/cli.mdx` for the full walkthrough.
