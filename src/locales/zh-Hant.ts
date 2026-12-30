// Traditional Chinese (Taiwan). Keys as in en.ts; any key left out shows in English.
export default {
  id: 'zh-Hant',
  strings: {
    // --- shared ---------------------------------------------------------------------------------
    'punct.semicolon': '；',
    'punct.comma': '，',
    'punct.sentence': '',
    'level.ok': '正常',
    'level.busy': '忙碌',
    'level.strained': '吃緊',
    'level.critical': '嚴重',
    'level.unknown': '未知',
    'pressure.normal': '正常',
    'pressure.warning': '警告',
    'pressure.critical': '嚴重',
    'state.connecting': '連線中',
    'state.online': '線上',
    'state.offline': '離線',
    'lost.stale': '讀數中斷',
    'lost.gone': '已無回應',
    'unit.seconds': '{n} 秒',
    'unit.minutes': '{n} 分鐘',
    'unit.hours': '{n} 小時',

    // --- health reasons (src/health.ts, src/merge.ts) -------------------------------------------
    'reason.cpu': 'CPU {pct}% ≥ {at}%',
    'reason.memory': '記憶體 {pct}% ≥ {at}%',
    'reason.pressure': '記憶體壓力 {pct}% ≥ {at}%',
    'reason.macPressure': 'macOS 記憶體壓力{level}',
    'reason.macPressureLeft': 'macOS 記憶體壓力{level}，可用 {left}%',
    'reason.ram': '已使用 RAM {pct}%（{used} / {total} GB）≥ {at}%',
    'reason.swap': '連續 30 秒以 {rate} MB/s 換出，已使用 {swap} GB 交換檔（≥ {quarter} GB，即 RAM 的四分之一）',
    'reason.lost': '{what}；最後讀數：{summary}',

    // --- a memory reading in words (src/health.ts memorySummary) --------------------------------
    'summary.unknown': '記憶體未知',
    'summary.pressureLevel': '記憶體壓力{level}',
    'summary.pressure': '記憶體壓力 {pct}%',
    'summary.memory': '記憶體 {pct}%',
    'summary.pressureOf': '記憶體壓力 {pct}%，共 {total} GB',
    'summary.memoryOf': '記憶體 {pct}%，共 {total} GB',
    'summary.used': '已使用 {used} / {total} GB',
    'summary.swap': '交換檔 {gb} GB',

    // --- status bar (src/status-bar.ts) ---------------------------------------------------------
    'status.cpu': 'CPU {pct}',
    'status.gpu': 'GPU {pct}',
    'status.cpuEstimate': 'CPU ~{pct}（估計）',
    'status.memUnavailable': '無法取得記憶體',
    'status.mem': '記憶體 {pct}',
    'status.ramUsed': '已使用 RAM {pct}（{used}/{total} GB）',
    'status.swap': ' · 交換檔 {gb} GB',
    'status.pressureLevel': ' · 記憶體壓力{level}',
    'status.pressure': '記憶體壓力 {pct}',
    'status.levelWhy': '{level}（{why}）',
    'status.named': '{name} {what}',
    'status.hosts': { other: '{count} 台機器' },
    'status.hostsOf': { other: '{on}/{count} 台機器' },
    'status.more': { other: '另有 {count} 台機器' },
    'status.moreInTrouble': '（其中 {count} 台有問題）',
    'status.moreWrong': ' · 另有 {count} 台',
    'status.lineNow': ' · 目前 {figures}',
    'status.lineLost': '{name}：{what} · 最後讀數：{summary}{now}',
    'status.lineState': '{name}：{state}',

    // --- memory alerts (src/alerts.ts) ----------------------------------------------------------
    'alert.someMachine': '一台已配對的機器',
    'alert.title': '{name}：{headline}',
    'alert.staleTitle': '{name}：讀數中斷',
    'alert.goneTitle': '{name} 已無回應',
    'alert.staleWhy': 'Orca 仍連得到它，但它的 FleetStats 讀數已不再傳來。',
    'alert.lostBody': '最後讀數：{summary}。{why}',
    'alert.lostBodyAgo': '最後讀數（{ago}前）：{summary}。{why}',
    'alert.testTitle': '測試警示：一切正常',
    'alert.testBody': '你執行了「FleetStats: Send a test alert」。如果你看得到這則通知，表示 FleetStats 的記憶體警示可以在這台電腦上送達。{off}',
    'alert.testOff': '記憶體警示已在 FleetStats 的設定中關閉，因此不會顯示真正的警示。',
    'alert.memoryLevel': '記憶體{level}',
    'alert.pressureNumbers': '記憶體壓力 {pct}%，RAM 共 {total} GB',
    'alert.memoryNumbers': '記憶體 {pct}%，共 {total} GB',
    'alert.still': '仍處於嚴重狀態。',
    'alert.late': '（{ago}前讀取）',
    'alert.sentence': '{text}。',
    'alert.why': '記憶體{level}：{why}。',

    // --- an alert of a disk (src/disk-alerts.ts) -------------------------------------------------
    'alert.disk': '磁碟空間即將用盡：剩餘 {free}，共 {total}',
    'alert.otherDisk': '其中一個磁碟的空間即將用盡：剩餘 {free}，共 {total}',

    // --- the Orca CLI (src/cli.ts, src/poller.ts) -------------------------------------------------
    'cli.notSent': '無法將它的讀數傳送到此面板',
    'cli.timedOut': '{command} 逾時',
    'cli.tooLarge': 'Orca CLI 的輸出超過了上限',
    'cli.reportedError': 'Orca CLI 回報了錯誤',
    'cli.noJson': 'Orca CLI 沒有輸出 JSON',
    'cli.missing': '找不到 Orca CLI',
    'cli.unexpectedAnswer': '診斷回應的格式異常'
  }
}
