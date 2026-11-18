'use client'

import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react'
import { useState } from 'react'

import { SERVICE_PROVIDER_TYPES } from '@deployer/contracts-common'
import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Checkbox } from '@n0safe-labs/ui/components/shadcn/checkbox'
import {
    Field,
    FieldLabel,
    FieldDescription,
    FieldGroup,
    FieldSet,
    FieldLegend,
} from '@n0safe-labs/ui/components/shadcn/field'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import { githubAppEndpoints } from '@/domains/github-apps/endpoints'
import {
    useGitHubApps,
    useGitHubRepos,
    useGitHubBranches,
} from '@/domains/github-apps/hooks'

import { InertSettingBadge } from '../configuration/InertSettingBadge'

import { RequiredError } from './required-error'
import { useRunnerDetection } from './runner-detection-context'
import { runnerFromDetection } from './runner-presets'
import { SearchableSelect } from './searchable-select'

import type {
    CreateServiceFormApi,
    WizardFormData,
} from '../CreateService.hook'

const AUTH_SECRET_OPTIONS = [
    { value: 'default', label: 'Default (built-in)', disabled: false },
    {
        value: 'vault',
        label: 'HashiCorp Vault — not supported yet',
        disabled: true,
    },
    {
        value: 'aws-secrets-manager',
        label: 'AWS Secrets Manager — not supported yet',
        disabled: true,
    },
    {
        value: 'gcp-secret-manager',
        label: 'GCP Secret Manager — not supported yet',
        disabled: true,
    },
    {
        value: 'azure-key-vault',
        label: 'Azure Key Vault — not supported yet',
        disabled: true,
    },
] as const

const PROVIDER_LABELS: Record<string, string> = {
    github: 'GitHub',
    gitlab: 'GitLab',
    bitbucket: 'Bitbucket',
    'container-registry': 'Container registry (prebuilt image)',
    'artifact-bundle': 'Artifact bundle (archive URL)',
    manual: 'Manual (custom URL)',
}

const requiredInvalid = (
    touched: boolean,
    value: unknown
): boolean | undefined =>
    (touched &&
        (value === undefined ||
            value === null ||
            (typeof value === 'string' && value.trim() === ''))) ||
    undefined

const GIT_PROVIDERS = new Set(['github', 'gitlab', 'bitbucket'])
const IMAGE_PROVIDERS = new Set(['container-registry', 'artifact-bundle'])

