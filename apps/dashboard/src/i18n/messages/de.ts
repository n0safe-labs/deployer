import type { MessageKey } from './en'

/**
 * The German catalog.
 *
 * Typed as `Record<MessageKey, string>`: adding an English key without its German
 * counterpart is a compile error, which is the whole point of the flat catalog.
 * Translations may be revised freely; the keys are the contract.
 */
export const de: Record<MessageKey, string> = {
    // ── Navigation: daily work ──────────────────────────────────────────────
    'nav.board': 'Übersicht',
    'nav.board.description': 'Was gerade ausgerollt wird und was dich braucht',
    'nav.groups': 'Gruppen',
    'nav.groups.description':
        'Der Baum aus Gruppen und Diensten, von der Firma bis nach unten',
    'nav.infrastructure': 'Infrastruktur',
    'nav.infrastructure.description':
        'Die Karte der Dienste und ihrer Abhängigkeiten',
    'nav.shared': 'Gemeinsame Dienste',
    'nav.shared.description': 'Dienste, die andere Gruppen nutzen',
    'nav.databases': 'Datenbanken',
    'nav.databases.description':
        'Verwaltete Postgres-, MySQL-, MariaDB-, MongoDB- und Redis-Instanzen',
    'nav.storage': 'Speicher',
    'nav.storage.description':
        'Objektspeicher-Buckets, Zugangsdaten, Lebenszyklus und Nutzung',
    'nav.builds': 'Builds',
    'nav.builds.description':
        'Builder-Läufe, Artefakte und die Projekt-Registry',
    'nav.schedules': 'Zeitpläne',
    'nav.schedules.description':
        'Cron-Jobs und einmalige Aufgaben mit Pause, Wiederholungen und Verlauf',
    'nav.templates': 'Vorlagen',
    'nav.templates.description':
        'Apps und Datenbanken mit einem Klick, inklusive Prüfung und Upgrades',
    'nav.releases': 'Deployments',
    'nav.releases.description': 'Rollouts, Vorschauen und Freigaben',
    'nav.edge': 'Edge',
    'nav.edge.description':
        'Edge-Funktionen, Deploys und CDN-Cache-Richtlinien',
    'nav.fleet': 'Flotte',
    'nav.fleet.description': 'Knoten, Container, Images und Volumes',
    'nav.webhooks': 'Webhooks',
    'nav.webhooks.description': 'Signierte ausgehende Ereigniszustellungen',
    'nav.requests': 'Anfragen',
    'nav.requests.description':
        'Traefik-Zugriffsprotokolle: Verkehr, Fehler und Latenz',
    'nav.logs': 'Protokolle',
    'nav.logs.description':
        'Gespeicherte Ausgaben aller Dienste, die du sehen kannst',
    'nav.network': 'Netzwerk',
    'nav.network.description': 'Anbieter, Tunnel und DNS',

    // ── Navigation: administration ──────────────────────────────────────────
    'nav.access': 'Zugriff',
    'nav.access.description': 'Personen, Rollen, Einladungen und API-Schlüssel',
    'nav.organizations': 'Organisationen',
    'nav.organizations.description':
        'Mandanten, Mitgliedschaften und Organisationseinladungen',
    'nav.audit': 'Audit',
    'nav.audit.description':
        'Das manipulationssichere Protokoll privilegierter Plattformänderungen',
    'nav.metrics': 'Metriken',
    'nav.metrics.description': 'Betriebskennzahlen und Alarmsignale',
    'nav.traces': 'Traces',
    'nav.traces.description':
        'Den Collector nach einem verteilten Trace durchsuchen',
    'nav.dashboards': 'Dashboards',
    'nav.dashboards.description': 'Gespeicherte Metrikansichten und Panels',
    'nav.platformHealth': 'Plattformzustand',
    'nav.platformHealth.description':
        'Das Gesamturteil: Dienste, Ingress, Engine und Artefakte',
    'nav.backups': 'Backups',
    'nav.backups.description':
        'Snapshots, Downloads und Wiederherstellungen der Plattformdatenbank',
    'nav.upgrade': 'Upgrade',
    'nav.upgrade.description':
        'Das Upgrade-Journal der Plattform: planen, beginnen, anwenden und zurückrollen',
    'nav.settings': 'Einstellungen',
    'nav.settings.description': 'Dein Konto, Firmenstandards und die Plattform',
    'nav.kubernetes': 'Kubernetes',
    'nav.kubernetes.description':
        'Cluster, in die die Runtime deployt, und ihr Standard',
    'nav.approvals': 'Freigaben',
    'nav.approvals.description': 'Anfragen, die auf eine zweite Person warten',
    'nav.assistant': 'Assistent',
    'nav.assistant.description':
        'Frag die Plattform und bereite Vorschläge vor',
    'nav.inbox': 'Posteingang',

    // ── Navigation: palette groups ──────────────────────────────────────────
    'deep.group.infrastructure': 'Infrastruktur',
    'deep.group.groups': 'Gruppen',
    'deep.group.databases': 'Datenbanken',
    'deep.group.deployments': 'Deployments',
    'deep.group.fleet': 'Flotte',
    'deep.group.network': 'Netzwerk',
    'deep.group.access': 'Zugriff',
    'deep.group.settings': 'Einstellungen',
    'deep.chatops': 'ChatOps',
    'deep.workloadIdentity': 'Workload-Identität',

    // ── Navigation: palette destinations ────────────────────────────────────
    'deep.infrastructure': 'Infrastrukturkarte',
    'deep.shared': 'Gemeinsame Dienste',
    'deep.allServices': 'Alle Dienste',
    'deep.allGroups': 'Alle Gruppen und Dienste',
    'deep.managedDatabases': 'Verwaltete Datenbanken',
    'deep.previews': 'Vorschau-Deployments',
    'deep.pullRequestPreviews': 'Pull-Request-Vorschauen',
    'deep.insights': 'Deployment-Einblicke',
    'deep.containers': 'Container',
    'deep.images': 'Images',
    'deep.volumes': 'Volumes',
    'deep.joinRequests': 'Beitrittsanfragen',
    'deep.meshMembership': 'Mesh-Mitgliedschaft',
    'deep.fleetActivity': 'Flottenaktivität',
    'deep.providers': 'Anbieter, Zonen und Tunnel',
    'deep.middleware': 'Middleware',
    'deep.routes': 'Routen',
    'deep.certificates': 'Zertifikate',
    'deep.people': 'Personen',
    'deep.roles': 'Rollen',
    'deep.invitations': 'Einladungen',
    'deep.apiKeys': 'API-Schlüssel',
    'deep.organizations': 'Organisationen',
    'deep.auditLog': 'Audit-Protokoll',
    'deep.account': 'Dein Konto',
    'deep.company': 'Firmenstandards',
    'deep.node': 'Konsolenknoten',
    'deep.node.description':
        'Die Web-App, der Mesh-Agent und die Bootstrap-Konfiguration des Knotens, mit dem diese Konsole spricht',
    'deep.secrets': 'Plattformgeheimnisse',
    'deep.authentication': 'Authentifizierung',
    'deep.integrations': 'Integrationen',
    'deep.notifications': 'Benachrichtigungen',
    'deep.statusPage': 'Statusseite',
    'deep.registries': 'Image-Registries',
    'deep.logDrains': 'Log-Drains',
    'deep.usage': 'Nutzung, Kosten und Abrechnung',
    'deep.billing': 'Abrechnung und Kosten',
    'deep.metering': 'Messung und Kontingente',
    'deep.flags': 'Feature-Flags',

    // ── Shell chrome ────────────────────────────────────────────────────────
    'shell.signOut': 'Abmelden',
    'shell.mainNav': 'Hauptnavigation',
    'shell.home': 'Deployer, Startseite',
    'shell.search': 'Suchen',
    'shell.searchAndCommands': 'Suchen und Befehle',
    'shell.openNavigation': 'Navigation öffnen',
    'shell.closeNavigation': 'Navigation schließen',
    'shell.navigation': 'Navigation',
    'shell.skipToContent': 'Zum Inhalt springen',
    'shell.inbox': 'Posteingang',
    'shell.inboxCountOne': 'Posteingang, {count} Eintrag braucht dich',
    'shell.inboxCountMany': 'Posteingang, {count} Einträge brauchen dich',

    // ── Command palette ─────────────────────────────────────────────────────
    'command.goTo': 'Springe zu',
    'command.pages': 'Seiten',
    'command.groups': 'Gruppen',
    'command.services': 'Dienste',
    'command.appearance': 'Darstellung',
    'command.lightTheme': 'Helles Design',
    'command.darkTheme': 'Dunkles Design',
    'command.systemTheme': 'Systemdesign',

    // ── Board (home) ────────────────────────────────────────────────────────
    'board.title': 'Übersicht',
    'board.refresh': 'Aktualisieren',
    'board.newDeployment': 'Neues Deployment',
    'board.rollingOut': 'Wird ausgerollt',
    'board.rollingOutMeta': '{count} jetzt',
    'board.recent': 'Gerade abgeschlossen',
    'board.recentMeta': '{shown} von {total} Deployments',
    'board.allDeployments': 'Alle Deployments',
    'board.needsYou': 'Braucht dich',
    'board.openInbox': 'Posteingang öffnen',
    'board.emptyRollingTitle': 'Es wird gerade nichts ausgerollt',
    'board.emptyRollingHint':
        'Wenn du einen Dienst auslieferst, erscheint sein Deployment hier, während es gebaut und ausgerollt wird.',
    'board.emptyRecentTitle': 'Noch kein Deployment abgeschlossen',
    'board.emptyRecentHint':
        'Abgeschlossene Deployments (live, fehlgeschlagen oder abgebrochen) erscheinen hier, das neueste zuerst. Starte eines über „Neues Deployment“ oben.',
    'board.emptyNeedsTitle': 'Nichts wartet auf dich',
    'board.emptyNeedsHint':
        'Freigaben, fehlgeschlagene Deployments und ungesunde Maschinen erscheinen hier.',
    'board.allQuiet': 'Alles ruhig',
    'board.rollingOutOne': 'wird ausgerollt',
    'board.rollingOutMany': 'werden ausgerollt',
    'board.needsYouOne': 'braucht dich',
    'board.needsYouMany': 'brauchen dich',
    'board.updated': 'Aktualisiert',
    'board.notUpdating': 'Keine Aktualisierung seit',
    'board.blocking': 'Blockierend',
    'board.needsAction': 'Handlung nötig',

    // ── Preferences ─────────────────────────────────────────────────────────
    'preferences.title': 'Präferenzen',
    'preferences.description':
        'Sprache, Tastenkürzel und wo das Design zu finden ist. Deine Sprache wird im Konto gespeichert; Design und Tastenkürzel gelten nur in diesem Browser.',
    'preferences.shortcutsNote':
        'Tastenkürzel funktionieren überall in der Konsole. Drücke ?, um dieselbe Liste in einem Dialog zu öffnen.',
    'preferences.appearanceTitle': 'Darstellung',
    'preferences.appearanceDescription':
        'Das Design der Konsole gilt nur in diesem Browser und ist keine Kontoeinstellung.',
    'preferences.appearanceBody':
        'Wechsle über den Design-Schalter in der Kopfzeile zwischen Systemdesign, Hell und Dunkel. Die Konsole hat noch keine Einstellungen für Dichte, Bewegung, Zeitstempel, Zahlenformat oder Startseite; diese Regler wurden entfernt, weil sie nichts an der Ansicht geändert haben.',
    'preferences.tableCaption': 'Tastenkürzel',
    'preferences.columnKeys': 'Tasten',
    'preferences.columnDoes': 'Wirkung',
    'preferences.columnWhere': 'Wo',
    'preferences.then': 'dann',
    'preferences.footer':
        'Die Sprache wird in deinem Konto gespeichert. Das Design merkt sich dieser Browser; die Tastenkürzel sind für alle gleich.',
    'preferences.languageTitle': 'Sprache',
    'preferences.languageDescription':
        'Die Sprache der Konsole. Die Auswahl wird in deinem Konto gespeichert und gilt auf jedem Gerät.',
    'preferences.languageHint':
        'Wirkt sofort, auch auf serverseitig gerenderten Seiten.',

    // ── Sign-in ─────────────────────────────────────────────────────────────
    'signin.slogan': 'Ausrollen. Ankommen sehen.',
    'signin.heading': 'Anmelden',
    'signin.subheading':
        'Melde dich mit dem Konto an, das ein Admin für dich erstellt hat, oder mit der Einladung, die du angenommen hast.',
    'signin.emailLabel': 'E-Mail',
    'signin.passwordLabel': 'Passwort',
    'signin.couldntTitle': 'Anmeldung fehlgeschlagen',
    'signin.signIn': 'Anmelden',
    'signin.signingIn': 'Anmeldung läuft…',
    'signin.signInWithPasskey': 'Mit Passkey anmelden',
    'signin.alreadySignedIn':
        'Du bist bereits angemeldet. Du wirst zur gewünschten Seite gebracht…',
    'signin.or': 'oder',
    'signin.continueWith': 'Weiter mit {provider}',
    'signin.backupCodeLabel': 'Backup-Code',
    'signin.authenticatorCodeLabel': 'Authenticator-Code',
    'signin.backupCodeHint':
        'Einer der Codes, die du beim Aktivieren der Zwei-Faktor-Authentifizierung gespeichert hast.',
    'signin.authenticatorCodeHint':
        'Die 6 Ziffern, die deine Authenticator-App gerade zeigt.',
    'signin.trustDeviceLabel': 'Diesem Gerät 30 Tage lang vertrauen',
    'signin.trustDeviceDescription':
        'In diesem Browser wird kein Code mehr abgefragt.',
    'signin.verifyAndSignIn': 'Prüfen und anmelden',
    'signin.checking': 'Prüfung läuft…',
    'signin.useBackupCode': 'Backup-Code verwenden',
    'signin.useAuthenticatorApp': 'Authenticator-App verwenden',
    'signin.useDifferentAccount': 'Anderes Konto verwenden',
    'signin.errorTooManyAttempts':
        'Zu viele Anmeldeversuche. Warte eine Minute und versuche es erneut.',
    'signin.errorRefused':
        'Die Anmeldung für dieses Konto wurde abgelehnt. Frage einen Admin, wenn du Zugriff erwartest.',
    'signin.errorMismatch':
        'Diese E-Mail und dieses Passwort gehören zu keinem Konto hier.',
    'signin.errorUnreachable':
        'Server nicht erreichbar. Prüfe deine Verbindung und versuche es erneut.',
    'signin.errorFallback': 'Anmeldung fehlgeschlagen. Versuche es erneut.',
    'signin.errorSocialUnreachable':
        'Server nicht erreichbar, um die Anmeldung zu starten. Prüfe deine Verbindung und versuche es erneut.',
    'signin.errorSocialStart':
        'Der Identitätsanbieter konnte die Anmeldung nicht starten. Versuche es erneut oder nutze ein Passwort.',
    'signin.errorEnterCredentials': 'Gib deine E-Mail und dein Passwort ein.',
    'signin.errorPasskeyRejected':
        'Der Passkey wurde nicht akzeptiert. Versuche es erneut oder melde dich mit deinem Passwort an.',
    'signin.errorPasskeyUnfinished':
        'Die Passkey-Prüfung wurde nicht abgeschlossen. Versuche es erneut oder melde dich mit deinem Passwort an.',
    'signin.errorEnterBackupCode': 'Gib einen deiner Backup-Codes ein.',
    'signin.errorEnterCode':
        'Gib die 6 Ziffern aus deiner Authenticator-App ein.',
    'signin.errorBackupRejected':
        'Dieser Backup-Code wurde nicht akzeptiert. Jeder Code gilt nur einmal: versuche einen anderen.',
    'signin.errorCodeRejected':
        'Dieser Code wurde nicht akzeptiert. Gib den Code ein, den die App gerade zeigt, oder nutze einen Backup-Code.',

    // ── Route error boundary ────────────────────────────────────────────────
    'routeError.heading': 'Der Bereich {area} konnte nicht angezeigt werden',
    'routeError.defaultArea': 'Seite',
    'routeError.body':
        'Beim Darstellen dieser Seite ist ein Fehler aufgetreten.',
    'routeError.reassuranceDefault': 'Deine Daten sind nicht betroffen.',
    'routeError.tryAgainHint':
        'Versuche es erneut; bleibt der Fehler, prüfe, ob die API erreichbar ist, oder lade die Seite neu.',
    'routeError.status': 'Status',
    'routeError.code': 'Code',
    'routeError.reference': 'Referenz',
    'routeError.errorReferenceLabel': 'Fehlerreferenz',
    'routeError.correlation': 'Korrelation',
    'routeError.correlationLabel': 'Korrelations-ID',
    'routeError.details': 'Details',
    'routeError.tryAgain': 'Erneut versuchen',
    'routeError.goToBoard': 'Zur Übersicht',
    'routeError.dashboardRecovery': 'Dashboard-Wiederherstellung',
    'routeError.copyDiagnostics': 'Diagnose kopieren',
    'routeError.diagnosticsCopied': 'Diagnose kopiert',
    'routeError.copyFailedBody':
        'Der Browser hat den Zugriff auf die Zwischenablage blockiert.',
    'routeError.missingWhat': 'Seite unter dieser Adresse',
    'routeError.missingHint':
        'Der Link stammt vielleicht von einer früheren Adresse, oder das Benannte wurde gelöscht.',

    // ── PWA runtime (offline, update, install) ──────────────────────────────
    'pwa.offlineNoCache':
        'Offline — nur lesend; noch keine zwischengespeicherte Antwort wurde ausgeliefert',
    'pwa.offlineCached':
        'Offline — Daten werden gezeigt, zwischengespeichert um {time}',
    'pwa.offlineBody':
        'Schreiben wird offline abgelehnt; nichts wird vorgemerkt. Verbinde dich erneut und versuche es dann.',
    'pwa.updateTitle': 'Eine neue Version von Deployer ist bereit',
    'pwa.reload': 'Neu laden',
    'pwa.updateBody':
        'Lade neu, um sie zu verwenden. Nicht gespeicherte Eingaben gehen verloren.',
    'pwa.installDeployer': 'Deployer installieren',
    'pwa.installBody':
        'Füge die Konsole zu deinem Startbildschirm hinzu — für Freigaben und Offline-Lektüre.',
    'pwa.notNow': 'Nicht jetzt',
    'pwa.install': 'Installieren',

    // ── Password field ──────────────────────────────────────────────────────
    'password.show': 'Passwort anzeigen',
    'password.hide': 'Passwort verbergen',

    // ── Charts ──────────────────────────────────────────────────────────────
    'chart.noDataLabel': '{title}: keine Daten',
    'chart.noData': 'Keine Daten für diesen Zeitraum.',
    'chart.now': 'jetzt',
    'chart.seriesNow': '{label} {value} jetzt',
    'chart.seriesNoData': '{label} keine Daten jetzt',

    // ── Locale switcher ─────────────────────────────────────────────────────
    'locale.label': 'Sprache',
    'locale.submit': 'Übernehmen',
    'locale.en': 'Englisch',
    'locale.de': 'Deutsch',
}
