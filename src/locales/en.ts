// English: the source language. Every key used anywhere is here, and any other language that leaves
// one out shows this text for it. {name} is filled in; an object picks a plural form on {count}.
export default {
  id: 'en',
  strings: {
    // --- shared ---------------------------------------------------------------------------------
    'punct.semicolon': '; ',
    'punct.comma': ', ',
    'punct.sentence': ' ',
    'level.ok': 'ok',
    'level.busy': 'busy',
    'level.strained': 'strained',
    'level.critical': 'critical',
    'level.unknown': 'unknown',
    'pressure.normal': 'normal',
    'pressure.warning': 'warning',
    'pressure.critical': 'critical',
    'state.connecting': 'connecting',
    'state.online': 'online',
    'state.offline': 'offline',
    'state.off': 'off',
    'state.unused': 'not in use',
    'lost.stale': 'readings stopped',
    'lost.gone': 'stopped answering',
    'unit.seconds': '{n} s',
    'unit.minutes': '{n} min',
    'unit.hours': '{n} h',

    // --- health reasons (src/health.ts, src/merge.ts) -------------------------------------------
    'reason.cpu': 'CPU {pct}% ≥ {at}%',
    'reason.memory': 'memory {pct}% ≥ {at}%',
    'reason.pressure': 'memory pressure {pct}% ≥ {at}%',
    'reason.macPressure': 'macOS memory pressure {level}',
    'reason.macPressureLeft': 'macOS memory pressure {level}, {left}% available',
    'reason.ram': 'RAM {pct}% used ({used} of {total} GB) ≥ {at}%',
    'reason.swap': 'swapping out {rate} MB/s for 30 s with {swap} GB of swap in use (≥ {quarter} GB, a quarter of RAM)',
    'reason.lost': '{what}; last reading: {summary}',

    // --- a memory reading in words (src/health.ts memorySummary) --------------------------------
    'summary.unknown': 'memory unknown',
    'summary.pressureLevel': 'memory pressure {level}',
    'summary.pressure': 'memory pressure {pct}%',
    'summary.memory': 'memory {pct}%',
    'summary.pressureOf': 'memory pressure {pct}% of {total} GB',
    'summary.memoryOf': 'memory {pct}% of {total} GB',
    'summary.used': '{used} of {total} GB used',
    'summary.swap': 'swap {gb} GB',

    // --- status bar (src/status-bar.ts) ---------------------------------------------------------
    'status.cpu': 'CPU {pct}',
    'status.gpu': 'GPU {pct}',
    'status.cpuEstimate': 'CPU ~{pct} (estimate)',
    'status.memUnavailable': 'memory unavailable',
    'status.mem': 'mem {pct}',
    'status.ramUsed': 'RAM {pct} used ({used}/{total} GB)',
    'status.swap': ' · swap {gb} GB',
    'status.pressureLevel': ' · memory pressure {level}',
    'status.pressure': 'memory pressure {pct}',
    'status.levelWhy': '{level} ({why})',
    'status.named': '{name} {what}',
    'status.hosts': { one: '{count} host', other: '{count} hosts' },
    'status.hostsOf': { one: '{on} of {count} host', other: '{on} of {count} hosts' },
    'status.more': { one: '{count} more host', other: '{count} more hosts' },
    'status.moreInTrouble': ' ({count} in trouble)',
    'status.moreWrong': ' · {count} more',
    'status.lineNow': ' · now {figures}',
    'status.lineLost': '{name}: {what} · last reading: {summary}{now}',
    'status.lineState': '{name}: {state}',

    // --- memory alerts (src/alerts.ts) ----------------------------------------------------------
    'alert.someMachine': 'A paired machine',
    'alert.title': '{name}: {headline}',
    'alert.staleTitle': '{name}: readings stopped',
    'alert.goneTitle': '{name} stopped answering',
    'alert.staleWhy': ' Orca still reaches it, but its FleetStats readings stopped arriving.',
    'alert.lostBody': 'Last reading: {summary}.{why}',
    'alert.lostBodyAgo': 'Last reading, {ago} ago: {summary}.{why}',
    'alert.testTitle': 'Test alert: nothing is wrong',
    'alert.testBody': 'You ran “FleetStats: Send a test alert”. If you can read this, FleetStats’s memory alerts reach you on this computer.{off}',
    'alert.testOff': ' Memory alerts are turned off in FleetStats’s settings, so real ones are not shown.',
    'alert.memoryLevel': 'memory {level}',
    'alert.pressureNumbers': 'Memory pressure {pct}%, {total} GB of RAM',
    'alert.memoryNumbers': 'Memory {pct}% of {total} GB',
    'alert.still': 'Still critical. ',
    'alert.late': ' (read {ago} ago)',
    'alert.sentence': '{text}.',
    'alert.why': 'Memory {level}: {why}.',

    // --- an alert of a disk (src/disk-alerts.ts) -------------------------------------------------
    'alert.disk': 'Its disk is nearly full: {free} free of {total}',
    'alert.otherDisk': 'One of its disks is nearly full: {free} free of {total}',

    // --- the Orca CLI (src/cli.ts, src/poller.ts) -------------------------------------------------
    'cli.notSent': 'Its readings could not be sent to this panel',
    'cli.timedOut': '{command} timed out',
    'cli.tooLarge': 'The Orca CLI printed more than the output cap',
    'cli.reportedError': 'The Orca CLI reported an error',
    'cli.noJson': 'The Orca CLI printed no JSON',
    'cli.missing': 'Orca CLI not found',
    'cli.unexpectedAnswer': 'Unexpected diagnostics answer'
  }
}