export function StepProvider({ form }: { form: CreateServiceFormApi }) {
    return (
        <form.Subscribe
            selector={(s) => s.values.provider}
            children={(provider) => {
                const isGit = GIT_PROVIDERS.has(provider.providerId)
                const isImage = IMAGE_PROVIDERS.has(provider.providerId)

                return (
                    <FieldSet>
                        <FieldLegend>Source provider</FieldLegend>
                        <FieldDescription>
                            Choose where your service code or image comes from.
                            {provider.providerId === 'github' &&
                                ' Select a configured GitHub App, then a repository.'}
                        </FieldDescription>
                        <FieldGroup>
                            {/* Provider type selector */}
                            <form.Field
                                name="provider.providerId"
                                children={(field) => (
                                    <Field>
                                        <FieldLabel htmlFor="prov-type">
                                            Provider type{' '}
                                            <span className="text-destructive" aria-hidden="true">*</span><span className="sr-only">(required)</span>
                                        </FieldLabel>
                                        <Select
                                            value={field.state.value}
                                            onValueChange={(
                                                v: typeof field.state.value
                                            ) => {
                                                const defaults =
                                                    v === 'github'
                                                        ? {
                                                              providerAppId: '',
                                                              sourceUrl: '',
                                                              branch: 'main',
                                                              autoSyncEnabled: true,
                                                              webhookEnabled: false,
                                                              authSecretRef:
                                                                  'default',
                                                          }
                                                        : v === 'gitlab' ||
                                                            v === 'bitbucket'
                                                          ? {
                                                                sourceUrl: '',
                                                                branch: 'main',
                                                                autoSyncEnabled: true,
                                                                webhookEnabled: false,
                                                                authSecretRef:
                                                                    'default',
                                                            }
                                                          : v ===
                                                              'container-registry'
                                                            ? {
                                                                  sourceUrl: '',
                                                                  authSecretRef:
                                                                      'default',
                                                              }
                                                            : v ===
                                                                'artifact-bundle'
                                                              ? {
                                                                    sourceUrl:
                                                                        '',
                                                                    authSecretRef:
                                                                        'default',
                                                                }
                                                              : {
                                                                    sourceUrl:
                                                                        '',
                                                                    autoSyncEnabled: true,
                                                                    authSecretRef:
                                                                        'default',
                                                                }
                                                form.setFieldValue('provider', {
                                                    providerId: v,
                                                    config: defaults,
                                                } as WizardFormData['provider'])
                                            }}
                                        >
                                            <SelectTrigger id="prov-type">
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {SERVICE_PROVIDER_TYPES.map(
                                                    (p) => (
                                                        <SelectItem
                                                            key={p}
                                                            value={p}
                                                        >
                                                            {PROVIDER_LABELS[
                                                                p
                                                            ] ?? p}
                                                        </SelectItem>
                                                    )
                                                )}
                                            </SelectContent>
                                        </Select>
                                        <FieldDescription>
                                            Where the platform fetches your code
                                            or image from. Everything after this
                                            step depends on it.
                                        </FieldDescription>
                                    </Field>
                                )}
                            />

                            {/* ── GitHub-specific: dynamic app → repo → branch picker ── */}
                            {provider.providerId === 'github' && (
                                <GitHubSourcePicker form={form} />
                            )}

                            {/* ── Git (non-GitHub): manual URL + branch ── */}
                            {isGit && provider.providerId !== 'github' && (
                                <>
                                    <form.Field
                                        name="provider.config.sourceUrl"
                                        children={(f) => (
                                            <Field
                                                data-invalid={requiredInvalid(
                                                    f.state.meta.isTouched,
                                                    f.state.value
                                                )}
                                            >
                                                <FieldLabel htmlFor="provider-source-url">
                                                    Repository URL{' '}
                                                    <span className="text-destructive" aria-hidden="true">*</span><span className="sr-only">(required)</span>
                                                </FieldLabel>
                                                <Input
                                                    id="provider-source-url"
                                                    value={f.state.value}
                                                    onBlur={f.handleBlur}
                                                    onChange={(e) => {
                                                        f.handleChange(
                                                            e.target.value
                                                        )
                                                    }}
                                                    placeholder="https://gitlab.com/org/repo"
                                                    aria-invalid={requiredInvalid(
                                                        f.state.meta.isTouched,
                                                        f.state.value
                                                    )}
                                                />
                                                <RequiredError
                                                    touched={
                                                        f.state.meta.isTouched
                                                    }
                                                    value={f.state.value}
                                                    message="Enter the repository URL."
                                                />
                                            </Field>
                                        )}
                                    />
                                    <form.Field
                                        name="provider.config.branch"
                                        children={(f) => (
                                            <Field
                                                data-invalid={requiredInvalid(
                                                    f.state.meta.isTouched,
                                                    f.state.value
                                                )}
                                            >
                                                <FieldLabel htmlFor="provider-branch-git">
                                                    Branch{' '}
                                                    <span className="text-destructive" aria-hidden="true">*</span><span className="sr-only">(required)</span>
                                                </FieldLabel>
                                                <Input
                                                    id="provider-branch-git"
                                                    value={f.state.value}
                                                    onBlur={f.handleBlur}
                                                    onChange={(e) => {
                                                        f.handleChange(
                                                            e.target.value
                                                        )
                                                    }}
                                                    placeholder="main"
                                                    aria-invalid={requiredInvalid(
                                                        f.state.meta.isTouched,
                                                        f.state.value
                                                    )}
                                                />
                                                <FieldDescription>
                                                    The branch deployed by
                                                    default.
                                                </FieldDescription>
                                                <RequiredError
                                                    touched={
                                                        f.state.meta.isTouched
                                                    }
                                                    value={f.state.value}
                                                    message="Enter a branch name."
                                                />
                                            </Field>
                                        )}
                                    />
                                </>
                            )}

                            {/* ── Image provider: URL only ── */}
                            {isImage && (
                                <form.Field
                                    name="provider.config.sourceUrl"
                                    children={(f) => (
                                        <Field>
                                            <FieldLabel htmlFor="provider-source-url">
                                                {provider.providerId ===
                                                'container-registry'
                                                    ? 'Image URL'
                                                    : 'Bundle download URL'}{' '}
                                                <span className="text-destructive" aria-hidden="true">*</span><span className="sr-only">(required)</span>
                                            </FieldLabel>
                                            <Input
                                                id="provider-source-url"
                                                value={f.state.value}
                                                onBlur={f.handleBlur}
                                                onChange={(e) => {
                                                    f.handleChange(
                                                        e.target.value
                                                    )
                                                }}
                                                placeholder={
                                                    provider.providerId ===
                                                    'container-registry'
                                                        ? 'nginx:latest'
                                                        : 'https://storage.example.com/bundle.tar.gz'
                                                }
                                                aria-invalid={requiredInvalid(
                                                    f.state.meta.isTouched,
                                                    f.state.value
                                                )}
                                            />
                                            <RequiredError
                                                touched={f.state.meta.isTouched}
                                                value={f.state.value}
                                                message={
                                                    provider.providerId ===
                                                    'container-registry'
                                                        ? 'Enter the image reference.'
                                                        : 'Enter the bundle URL.'
                                                }
                                            />
                                            <FieldDescription>
                                                {provider.providerId ===
                                                'container-registry'
                                                    ? 'Full container image reference.'
                                                    : 'URL to download the artifact archive from.'}
                                            </FieldDescription>
                                        </Field>
                                    )}
                                />
                            )}

                            {/* ── Manual: free-form URL ── */}
                            {provider.providerId === 'manual' && (
                                <form.Field
                                    name="provider.config.sourceUrl"
                                    children={(f) => (
                                        <Field
                                            data-invalid={requiredInvalid(
                                                f.state.meta.isTouched,
                                                f.state.value
                                            )}
                                        >
                                            <FieldLabel htmlFor="provider-source-url">
                                                Source URL{' '}
                                                <span className="text-destructive" aria-hidden="true">*</span><span className="sr-only">(required)</span>
                                            </FieldLabel>
                                            <Input
                                                id="provider-source-url"
                                                value={f.state.value}
                                                onBlur={f.handleBlur}
                                                onChange={(e) => {
                                                    f.handleChange(
                                                        e.target.value
                                                    )
                                                }}
                                                placeholder="https://..."
                                                aria-invalid={requiredInvalid(
                                                    f.state.meta.isTouched,
                                                    f.state.value
                                                )}
                                            />
                                            <FieldDescription>
                                                Any URL the platform can
                                                download the source from.
                                            </FieldDescription>
                                            <RequiredError
                                                touched={f.state.meta.isTouched}
                                                value={f.state.value}
                                                message="Enter the source URL."
                                            />
                                        </Field>
                                    )}
                                />
                            )}

                            {/* ── Shared fields for git providers ── */}
                            {isGit && (
                                <>
                                    <form.Field
                                        name="provider.config.autoSyncEnabled"
                                        children={(f) => (
                                            <Field orientation="horizontal">
                                                <Checkbox
                                                    id="provider-autosync"
                                                    checked={f.state.value}
                                                    onCheckedChange={(c) => {
                                                        f.handleChange(
                                                            c === true
                                                        )
                                                    }}
                                                />
                                                <FieldLabel htmlFor="provider-autosync">
                                                    Auto-sync source on push
                                                    <InertSettingBadge id="provider.autoSyncEnabled" />
                                                </FieldLabel>
                                                <FieldDescription>
                                                    Redeploy automatically when
                                                    new commits arrive on the
                                                    branch.
                                                </FieldDescription>
                                            </Field>
                                        )}
                                    />
                                    <form.Field
                                        name="provider.config.webhookEnabled"
                                        children={(f) => (
                                            <Field orientation="horizontal">
                                                <Checkbox
                                                    id="provider-webhook"
                                                    checked={f.state.value}
                                                    onCheckedChange={(c) => {
                                                        f.handleChange(
                                                            c === true
                                                        )
                                                    }}
                                                />
                                                <FieldLabel htmlFor="provider-webhook">
                                                    Register webhook
                                                    <InertSettingBadge id="provider.webhookEnabled" />
                                                </FieldLabel>
                                                <FieldDescription>
                                                    Let the Git host notify the
                                                    platform on every push
                                                    (needed for instant
                                                    auto-sync).
                                                </FieldDescription>
                                            </Field>
                                        )}
                                    />
                                </>
                            )}

                            {/* ── Auth secret (all providers) ── */}
                            <form.Field
                                name="provider.config.authSecretRef"
                                children={(f) => (
                                    <Field>
                                        <FieldLabel htmlFor="provider-auth-secret">
                                            Auth secret
                                        </FieldLabel>
                                        <Select
                                            value={f.state.value}
                                            onValueChange={(v) => {
                                                f.handleChange(v)
                                            }}
                                        >
                                            <SelectTrigger id="provider-auth-secret">
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {AUTH_SECRET_OPTIONS.map(
                                                    (opt) => (
                                                        <SelectItem
                                                            key={opt.value}
                                                            value={opt.value}
                                                            disabled={
                                                                opt.disabled
                                                            }
                                                        >
                                                            {opt.label}
                                                        </SelectItem>
                                                    )
                                                )}
                                            </SelectContent>
                                        </Select>
                                        <FieldDescription>
                                            Only the built-in default is
                                            resolved today. The API stores the
                                            other references but never reads
                                            them, so they are disabled until the
                                            resolver lands (PROJ-023).
                                        </FieldDescription>
                                    </Field>
                                )}
                            />
                        </FieldGroup>
                    </FieldSet>
                )
            }}
        />
    )
}

