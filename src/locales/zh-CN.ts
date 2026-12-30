// 简体中文. Keys as in en.ts; any key left out shows in English.
export default {
  id: 'zh-CN',
  strings: {
    // --- shared ---------------------------------------------------------------------------------
    'punct.semicolon': '；',
    'punct.comma': '，',
    'punct.sentence': '',
    'level.ok': '正常',
    'level.busy': '繁忙',
    'level.strained': '吃紧',
    'level.critical': '严重',
    'level.unknown': '未知',
    'pressure.normal': '正常',
    'pressure.warning': '警告',
    'pressure.critical': '严重',
    'state.connecting': '连接中',
    'state.online': '在线',
    'state.offline': '离线',
    'lost.stale': '读数中断',
    'lost.gone': '已无响应',
    'unit.seconds': '{n} 秒',
    'unit.minutes': '{n} 分钟',
    'unit.hours': '{n} 小时',

    // --- health reasons (src/health.ts, src/merge.ts) -------------------------------------------
    'reason.cpu': 'CPU {pct}% ≥ {at}%',
    'reason.memory': '内存 {pct}% ≥ {at}%',
    'reason.pressure': '内存压力 {pct}% ≥ {at}%',
    'reason.macPressure': 'macOS 内存压力{level}',
    'reason.macPressureLeft': 'macOS 内存压力{level}，可用 {left}%',
    'reason.ram': '已用内存 {pct}%（{used} / {total} GB）≥ {at}%',
    'reason.swap': '持续 30 秒以 {rate} MB/s 换出，已用交换空间 {swap} GB（≥ {quarter} GB，即内存的四分之一）',
    'reason.lost': '{what}；最后读数：{summary}',

    // --- a memory reading in words (src/health.ts memorySummary) --------------------------------
    'summary.unknown': '内存未知',
    'summary.pressureLevel': '内存压力{level}',
    'summary.pressure': '内存压力 {pct}%',
    'summary.memory': '内存 {pct}%',
    'summary.pressureOf': '内存压力 {pct}%，共 {total} GB',
    'summary.memoryOf': '内存 {pct}%，共 {total} GB',
    'summary.used': '已用 {used} / {total} GB',
    'summary.swap': '交换 {gb} GB',

    // --- status bar (src/status-bar.ts) ---------------------------------------------------------
    'status.cpu': 'CPU {pct}',
    'status.gpu': 'GPU {pct}',
    'status.cpuEstimate': 'CPU ~{pct}（估算）',
    'status.memUnavailable': '内存不可用',
    'status.mem': '内存 {pct}',
    'status.ramUsed': '已用内存 {pct}（{used}/{total} GB）',
    'status.swap': ' · 交换 {gb} GB',
    'status.pressureLevel': ' · 内存压力{level}',
    'status.pressure': '内存压力 {pct}',
    'status.levelWhy': '{level}（{why}）',
    'status.named': '{name} {what}',
    'status.hosts': { other: '{count} 台机器' },
    'status.hostsOf': { other: '{on}/{count} 台机器' },
    'status.more': { other: '另有 {count} 台机器' },
    'status.moreInTrouble': '（其中 {count} 台有问题）',
    'status.moreWrong': ' · 另有 {count} 台',
    'status.lineNow': ' · 当前 {figures}',
    'status.lineLost': '{name}：{what} · 最后读数：{summary}{now}',
    'status.lineState': '{name}：{state}',

    // --- memory alerts (src/alerts.ts) ----------------------------------------------------------
    'alert.someMachine': '一台已配对的机器',
    'alert.title': '{name}：{headline}',
    'alert.staleTitle': '{name}：读数中断',
    'alert.goneTitle': '{name} 已无响应',
    'alert.staleWhy': 'Orca 仍能连接到它，但它的 FleetStats 读数已不再传来。',
    'alert.lostBody': '最后读数：{summary}。{why}',
    'alert.lostBodyAgo': '最后读数（{ago}前）：{summary}。{why}',
    'alert.testTitle': '测试提醒：一切正常',
    'alert.testBody': '你运行了“FleetStats: Send a test alert”。如果你能看到这条消息，说明 FleetStats 的内存提醒可以在这台电脑上送达。{off}',
    'alert.testOff': '内存提醒已在 FleetStats 的设置中关闭，因此不会显示真实提醒。',
    'alert.memoryLevel': '内存{level}',
    'alert.pressureNumbers': '内存压力 {pct}%，内存共 {total} GB',
    'alert.memoryNumbers': '内存 {pct}%，共 {total} GB',
    'alert.still': '仍处于严重状态。',
    'alert.late': '（{ago}前读取）',
    'alert.sentence': '{text}。',
    'alert.why': '内存{level}：{why}。',

    // --- an alert of a disk (src/disk-alerts.ts) -------------------------------------------------
    'alert.disk': '磁盘空间即将用尽：剩余 {free}，共 {total}',
    'alert.otherDisk': '其中一个磁盘的空间即将用尽：剩余 {free}，共 {total}',

    // --- the Orca CLI (src/cli.ts, src/poller.ts) -------------------------------------------------
    'cli.notSent': '它的读数无法发送到此面板',
    'cli.timedOut': '{command} 超时',
    'cli.tooLarge': 'Orca CLI 的输出超出了上限',
    'cli.reportedError': 'Orca CLI 报告了一个错误',
    'cli.noJson': 'Orca CLI 没有输出 JSON',
    'cli.missing': '找不到 Orca CLI',
    'cli.unexpectedAnswer': '诊断返回了异常的响应'
  }
}
