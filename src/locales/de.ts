// German. Keys as in en.ts; any key left out shows in English.
export default {
  id: 'de',
  strings: {
    // --- shared ---------------------------------------------------------------------------------
    'punct.semicolon': '; ',
    'punct.comma': ', ',
    'punct.sentence': ' ',
    'level.ok': 'OK',
    'level.busy': 'ausgelastet',
    'level.strained': 'angespannt',
    'level.critical': 'kritisch',
    'level.unknown': 'unbekannt',
    'pressure.normal': 'normal',
    'pressure.warning': 'erhöht',
    'pressure.critical': 'kritisch',
    'state.connecting': 'verbindet',
    'state.online': 'online',
    'state.offline': 'offline',
    'lost.stale': 'keine Messwerte mehr',
    'lost.gone': 'antwortet nicht mehr',
    'unit.seconds': '{n} s',
    'unit.minutes': '{n} min',
    'unit.hours': '{n} h',

    // --- health reasons (src/health.ts, src/merge.ts) -------------------------------------------
    'reason.cpu': 'CPU {pct}% ≥ {at}%',
    'reason.memory': 'Speicher {pct}% ≥ {at}%',
    'reason.pressure': 'Speicherdruck {pct}% ≥ {at}%',
    'reason.macPressure': 'macOS-Speicherdruck {level}',
    'reason.macPressureLeft': 'macOS-Speicherdruck {level}, {left}% verfügbar',
    'reason.ram': 'RAM {pct}% belegt ({used} von {total} GB) ≥ {at}%',
    'reason.swap': 'lagert seit 30 s {rate} MB/s aus, {swap} GB Swap belegt (≥ {quarter} GB, ein Viertel des RAM)',
    'reason.lost': '{what}; letzter Messwert: {summary}',

    // --- a memory reading in words (src/health.ts memorySummary) --------------------------------
    'summary.unknown': 'Speicher unbekannt',
    'summary.pressureLevel': 'Speicherdruck {level}',
    'summary.pressure': 'Speicherdruck {pct}%',
    'summary.memory': 'Speicher {pct}%',
    'summary.pressureOf': 'Speicherdruck {pct}% bei {total} GB',
    'summary.memoryOf': 'Speicher {pct}% von {total} GB',
    'summary.used': '{used} von {total} GB belegt',
    'summary.swap': 'Swap {gb} GB',

    // --- status bar (src/status-bar.ts) ---------------------------------------------------------
    'status.cpu': 'CPU {pct}',
    'status.gpu': 'GPU {pct}',
    'status.cpuEstimate': 'CPU ~{pct} (geschätzt)',
    'status.memUnavailable': 'Speicher nicht verfügbar',
    'status.mem': 'Speicher {pct}',
    'status.ramUsed': 'RAM {pct} belegt ({used}/{total} GB)',
    'status.swap': ' · Swap {gb} GB',
    'status.pressureLevel': ' · Speicherdruck {level}',
    'status.pressure': 'Speicherdruck {pct}',
    'status.levelWhy': '{level} ({why})',
    'status.named': '{name}: {what}',
    'status.hosts': { one: '{count} Rechner', other: '{count} Rechner' },
    'status.hostsOf': { one: '{on} von {count} Rechner', other: '{on} von {count} Rechnern' },
    'status.more': { one: '{count} weiterer Rechner', other: '{count} weitere Rechner' },
    'status.moreInTrouble': ' ({count} mit Problemen)',
    'status.moreWrong': { one: ' · {count} weiterer', other: ' · {count} weitere' },
    'status.lineNow': ' · jetzt {figures}',
    'status.lineLost': '{name}: {what} · letzter Messwert: {summary}{now}',
    'status.lineState': '{name}: {state}',

    // --- memory alerts (src/alerts.ts) ----------------------------------------------------------
    'alert.someMachine': 'Ein gekoppelter Rechner',
    'alert.title': '{name}: {headline}',
    'alert.staleTitle': '{name}: keine Messwerte mehr',
    'alert.goneTitle': '{name} antwortet nicht mehr',
    'alert.staleWhy': ' Orca erreicht den Rechner noch, aber die Messwerte von FleetStats kommen nicht mehr an.',
    'alert.lostBody': 'Letzter Messwert: {summary}.{why}',
    'alert.lostBodyAgo': 'Letzter Messwert vor {ago}: {summary}.{why}',
    'alert.testTitle': 'Testwarnung: Alles in Ordnung',
    'alert.testBody': 'Du hast „FleetStats: Send a test alert“ ausgeführt. Wenn du das lesen kannst, erreichen dich die Speicherwarnungen von FleetStats auf diesem Computer.{off}',
    'alert.testOff': ' Speicherwarnungen sind in den Einstellungen von FleetStats ausgeschaltet, echte Warnungen werden daher nicht angezeigt.',
    'alert.memoryLevel': 'Speicher {level}',
    'alert.pressureNumbers': 'Speicherdruck {pct}%, {total} GB RAM',
    'alert.memoryNumbers': 'Speicher {pct}% von {total} GB',
    'alert.still': 'Weiterhin kritisch. ',
    'alert.late': ' (gemessen vor {ago})',
    'alert.sentence': '{text}.',
    'alert.why': 'Speicher {level}: {why}.',

    // --- an alert of a disk (src/disk-alerts.ts) -------------------------------------------------
    'alert.disk': 'Das Laufwerk ist fast voll: {free} von {total} frei',
    'alert.otherDisk': 'Eines der Laufwerke ist fast voll: {free} von {total} frei',

    // --- the Orca CLI (src/cli.ts, src/poller.ts) -------------------------------------------------
    'cli.notSent': 'Die Messwerte konnten nicht an dieses Panel gesendet werden',
    'cli.timedOut': 'Zeitüberschreitung bei {command}',
    'cli.tooLarge': 'Die Ausgabe der Orca-CLI überschreitet die Grenze',
    'cli.reportedError': 'Die Orca-CLI hat einen Fehler gemeldet',
    'cli.noJson': 'Die Orca-CLI hat kein JSON ausgegeben',
    'cli.missing': 'Orca-CLI nicht gefunden',
    'cli.unexpectedAnswer': 'Unerwartete Diagnoseantwort'
  }
}