/** ─── Dynamic GitHub picker: App → Repository → (branch auto-fill) ─── */
function GitHubSourcePicker({ form }: { form: CreateServiceFormApi }) {
    const { data: appsData, isLoading: appsLoading } = useGitHubApps()
    const apps = appsData?.apps ?? []

    return (
        <FieldGroup>
            {/* Provider app */}
            <Field>
                <FieldLabel htmlFor="provider-app">
                    GitHub App <span aria-hidden="true" className="text-destructive">*</span><span className="sr-only">(required)</span>
                </FieldLabel>
                <FieldDescription>
                    The GitHub App installation the platform uses to read your
                    repositories.
                </FieldDescription>
                {appsLoading ? (
                    <div className="text-muted-foreground flex items-center gap-2 text-sm">
                        <Loader2 aria-hidden className="size-4 animate-spin" /> Loading
                        apps…
                    </div>
                ) : apps.length === 0 ? (
                    <div className="space-y-3">
                        <Alert variant="destructive">
                            <AlertTriangle aria-hidden className="size-4" />
                            <AlertTitle>No GitHub App configured</AlertTitle>
                            <AlertDescription>
                                Connect a GitHub App first so this service can
                                read your repositories.
                            </AlertDescription>
                        </Alert>
                        {/* No action: the provider hub is deleted and
                            `/settings/integrations` is a wave-2 route. */}
                        <p className="text-muted-foreground text-xs">
                            A platform administrator connects GitHub from the
                            platform settings.
                        </p>
                    </div>
                ) : (
                    <div className="space-y-2">
                        <form.Field
                            name="provider.config.providerAppId"
                            children={(f) => (
                                <SearchableSelect
                                    id="provider-app"
                                    value={f.state.value}
                                    onChange={(v) => {
                                        f.handleChange(v)
                                        form.setFieldValue(
                                            'provider.config.sourceUrl',
                                            ''
                                        )
                                    }}
                                    options={apps.map(
                                        (a: {
                                            id: string
                                            name: string
                                            isActive: boolean
                                        }) => ({
                                            value: a.id,
                                            label: a.name,
                                            badge: a.isActive
                                                ? undefined
                                                : 'inactive',
                                        })
                                    )}
                                    placeholder="Select a GitHub App"
                                    searchPlaceholder="Search apps…"
                                    emptyMessage="No GitHub App matches."
                                />
                            )}
                        />

                    </div>
                )}
            </Field>

            {/* Repository picker — only shown when an app is selected */}
            <form.Subscribe
                selector={(s) =>
                    (s.values.provider.config as { providerAppId?: string })
                        .providerAppId ?? ''
                }
                children={(appId) =>
                    appId ? (
                        <RepoPickerForApp appId={appId} form={form} />
                    ) : null
                }
            />
        </FieldGroup>
    )
}

