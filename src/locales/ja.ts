// Japanese. Keys as in en.ts; any key left out shows in English.
export default {
  id: 'ja',
  strings: {
    // --- shared ---------------------------------------------------------------------------------
    'punct.semicolon': '；',
    'punct.comma': '、',
    'punct.sentence': '',
    'level.ok': '正常',
    'level.busy': '高負荷',
    'level.strained': '逼迫',
    'level.critical': '危険',
    'level.unknown': '不明',
    'pressure.normal': '正常',
    'pressure.warning': '警告',
    'pressure.critical': '危険',
    'state.connecting': '接続中',
    'state.online': 'オンライン',
    'state.offline': 'オフライン',
    'lost.stale': '測定値が途絶',
    'lost.gone': '応答なし',
    'unit.seconds': '{n}秒',
    'unit.minutes': '{n}分',
    'unit.hours': '{n}時間',

    // --- health reasons (src/health.ts, src/merge.ts) -------------------------------------------
    'reason.cpu': 'CPU {pct}% ≥ {at}%',
    'reason.memory': 'メモリ {pct}% ≥ {at}%',
    'reason.pressure': 'メモリプレッシャー {pct}% ≥ {at}%',
    'reason.macPressure': 'macOS のメモリプレッシャー（{level}）',
    'reason.macPressureLeft': 'macOS のメモリプレッシャー（{level}）、{left}% 利用可能',
    'reason.ram': 'RAM 使用率 {pct}%（{used} / {total} GB）≥ {at}%',
    'reason.swap': '30 秒間 {rate} MB/s でスワップアウト中、スワップ使用量 {swap} GB（≥ {quarter} GB、RAM の 4 分の 1）',
    'reason.lost': '{what}（最終測定値: {summary}）',

    // --- a memory reading in words (src/health.ts memorySummary) --------------------------------
    'summary.unknown': 'メモリ不明',
    'summary.pressureLevel': 'メモリプレッシャー（{level}）',
    'summary.pressure': 'メモリプレッシャー {pct}%',
    'summary.memory': 'メモリ {pct}%',
    'summary.pressureOf': 'メモリプレッシャー {pct}%（全 {total} GB）',
    'summary.memoryOf': 'メモリ {pct}%（全 {total} GB）',
    'summary.used': '{used} / {total} GB 使用',
    'summary.swap': 'スワップ {gb} GB',

    // --- status bar (src/status-bar.ts) ---------------------------------------------------------
    'status.cpu': 'CPU {pct}',
    'status.gpu': 'GPU {pct}',
    'status.cpuEstimate': 'CPU ~{pct}（推定）',
    'status.memUnavailable': 'メモリ取得不可',
    'status.mem': 'メモリ {pct}',
    'status.ramUsed': 'RAM {pct} 使用（{used}/{total} GB）',
    'status.swap': ' · スワップ {gb} GB',
    'status.pressureLevel': ' · メモリプレッシャー（{level}）',
    'status.pressure': 'メモリプレッシャー {pct}',
    'status.levelWhy': '{level}（{why}）',
    'status.named': '{name} {what}',
    'status.hosts': { other: '{count} 台のマシン' },
    'status.hostsOf': { other: '{on}/{count} 台のマシン' },
    'status.more': { other: 'ほか {count} 台' },
    'status.moreInTrouble': '（うち {count} 台に問題あり）',
    'status.moreWrong': ' · ほか {count} 台',
    'status.lineNow': ' · 現在 {figures}',
    'status.lineLost': '{name}: {what} · 最終測定値: {summary}{now}',
    'status.lineState': '{name}: {state}',

    // --- memory alerts (src/alerts.ts) ----------------------------------------------------------
    'alert.someMachine': 'ペアリング済みのマシン',
    'alert.title': '{name}: {headline}',
    'alert.staleTitle': '{name}: 測定値が途絶',
    'alert.goneTitle': '{name} が応答しなくなりました',
    'alert.staleWhy': 'Orca からは到達できますが、FleetStats の測定値が届かなくなりました。',
    'alert.lostBody': '最終測定値: {summary}。{why}',
    'alert.lostBodyAgo': '最終測定値（{ago}前）: {summary}。{why}',
    'alert.testTitle': 'テストアラート: 問題はありません',
    'alert.testBody': '「FleetStats: Send a test alert」を実行しました。これが表示されていれば、FleetStats のメモリアラートはこのコンピュータに届いています。{off}',
    'alert.testOff': 'FleetStats の設定でメモリアラートがオフになっているため、実際のアラートは表示されません。',
    'alert.memoryLevel': 'メモリ{level}',
    'alert.pressureNumbers': 'メモリプレッシャー {pct}%、RAM 全 {total} GB',
    'alert.memoryNumbers': 'メモリ {pct}%（全 {total} GB）',
    'alert.still': '引き続き危険な状態です。',
    'alert.late': '（{ago}前の測定値）',
    'alert.sentence': '{text}。',
    'alert.why': 'メモリ{level}: {why}。',

    // --- an alert of a disk (src/disk-alerts.ts) -------------------------------------------------
    'alert.disk': 'ディスクがほぼいっぱいです: 空き {free} / 全 {total}',
    'alert.otherDisk': 'ディスクの 1 つがほぼいっぱいです: 空き {free} / 全 {total}',

    // --- the Orca CLI (src/cli.ts, src/poller.ts) -------------------------------------------------
    'cli.notSent': '測定値をこのパネルに送信できませんでした',
    'cli.timedOut': '{command} がタイムアウトしました',
    'cli.tooLarge': 'Orca CLI の出力が上限を超えました',
    'cli.reportedError': 'Orca CLI がエラーを報告しました',
    'cli.noJson': 'Orca CLI が JSON を出力しませんでした',
    'cli.missing': 'Orca CLI が見つかりません',
    'cli.unexpectedAnswer': '診断の応答が想定外の形式です'
  }
}
