/**
 * The English catalog — the source of truth for every translated string.
 *
 * Keys are flat and namespaced by surface (`nav.*`, `shell.*`, `board.*`, …); a
 * dot key is easier to grep than a nested object and keeps the translator one
 * lookup. `MessageKey` is derived from THIS object, so a key used in a component
 * cannot be invented and a key removed here breaks every call site at compile
 * time. `de.ts` is typed as `Record<MessageKey, string>`, so a missing German
 * string is a compile error too.
 *
 * This catalog is UI copy only. Data — service names, contract statuses, server
 * error sentences, dates and numbers — is never translated here.
 */
export const en = {
    // ── Navigation: daily work ──────────────────────────────────────────────
    'nav.board': 'Board',
    'nav.board.description': 'What is rolling out and what needs you',
    'nav.groups': 'Groups',
    'nav.groups.description':
        'The tree of groups and services, from the company down',
    'nav.infrastructure': 'Infrastructure',
    'nav.infrastructure.description':
        'The map of services and what they depend on',
    'nav.shared': 'Shared services',
    'nav.shared.description': 'Services other groups consume',
    'nav.databases': 'Databases',
    'nav.databases.description':
        'Managed Postgres, MySQL, MariaDB, MongoDB and Redis',
    'nav.storage': 'Storage',
    'nav.storage.description':
        'Object-storage buckets, credentials, lifecycle and usage',
    'nav.builds': 'Builds',
    'nav.builds.description':
        'Builder runs, artifacts and the project registry',
    'nav.schedules': 'Schedules',
    'nav.schedules.description':
        'Cron jobs and one-shot tasks with pause, retries and run history',
    'nav.templates': 'Templates',
    'nav.templates.description':
        'One-click apps and databases with validation and upgrades',
    'nav.releases': 'Deployments',
    'nav.releases.description': 'Rollouts, previews and approvals',
    'nav.edge': 'Edge',
    'nav.edge.description': 'Edge functions, deploys and CDN cache policy',
    'nav.fleet': 'Fleet',
    'nav.fleet.description': 'Nodes, containers, images and volumes',
    'nav.webhooks': 'Webhooks',
    'nav.webhooks.description': 'Signed outbound event deliveries',
    'nav.requests': 'Requests',
    'nav.requests.description':
        'Traefik access-log traffic, errors and latency',
    'nav.logs': 'Logs',
    'nav.logs.description': 'Persisted output across every service you can see',
    'nav.network': 'Network',
    'nav.network.description': 'Providers, tunnels and DNS',

    // ── Navigation: administration ──────────────────────────────────────────
    'nav.access': 'Access',
    'nav.access.description': 'People, roles, invitations and API keys',
    'nav.organizations': 'Organizations',
    'nav.organizations.description':
        'Tenants, memberships and organization invitations',
    'nav.audit': 'Audit',
    'nav.audit.description':
        'The tamper-evident log of privileged platform changes',
    'nav.metrics': 'Metrics',
    'nav.metrics.description': 'Operational counts and alert signals',
    'nav.traces': 'Traces',
    'nav.traces.description': 'Search the collector for a distributed trace',
    'nav.dashboards': 'Dashboards',
    'nav.dashboards.description': 'Saved metric views and panels',
    'nav.platformHealth': 'Platform health',
    'nav.platformHealth.description':
        'The overall verdict: services, ingress, engine and artifacts',
    'nav.backups': 'Backups',
    'nav.backups.description':
        'Platform database snapshots, downloads and restores',
    'nav.upgrade': 'Upgrade',
    'nav.upgrade.description':
        'The platform upgrade journal: plan, begin, apply and rollback',
    'nav.settings': 'Settings',
    'nav.settings.description':
        'Your account, company defaults and the platform',
    'nav.kubernetes': 'Kubernetes',
    'nav.kubernetes.description':
        'Clusters the runtime deploys to, and their default',
    'nav.approvals': 'Approvals',
    'nav.approvals.description': 'Requests waiting for a second pair of eyes',
    'nav.assistant': 'Assistant',
    'nav.assistant.description': 'Ask about the platform and stage suggestions',
    'nav.inbox': 'Inbox',

    // ── Navigation: palette groups ──────────────────────────────────────────
    'deep.group.infrastructure': 'Infrastructure',
    'deep.group.groups': 'Groups',
    'deep.group.databases': 'Databases',
    'deep.group.deployments': 'Deployments',
    'deep.group.fleet': 'Fleet',
    'deep.group.network': 'Network',
    'deep.group.access': 'Access',
    'deep.group.settings': 'Settings',
    'deep.chatops': 'ChatOps',
    'deep.workloadIdentity': 'Workload identity',

    // ── Navigation: palette destinations ────────────────────────────────────
    'deep.infrastructure': 'Infrastructure map',
    'deep.shared': 'Shared services',
    'deep.allServices': 'All services',
    'deep.allGroups': 'All groups and services',
    'deep.managedDatabases': 'Managed databases',
    'deep.previews': 'Preview deployments',
    'deep.pullRequestPreviews': 'Pull request previews',
    'deep.insights': 'Deployment insights',
    'deep.containers': 'Containers',
    'deep.images': 'Images',
    'deep.volumes': 'Volumes',
    'deep.joinRequests': 'Join requests',
    'deep.meshMembership': 'Mesh membership',
    'deep.fleetActivity': 'Fleet activity',
    'deep.providers': 'Providers, zones and tunnels',
    'deep.middleware': 'Middleware',
    'deep.routes': 'Routes',
    'deep.certificates': 'Certificates',
    'deep.people': 'People',
    'deep.roles': 'Roles',
    'deep.invitations': 'Invitations',
    'deep.apiKeys': 'API keys',
    'deep.organizations': 'Organizations',
    'deep.auditLog': 'Audit log',
    'deep.account': 'Your account',
    'deep.company': 'Company defaults',
    'deep.node': 'Console node',
    'deep.node.description':
        'The web app, mesh agent and bootstrap configuration of the node this console talks to',
    'deep.secrets': 'Platform secrets',
    'deep.authentication': 'Authentication',
    'deep.integrations': 'Integrations',
    'deep.notifications': 'Notifications',
    'deep.statusPage': 'Status page',
    'deep.registries': 'Image registries',
    'deep.logDrains': 'Log drains',
    'deep.usage': 'Usage, cost and billing',
    'deep.billing': 'Billing and cost',
    'deep.metering': 'Metering and quotas',
    'deep.flags': 'Feature flags',

    // ── Shell chrome ────────────────────────────────────────────────────────
    'shell.signOut': 'Sign out',
    'shell.mainNav': 'Main',
    'shell.home': 'Deployer, home',
    'shell.search': 'Search',
    'shell.searchAndCommands': 'Search and commands',
    'shell.openNavigation': 'Open navigation',
    'shell.closeNavigation': 'Close navigation',
    'shell.navigation': 'Navigation',
    'shell.skipToContent': 'Skip to content',
    'shell.inbox': 'Inbox',
    'shell.inboxCountOne': 'Inbox, {count} item needs you',
    'shell.inboxCountMany': 'Inbox, {count} items need you',

    // ── Command palette ─────────────────────────────────────────────────────
    'command.goTo': 'Go to',
    'command.pages': 'Pages',
    'command.groups': 'Groups',
    'command.services': 'Services',
    'command.appearance': 'Appearance',
    'command.lightTheme': 'Light theme',
    'command.darkTheme': 'Dark theme',
    'command.systemTheme': 'System theme',

    // ── Board (home) ────────────────────────────────────────────────────────
    'board.title': 'Board',
    'board.refresh': 'Refresh',
    'board.newDeployment': 'New deployment',
    'board.rollingOut': 'Rolling out',
    'board.rollingOutMeta': '{count} now',
    'board.recent': 'Just left',
    'board.recentMeta': '{shown} of {total} deployments',
    'board.allDeployments': 'All deployments',
    'board.needsYou': 'Needs you',
    'board.openInbox': 'Open inbox',
    'board.emptyRollingTitle': 'Nothing is rolling out',
    'board.emptyRollingHint':
        'When you ship a service, its deployment appears here while it builds and rolls out.',
    'board.emptyRecentTitle': 'No deployment has finished yet',
    'board.emptyRecentHint':
        'Finished deployments (live, failed or cancelled) are listed here, newest first. Start one from New deployment above.',
    'board.emptyNeedsTitle': 'Nothing is waiting on you',
    'board.emptyNeedsHint':
        'Approvals, failed deployments and unhealthy machines show up here.',
    'board.allQuiet': 'All quiet',
    'board.rollingOutOne': 'rolling out',
    'board.rollingOutMany': 'rolling out',
    'board.needsYouOne': 'needs you',
    'board.needsYouMany': 'need you',
    'board.updated': 'Updated',
    'board.notUpdating': 'Not updating since',
    'board.blocking': 'Blocking',
    'board.needsAction': 'Needs action',

    // ── Preferences ─────────────────────────────────────────────────────────
    'preferences.title': 'Preferences',
    'preferences.description':
        'Language, keyboard shortcuts and where the theme lives. Your language is stored on your account; the theme and shortcuts are local to this browser.',
    'preferences.shortcutsNote':
        'Shortcuts work anywhere in the console. Press ? to open this same list in a dialog.',
    'preferences.appearanceTitle': 'Appearance',
    'preferences.appearanceDescription':
        "The console's theme is a browser-local choice, not an account setting.",
    'preferences.appearanceBody':
        'Use the theme toggle in the header to switch between the system theme, light and dark. The console has no density, motion, timestamp, number-format or landing-page preference yet; those controls were removed because they did not change what you saw.',
    'preferences.tableCaption': 'Keyboard shortcuts',
    'preferences.columnKeys': 'Keys',
    'preferences.columnDoes': 'Does',
    'preferences.columnWhere': 'Where',
    'preferences.then': 'then',
    'preferences.footer':
        'Language is stored on your account. The theme is remembered by this browser; the shortcut list is the same for everyone.',
    'preferences.languageTitle': 'Language',
    'preferences.languageDescription':
        'The language of the console. The choice is stored on your account and applies on every device.',
    'preferences.languageHint':
        'Takes effect immediately, including on server-rendered pages.',

    // ── Sign-in ─────────────────────────────────────────────────────────────
    'signin.slogan': 'Ship it. Watch it land.',
    'signin.heading': 'Sign in',
    'signin.subheading':
        'Use the account an administrator created for you, or the invitation you accepted.',
    'signin.emailLabel': 'Email',
    'signin.passwordLabel': 'Password',
    'signin.couldntTitle': 'Couldn’t sign in',
    'signin.signIn': 'Sign in',
    'signin.signingIn': 'Signing in…',
    'signin.signInWithPasskey': 'Sign in with a passkey',
    'signin.alreadySignedIn':
        'You are already signed in. Taking you to the page you asked for…',
    'signin.or': 'or',
    'signin.continueWith': 'Continue with {provider}',
    'signin.backupCodeLabel': 'Backup code',
    'signin.authenticatorCodeLabel': 'Authenticator code',
    'signin.backupCodeHint':
        'One of the codes you saved when you turned on two-factor.',
    'signin.authenticatorCodeHint':
        'The 6 digits your authenticator app shows now.',
    'signin.trustDeviceLabel': 'Trust this device for 30 days',
    'signin.trustDeviceDescription':
        'It will not ask for a code again on this browser.',
    'signin.verifyAndSignIn': 'Verify and sign in',
    'signin.checking': 'Checking…',
    'signin.useBackupCode': 'Use a backup code',
    'signin.useAuthenticatorApp': 'Use the authenticator app',
    'signin.useDifferentAccount': 'Use a different account',
    'signin.errorTooManyAttempts':
        'Too many sign-in attempts. Wait a minute and try again.',
    'signin.errorRefused':
        'Sign-in was refused for this account. Ask an administrator if you expect access.',
    'signin.errorMismatch':
        'That email and password don’t match an account here.',
    'signin.errorUnreachable':
        'Could not reach the server. Check your connection and try again.',
    'signin.errorFallback': 'Sign-in failed. Try again.',
    'signin.errorSocialUnreachable':
        'Could not reach the server to start the sign-in. Check your connection and try again.',
    'signin.errorSocialStart':
        'The identity provider could not start the sign-in. Try again or use a password.',
    'signin.errorEnterCredentials': 'Enter your email and password.',
    'signin.errorPasskeyRejected':
        'The passkey was not accepted. Try again, or sign in with your password.',
    'signin.errorPasskeyUnfinished':
        'The passkey check did not finish. Try again, or sign in with your password.',
    'signin.errorEnterBackupCode': 'Enter one of your backup codes.',
    'signin.errorEnterCode': 'Enter the 6 digits from your authenticator app.',
    'signin.errorBackupRejected':
        'That backup code was not accepted. Each code works once: try another.',
    'signin.errorCodeRejected':
        'That code was not accepted. Enter the code the app shows now, or use a backup code.',

    // ── Route error boundary ────────────────────────────────────────────────
    'routeError.heading': 'The {area} could not be shown',
    'routeError.defaultArea': 'page',
    'routeError.body': 'Something failed while drawing this screen.',
    'routeError.reassuranceDefault': 'Your data is not affected.',
    'routeError.tryAgainHint':
        'Try again; if it keeps failing, check that the API is reachable or reload the page.',
    'routeError.status': 'Status',
    'routeError.code': 'Code',
    'routeError.reference': 'Reference',
    'routeError.errorReferenceLabel': 'error reference',
    'routeError.correlation': 'Correlation',
    'routeError.correlationLabel': 'correlation id',
    'routeError.details': 'Details',
    'routeError.tryAgain': 'Try again',
    'routeError.goToBoard': 'Go to the Board',
    'routeError.dashboardRecovery': 'Dashboard recovery',
    'routeError.copyDiagnostics': 'Copy diagnostics',
    'routeError.diagnosticsCopied': 'Diagnostics copied',
    'routeError.copyFailedBody': 'The browser blocked clipboard access.',
    'routeError.missingWhat': 'page at this address',
    'routeError.missingHint':
        'The link may be from before it existed, or the thing it named was deleted.',

    // ── PWA runtime (offline, update, install) ──────────────────────────────
    'pwa.offlineNoCache':
        'Offline — read-only; no cached response has been served yet',
    'pwa.offlineCached': 'Offline — showing data cached at {time}',
    'pwa.offlineBody':
        'Writes are refused while offline and nothing is queued. Reconnect, then act.',
    'pwa.updateTitle': 'A new version of Deployer is ready',
    'pwa.reload': 'Reload',
    'pwa.updateBody': 'Reload to use it. Unsaved form input is lost.',
    'pwa.installDeployer': 'Install Deployer',
    'pwa.installBody':
        'Add the console to your home screen for approvals and offline reads.',
    'pwa.notNow': 'Not now',
    'pwa.install': 'Install',

    // ── Password field ──────────────────────────────────────────────────────
    'password.show': 'Show password',
    'password.hide': 'Hide password',

    // ── Charts ──────────────────────────────────────────────────────────────
    'chart.noDataLabel': '{title}: no data',
    'chart.noData': 'No data for this period.',
    'chart.now': 'now',
    'chart.seriesNow': '{label} {value} now',
    'chart.seriesNoData': '{label} no data now',

    // ── Locale switcher ─────────────────────────────────────────────────────
    'locale.label': 'Language',
    'locale.submit': 'Apply',
    'locale.en': 'English',
    'locale.de': 'German',
} as const

export type MessageKey = keyof typeof en