/** Repo picker that loads repos for a specific GitHub App. */
function RepoPickerForApp({
    appId,
    form,
}: {
    appId: string
    form: CreateServiceFormApi
}) {
    const { setDetection, setSource } = useRunnerDetection()
    const {
        data: reposRaw,
        isLoading: reposLoading,
        isError: reposError,
        refetch: refetchRepos,
    } = useGitHubRepos(appId)
    const reposData = reposRaw as
        | {
              repos: {
                  full_name: string
                  html_url: string
                  default_branch: string
                  language: string | null
                  private: boolean
              }[]
              _meta?: {
                  installed?: boolean
                  appName?: string | null
                  message?: string
              }
          }
        | undefined
    const repos = reposData?.repos ?? []
    const meta = reposData?._meta
    const installUrl = meta?.appName
        ? `https://github.com/apps/${encodeURIComponent(meta.appName)}/installations/new`
        : `https://github.com/apps/${encodeURIComponent(appId)}/installations/new`
    const [detecting, setDetecting] = useState(false)
    const [refreshing, setRefreshing] = useState(false)
    const [selectedRepo, setSelectedRepo] = useState<{
        owner: string
        repo: string
    } | null>(null)

    // Load branches once a repo is selected (owner/repo parsed from full_name).
    const {
        data: branchesData,
        isLoading: branchesLoading,
        isError: branchesError,
        refetch: refetchBranches,
    } = useGitHubBranches(selectedRepo?.owner, selectedRepo?.repo, appId)
    const branches = branchesData?.branches ?? []

    const handleRetry = async () => {
        setRefreshing(true)
        try {
            await refetchRepos()
        } finally {
            setRefreshing(false)
        }
    }

    const handleRepoSelect = async (fullName: string) => {
        const repo = repos.find(
            (r: { full_name: string }) => r.full_name === fullName
        )
        if (!repo) return
        form.setFieldValue('provider.config.sourceUrl', repo.html_url)
        form.setFieldValue('provider.config.branch', repo.default_branch)

        const [owner, repoName] = fullName.split('/')
        if (!owner || !repoName) return
        setSelectedRepo({ owner, repo: repoName })
        setSource({ owner, repo: repoName, appId })
        setDetecting(true)
        try {
            const result = await githubAppEndpoints.detectRunner.call({
                params: { owner, repo: repoName },
                query: { providerAppId: appId },
            })
            const builder =
                result.defaultBuilder ?? result.detected[0]?.builderId ?? null
            const hints = result.detected[0]?.config ?? null
            if (builder) {
                form.setFieldValue(
                    'runner',
                    runnerFromDetection(builder, hints)
                )
                setDetection(builder, hints)
            } else {
                setDetection(null, null)
            }
        } catch {
            // detection is best-effort
            setDetection(null, null)
        } finally {
            setDetecting(false)
        }
    }

    return (
        <>
            <Field>
                <FieldLabel htmlFor="provider-repository">
                    Repository <span aria-hidden="true" className="text-destructive">*</span><span className="sr-only">(required)</span>
                </FieldLabel>
                {reposLoading ? (
                    <div className="text-muted-foreground flex items-center gap-2 text-sm">
                        <Loader2 aria-hidden className="size-4 animate-spin" /> Loading
                        repositories…
                    </div>
                ) : reposError ? (
                    <div className="space-y-2">
                        <Alert variant="destructive">
                            <AlertTriangle aria-hidden className="size-4" />
                            <AlertTitle>Failed to load repositories</AlertTitle>
                            <AlertDescription>
                                Could not fetch repositories for this GitHub
                                App. The app may have been removed, or GitHub is
                                unreachable.
                            </AlertDescription>
                        </Alert>
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="gap-1.5"
                            onClick={() => {
                                void handleRetry()
                            }}
                            disabled={refreshing}
                        >
                            {refreshing ? (
                                <Loader2 aria-hidden className="size-4 animate-spin" />
                            ) : (
                                <RefreshCw aria-hidden className="size-4" />
                            )}{' '}
                            Retry
                        </Button>
                    </div>
                ) : meta && !meta.installed ? (
                    <Alert>
                        <AlertTriangle aria-hidden className="size-4" />
                        <AlertTitle>App not installed</AlertTitle>
                        <AlertDescription>
                            {meta.message ??
                                'This GitHub App is not yet installed on any repositories.'}{' '}
                            Install it from the{' '}
                            <a
                                href={installUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="underline"
                            >
                                GitHub installation page
                            </a>
                            .
                        </AlertDescription>
                    </Alert>
                ) : repos.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No repositories found for this app.
                    </p>
                ) : (
                    <div className="space-y-1.5">
                        <SearchableSelect
                            id="provider-repository"
                            value={
                                repos.find(
                                    (r: { html_url: string }) =>
                                        r.html_url ===
                                        form.state.values.provider.config
                                            .sourceUrl
                                )?.full_name ?? ''
                            }
                            onChange={(v) => {
                                void handleRepoSelect(v)
                            }}
                            options={repos.map(
                                (r: {
                                    full_name: string
                                    html_url: string
                                    language: string | null
                                    private: boolean
                                }) => ({
                                    value: r.full_name,
                                    label: r.full_name,
                                    description:
                                        [
                                            r.language,
                                            r.private ? 'private' : null,
                                        ]
                                            .filter(Boolean)
                                            .join(' · ') || undefined,
                                })
                            )}
                            placeholder="Search or select a repository…"
                            searchPlaceholder="Type to search repositories…"
                            emptyMessage="No repository matches."
                            allowCustom={false}
                        />
                        {detecting && (
                            <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
                                <Loader2 aria-hidden className="size-4 animate-spin" />{' '}
                                Detecting runner builder…
                            </p>
                        )}
                    </div>
                )}
            </Field>

            {/* Branch — loaded from the GitHub API once a repo is selected */}
            <form.Field
                name="provider.config.branch"
                children={(f) => (
                    <Field>
                        <FieldLabel htmlFor="provider-branch">
                            Branch <span aria-hidden="true" className="text-destructive">*</span><span className="sr-only">(required)</span>
                        </FieldLabel>
                        {!selectedRepo ? (
                            <Input
                                id="provider-branch"
                                value={f.state.value}
                                onBlur={f.handleBlur}
                                onChange={(e) => {
                                    f.handleChange(e.target.value)
                                }}
                                placeholder="Select a repository first"
                                required
                                disabled
                            />
                        ) : branchesLoading ? (
                            <div className="text-muted-foreground flex items-center gap-2 text-sm">
                                <Loader2 aria-hidden className="size-4 animate-spin" />{' '}
                                Loading branches…
                            </div>
                        ) : branchesError ? (
                            <div className="space-y-2">
                                <p className="text-destructive text-sm">
                                    Failed to load branches.
                                </p>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => {
                                        void refetchBranches()
                                    }}
                                >
                                    Retry
                                </Button>
                            </div>
                        ) : branches.length === 0 ? (
                            <div className="space-y-2">
                                <p className="text-muted-foreground text-sm">
                                    No branches found for this repository.
                                </p>
                                <Input
                                    id="provider-branch"
                                    value={f.state.value}
                                    onChange={(e) => {
                                        f.handleChange(e.target.value)
                                    }}
                                    placeholder="Type a branch name"
                                />
                            </div>
                        ) : (
                            <SearchableSelect
                                id="provider-branch"
                                value={f.state.value}
                                onChange={(v: string) => {
                                    f.handleChange(v)
                                }}
                                options={branches.map((b) => ({
                                    value: b.name,
                                    label: b.name,
                                }))}
                                placeholder="Select a branch"
                                searchPlaceholder="Type to search branches…"
                                emptyMessage="No branch matches."
                                allowCustom
                            />
                        )}
                    </Field>
                )}
            />
        </>
    )
}
