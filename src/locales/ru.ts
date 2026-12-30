// Russian. Keys as in en.ts; any key left out shows in English.
export default {
  id: 'ru',
  strings: {
    // --- shared ---------------------------------------------------------------------------------
    'punct.semicolon': '; ',
    'punct.comma': ', ',
    'punct.sentence': ' ',
    'level.ok': 'норма',
    'level.busy': 'нагрузка',
    'level.strained': 'перегрузка',
    'level.critical': 'критично',
    'level.unknown': 'неизвестно',
    'pressure.normal': 'нормальная',
    'pressure.warning': 'высокая',
    'pressure.critical': 'критическая',
    'state.connecting': 'подключение',
    'state.online': 'в сети',
    'state.offline': 'не в сети',
    'lost.stale': 'показания не поступают',
    'lost.gone': 'не отвечает',
    'unit.seconds': '{n} с',
    'unit.minutes': '{n} мин',
    'unit.hours': '{n} ч',

    // --- health reasons (src/health.ts, src/merge.ts) -------------------------------------------
    'reason.cpu': 'CPU {pct}% ≥ {at}%',
    'reason.memory': 'память {pct}% ≥ {at}%',
    'reason.pressure': 'нагрузка на память {pct}% ≥ {at}%',
    'reason.macPressure': 'macOS: нагрузка на память {level}',
    'reason.macPressureLeft': 'macOS: нагрузка на память {level}, доступно {left}%',
    'reason.ram': 'RAM занята на {pct}% ({used} из {total} GB) ≥ {at}%',
    'reason.swap': 'выгрузка в подкачку {rate} MB/s в течение 30 с, занято {swap} GB подкачки (≥ {quarter} GB, четверть RAM)',
    'reason.lost': '{what}; последние показания: {summary}',

    // --- a memory reading in words (src/health.ts memorySummary) --------------------------------
    'summary.unknown': 'память неизвестна',
    'summary.pressureLevel': 'нагрузка на память {level}',
    'summary.pressure': 'нагрузка на память {pct}%',
    'summary.memory': 'память {pct}%',
    'summary.pressureOf': 'нагрузка на память {pct}%, всего {total} GB',
    'summary.memoryOf': 'память {pct}% из {total} GB',
    'summary.used': 'занято {used} из {total} GB',
    'summary.swap': 'подкачка {gb} GB',

    // --- status bar (src/status-bar.ts) ---------------------------------------------------------
    'status.cpu': 'CPU {pct}',
    'status.gpu': 'GPU {pct}',
    'status.cpuEstimate': 'CPU ~{pct} (оценка)',
    'status.memUnavailable': 'память недоступна',
    'status.mem': 'память {pct}',
    'status.ramUsed': 'RAM занято {pct} ({used}/{total} GB)',
    'status.swap': ' · подкачка {gb} GB',
    'status.pressureLevel': ' · нагрузка на память {level}',
    'status.pressure': 'нагрузка на память {pct}',
    'status.levelWhy': '{level} ({why})',
    'status.named': '{name}: {what}',
    'status.hosts': { one: '{count} машина', few: '{count} машины', many: '{count} машин', other: '{count} машины' },
    'status.hostsOf': { one: '{on} из {count} машины', few: '{on} из {count} машин', many: '{on} из {count} машин', other: '{on} из {count} машин' },
    'status.more': { one: 'ещё {count} машина', few: 'ещё {count} машины', many: 'ещё {count} машин', other: 'ещё {count} машины' },
    'status.moreInTrouble': ' (с проблемами: {count})',
    'status.moreWrong': ' · ещё {count}',
    'status.lineNow': ' · сейчас {figures}',
    'status.lineLost': '{name}: {what} · последние показания: {summary}{now}',
    'status.lineState': '{name}: {state}',

    // --- memory alerts (src/alerts.ts) ----------------------------------------------------------
    'alert.someMachine': 'Сопряжённая машина',
    'alert.title': '{name}: {headline}',
    'alert.staleTitle': '{name}: показания не поступают',
    'alert.goneTitle': '{name} не отвечает',
    'alert.staleWhy': ' Orca по-прежнему связывается с ней, но показания FleetStats с неё перестали поступать.',
    'alert.lostBody': 'Последние показания: {summary}.{why}',
    'alert.lostBodyAgo': 'Последние показания ({ago} назад): {summary}.{why}',
    'alert.testTitle': 'Тестовое уведомление: всё в порядке',
    'alert.testBody': 'Вы запустили «FleetStats: Send a test alert». Если вы это читаете, уведомления FleetStats о памяти доходят до вас на этом компьютере.{off}',
    'alert.testOff': ' Уведомления о памяти отключены в настройках FleetStats, поэтому настоящие уведомления не показываются.',
    'alert.memoryLevel': 'память: {level}',
    'alert.pressureNumbers': 'Нагрузка на память {pct}%, RAM {total} GB',
    'alert.memoryNumbers': 'Память {pct}% из {total} GB',
    'alert.still': 'По-прежнему критично. ',
    'alert.late': ' (показания {ago} назад)',
    'alert.sentence': '{text}.',
    'alert.why': 'Память: {level} ({why}).',

    // --- an alert of a disk (src/disk-alerts.ts) -------------------------------------------------
    'alert.disk': 'Диск почти заполнен: свободно {free} из {total}',
    'alert.otherDisk': 'Один из дисков почти заполнен: свободно {free} из {total}',

    // --- the Orca CLI (src/cli.ts, src/poller.ts) -------------------------------------------------
    'cli.notSent': 'Показания не удалось передать на эту панель',
    'cli.timedOut': 'Время ожидания {command} истекло',
    'cli.tooLarge': 'Вывод Orca CLI превысил лимит',
    'cli.reportedError': 'Orca CLI сообщил об ошибке',
    'cli.noJson': 'Orca CLI не вернул JSON',
    'cli.missing': 'Orca CLI не найден',
    'cli.unexpectedAnswer': 'Неожиданный ответ диагностики'
  }
}
