# FleetStats

An Orca plugin that shows how this computer and every host paired with Orca are doing. This guide is for whoever works on it, agents included. It has what the code does not say by itself.

## Who it is for

Everyone who uses Orca, with nothing to set up: any mix of Windows, Mac and Linux, one host or many, with or without a GPU or a battery.

- **Any figure may be missing.** What a host does not report is left out: no empty box, no zero, no guess. An average or a length of time is said only once enough has been read.
- **Used on real computers only with Windows and WSL 2**, one of them with an ARM processor, **and on one Mac with an Intel processor**. Macs with Apple silicon, Linux on its own hardware or on ARM, and AMD and Intel GPUs on Linux have been tried only with invented data, unit tests and the virtual machines of the CI. Do not say that something works there because its tests pass, and keep true what is said of it in two places: "What has been tried" in the README, which is three lines, and the same part of `docs/figures.md`, which has all of it. The text of a version does not say it.

## How it is built

- **The worker**, `src/`, is TypeScript that Orca runs as it is, and not always in Node: from 1.4.317 on it has a program of its own for it, with Bun inside. Older ones, some servers, and an Orca that has turned Bun off, still run it in Node, so it has to work in both. The comment at the top of each reader (`win-*`, `linux-*`, `mac-*`) says what it reads, how often and what it costs.
- **A host over SSH** is one the person has chosen: `src/ssh-hosts.ts` keeps which, and how to connect to each; `src/ssh-to.ts` says what of that may be given to `ssh`. It is read by those same readers, on this side. `src/ssh.ts` keeps the connection, `src/ssh-scripts.ts` is what the host runs, plain `sh` that only prints raw text, and `src/ssh-host.ts` gives that text to the readers as if it were their files and programs. A reader that looks at a new file or program needs it in the script too.
- **The Windows of a WSL over SSH**, `src/ssh-windows.ts`, is another host, and only for who asks for it. It is read by the `win-*` readers, with their one PowerShell started by the WSL over a connection of its own: whatever happens to it is nothing to the WSL. The WSL has a PowerShell of its own there only while that one does not answer: there are two for no longer than one takes to give its first answer, and each ends with its connection. What a `win-*` reader asks Node on Windows, that one has to say too.
- **The panel**, `dashboard/src/`, is Svelte 5 in three layers: `data/` is what comes in, `model/` is what it means (pure functions, with tests) and `ui/` draws it and decides nothing. `data/` and `model/` never use `ui/`. Every word is in `text/en.ts`.
- **Saving energy is only a slower pace**, and the panel works it out (`dashboard/src/model/energy.ts`): the worker goes at the pace that a panel says, whatever for. What is read more often while a panel is open goes by it too (`watchedAs` in `src/poller.ts`, `cadenceOf` in the readers). Of saving energy the worker knows one thing: a panel that does it on battery asks to be told soon when this computer is unplugged (`power` in `Showing`). At a pace slower than a paired host writes, everything on screen is drawn once each time, but for what somebody is waiting for (`postAt`).
- **Hosts talk through lines in the plugin's log**, and other versions have to understand them: add optional keys, never change what one means. The prefixes are Fleet Monitor's, so that hosts with that plugin are read too. `test/fixtures/beacon-1.*.ts` are its first releases, frozen to check it.
- **What is moved each day**, `src/daily-traffic.ts`, is the only thing that is kept on disk but the hosts over SSH and the names that the person gives to hosts, which are together, and which disks an alert has told of. A day belongs to the calendar of whoever counts it, goes by its number (`src/days.ts`) and is never worked out again. What nobody knows is left out: no zero, and nothing shared out between two days. When in doubt it counts less, never more. The days of a host over SSH go when the person takes it out, and never because it is not known just now. Orca writes all of a plugin's store each time, so nothing may be written there with every reading.
- **The settings are all in the panel, and the manifest has none**: `src/settings.ts` has their names, what each can be and what it is until somebody chooses, for the worker and for the panel. Orca keeps them with the plugin and checks nothing, so each is checked as it is read: one that cannot be is as usual, and changes no other. Only whether this computer publishes its readings is off then. When Orca does not say them, the worker goes on with those there were and publishes nothing until it does. A new one is a line there, a row or a card in the panel, and nothing in Orca.
- **What the status bar says of the hosts in it is written in one place**, `src/bar-text.ts`, for the item and for its sample in the settings, so it has no words of any language. Orca refuses a text of over 64 units, or a tooltip of over 256, and goes on showing the one of before: the figures are never cut, the names are, and `test/status-bar.test.ts` tries every pair of odd names in every language. Orca also takes out the marks that say which way a text goes. What is in it is three settings read as one, `src/status-bar-shows.ts`: the first one, which is from before there were others, the list (`statusBarHosts`, where an empty one is a choice) and whether the others that are over a limit come too (`statusBarOthers`). The value `local` of the first is for the list, as an earlier version shows this computer for it, and `all` is a list with only the busiest, which is kept so for that version not to show this computer then. The hosts it tells of are read more often in the background, and that must not have one taken for off any sooner (`isTooSoon` in `src/poller.ts`).
- **Which disks are nearly full**, `src/disk-room.ts`, is said there and nowhere else, for the panel and for the alerts to say the same of each reading. It has which ones are not judged too, and why.
- **A reading must stay cheap**: it happens every few seconds on every host. Never wake a GPU that is asleep, nor keep one from going to sleep: the `nvidia-smi` that stays running while a panel shows this computer (`src/nvidia-smi.ts`) holds it open, so there is none with a battery, nor where Linux may put the GPU to sleep.

## Design decisions

These are settled. Do not reopen them while working on something else.

- Three levels: a sober overview, a page for each host, and a panel for each component that comes up over it. Only the component is a panel.
- The page says how the host is now. The panel has the history and the detail.
- A card of the overview is a computer, and what is moved is all of it: a Windows and its WSLs share one, whatever order they had. First goes what the person has added, and of that the Windows; what only comes with another, as the Windows that is read through its WSL, goes after it.
- The second one of a computer, and any after it, goes from one edge of the card to the other, with a rule over it. Whole, it has the background of the card. In a line it is a little darker, and it gets there and back little by little. Its icon, its name and its columns are where those of the first are, and its name is lighter: nothing else says which is the first, but to a screen reader, which hears which one it goes with.
- The background can be any: with "Match terminal" Orca gives the panel that of its terminal, as pure black, cream or a grey. So how much darker a line is goes by how light it is seen, and not by a share of the page, which is plain over one and nothing over another. `BACKGROUNDS` in `dashboard/dev/themes.ts` has those that it is tried with.
- Each host there is whole or in one line. What the person has added begins whole, what only comes with it in a line, and what they leave is kept: nobody finds one folded that they did not fold. Pressing a line opens it and pressing it then goes to its page, so a double click only opens it. In all of the panel the second press is only for what the first one was on, and for who goes back twice (`onpress` in `App.svelte`): nothing needs a rule of its own. Each has one arrow, at its end, which folds and opens it and is always in sight: there is none for its page, which opens from its name or anywhere that is not a graph. The button for all of them folds whatever is open, and once nothing is it opens what the person has added: what only comes with another they open one by one.
- Every graph of the overview is 90 pixels high, however tall the panel is and whatever hosts there are: opening or folding one changes no other. What is left over is empty, at the bottom, and what does not fit scrolls.
- A GPU is shown by its host, whichever is open: opening or folding one never changes what another shows. What only comes with another does not say again the GPU, the watts or the battery that the other gives.
- A line has the GPU, the processor and the memory, always in that order and each in its own column, the same in every card. What is not known is not there, and with no GPU that room is for the name. In a narrow sidebar what each one is goes over its bar. It is bars and icons until somebody chooses figures, both, or words in Settings. A processor that is only estimated has its mark: a weaker bar with the edge of a measured one, and "~" before its figure. The memory pressure of a Mac is measured, and has none.
- A line never hides a warning that its card would show, and a warning moves nothing in it: the bar goes red and its icon stays grey. A disk that is nearly full, or a battery that is low, is beside the name, in red. What leaves no figures of now, as a host that is off or on its way, and what is wrong with how it is read, as a key that has changed, are said in a few words where the bars would be.
- The settings are a page too, over whatever is open, which is as it was on going back. What is quick to change is changed in its own row: a switch, two short options side by side, or a small menu, and never the one of the browser. What has more in it, Hosts, Status bar, Appearance and Limits, is a page over them, whose row says what is chosen now. The rows that go together have a small grey title over them, but for those four, and each has its icon, but for those of a list of the same thing, as the limits. One more setting is one more row, or one more card in one of those pages, and there is no page for what hardly anybody changes. The language of the status bar and the alerts is Orca's: it is not offered while the panel has only one, and who chose another before keeps it. At 420 by 700 px only About is left to scroll to in the first one. There is none in the settings of Orca.
- The ways to add a computer, or to see more of one, are a small menu beside what opens them; with only one way there is no menu. What comes up after that, or for how a host is connected to over SSH, is one sheet as tall as what it has, and never two of them. It rests on the bottom of the panel: what comes, goes or changes in it by itself is in a `Fit`, for its height to change little by little and the buttons under that to stay where they are.
- The Windows of a WSL over SSH is asked for in the sheet that adds the WSL, once a test says that it is one, and from then on among the options of its page and in a line under the WSL in Settings, Hosts, where it is taken out too. Whether the sheet asks is `offersWindows`, and what the other two say is `windowsChoice`, both in `dashboard/src/model/windows.ts`. That Windows is not one more host in that list. It begins off, and what it costs is in sight in the sheet, and said on pointing in the others. It is not offered where that Windows is there by itself, and one that turns out to be is shown once: both say which it is. It has no connection of its own to look at, so what is wrong with that leads to its WSL.
- Bars and blue come first. Lines, pixels and the other palettes are a choice in Settings, and change every graph at once. Each palette is the same in the overview and inside a host.
- What the network has moved each day is the exception: it is bars in every style, because a day is an amount and there is nothing between it and the next one.
- Two tones in a bar are two parts of a whole, as User and System of the CPU. Only what fills up, as the memory, has an edge stronger than what is under it.
- How high something got in the time of a bar is drawn only for who asks for it in Settings: over the bar, in the same grey in every palette. It has its name once on the page, beside User and System, and once in each panel, under the first graph that has it, and none in the overview, where whoever asked for it knows what it is. That grey is as light as System in most palettes, so a pixel of the card is left between them; in the palette of the greys the tones move, only while it is on. What is said on pointing at a bar is the same without it.
- The CPU of the overview is drawn as on the page of its host, and which part is which is told only there.
- What touches in a graph can be told apart by how light it is, in every palette, style and theme: `interactions.ts` measures it.
- Red is only a warning: something is over its limit, or the key of a host over SSH has changed. Temperatures have no limit, because each chip has its own.
- What is in the status bar is one list of up to two, with no modes but off and on. The busiest is one more of them, of those that are not there, and always has its name. How many hosts there are, and which are off, is only said on pointing at it.
- A host that is off is no warning, as there are many reasons for that: the status bar says it in its usual colour, and only one that is over a limit, or stopped answering when its memory was short, takes the place of the rest. Whoever wants that only of the hosts in the bar can turn the others off, which changes no alert.
- An icon or two words come before a sentence: what a person has to do is a line, and what explains it is said on pointing, under "More" or in `docs/`. An icon can stand for two things that are close, as a terminal and SSH, or a computer and the settings, so its words go with it: beside it or, where there is only a button, for a screen reader.
- Icons have no colour: they are grey, or as the text beside them. The one exception is the green tick of a test over SSH that went well.
- Pointing at a graph shows the figures of that graph and of no other.
- A stretch of a graph is chosen only in a panel, where pressing opens nothing, and one at a time: it is of every graph with hours in that panel, each with its own figures, and never of the days, which have their own. What is chosen keeps its colour and the rest goes dim. Its hours go in the heading, in the place of the figure, in a grey pill with a cross, and the figures that there are already become its own: no line and no card is added, and nothing moves. That pill is only where it was chosen, and the others go on saying what there is now; but one that was not read all that time has its own, which says so. It is of hours and not of bars. While a graph is pointed at, it says what it always does.
- Of several GPUs the overview has only the first, and the page has one card: that one, and a line for each of the others. In the panel each has its own graphs, of its use and of the memory of its own, and its figures, all in the same order. They are never added up nor averaged, but for their watts: the total is of the processor and of every GPU that says its own.

## How to work

- Each topic is a GitHub issue. It gets a branch from `main` and a pull request back into it, which the maintainer merges. `main` is the only branch that stays. Something else you find broken is another issue. What people report from the panel comes with a form, `.github/ISSUE_TEMPLATE/problem.yml`, and the label `reported`.
- A pull request is short: what changes, why, how it was tested, and `Closes #N`.
- **Each pull request becomes one commit in `main`, with its title as the message.** The title starts with the kind of change, `feat:`, `fix:`, `perf:`, `refactor:`, `docs:`, `test:`, `build:`, `ci:` or `chore:`, with a `!` before the colon if it breaks something. Then comes a plain sentence: "fix: Leave out a thermal zone that never changes".
- A branch is called `<kind>/<what it is about>`, with the same kinds as the titles: `fix/refresh-rate-on-open`.
- **Never commit, push or publish anything unless the maintainer asks for it.** That includes tags, releases and catalogs.
- The commits of a branch only have to be understood: one to three lines in plain language, with what changed and, if it is not obvious, why. No lists and no AI signatures, there or in the title.
- **The README is short**: what somebody needs to decide, to install it and to use it. The detail is in `docs/`: `figures.md` for how each figure is counted, `ssh.md` and `privacy.md`. What matters of privacy is said in the README too, and not only there.
- Text and comments are in plain English. Comments say why, not what.

### Tests

- **A test never waits for a time.** It waits for what is said or done: what a process writes, an element, another list. To let time pass it moves the clock on: `FakeTime`, `inStoppedTime` and `flush` in `test/helpers.ts`, Node's `mock.timers`, or `clock: true` and `page.clock` in the browser. That is quicker, and does not fail when the computer is busy. For a real process there are `until`, `come` and `gone`, beside them: with the time stopped it goes on, and no limit of what is tried comes before its answer. With `clock: true` the page's clock also goes on by itself: what is compared with itself later needs it `'stopped'`.
- **What should not happen is given time too:** a second of the page's clock, with `later` or `read` in `dashboard/dev/interactions.ts`. A frame is too soon for what comes late.
- **A test cannot depend on the time zone of the computer.** That of the CI is UTC, and not all are a whole number of hours away from it: `TZ=Pacific/Chatham npm test`.
- `on()` in that file opens the panel with no animations, unless a test is about something that moves, with `calm: false`. Everything that moves is in its list `motions`, whose tests fail if it does not get to its end. What is new goes there.
- **In what Orca runs it in:** `node tools/in-orca.ts <script>` runs a script in the program of the `orca` on the PATH, and fails if that is not Bun. It has no test runner: `npm run test:bun` runs the unit tests in the public Bun, which has to be installed, in the version that `.github/bun.sh` names.
- **One file or one test:** `npm run test:one -- --test-name-pattern="a timeout" test/cli.test.ts`. In the browser, once the panel is built: `node --test --test-name-pattern="keeps its order" dashboard/dev/interactions.ts`.
- **Part of the browser tests:** `PART=2/4 npm run test:panel` runs the second of every four. So does the CI, each part on a machine of its own. A new file of them takes `test` from `dashboard/dev/parts.ts` and goes in `test:panel`.

Before calling something done:

1. `npm run typecheck`, `npm test`, `npm run test:bun` and `npm run validate`. They use Orca's command line, so Orca has to be installed.
2. `npm run test:panel` builds the panel and uses it in a real browser. It needs Chromium: `node node_modules/playwright-core/cli.js install chromium`.
3. Look at what you changed, in both themes and in a narrow sidebar and, if it has to do with colours, over other backgrounds too, as `/dev/?background=000000`. `npm run dev:panel` shows it at `/dev/` with invented hosts, under a bar to choose them, the theme and the width; all of it is in the address, which `dashboard/dev/address.ts` explains. `dashboard/dev/shoot.ts` captures every screen.
4. If you touched a reader, run `node tools/smoke-system.ts` on the system it reads, and on Linux or a Mac `node tools/smoke-ssh.ts` too, which reads the same computer over SSH, compares both, and makes that connection fail in each way. Run each in Orca's program too: `node tools/in-orca.ts tools/smoke-system.ts`. If you cannot, say so. `/dev/?scene=real` shows what it reads in the panel, and starts the worker again when `src/` changes.
5. If you touched the panel, `dashboard/dist` is built and goes in the same commit. It is published as it is there, and Orca builds nothing.
6. If the worker, the manifest or a text now needs a file that is new, commit it and run `.github/try-pack.sh` ("What is published", below).

### What the CI checks

`.github/workflows/ci.yml` runs on GitHub's machines, with the release of Orca that `.github/orca.sh` names:

- **On Linux**: what is published, which has to work by itself, with its manifest and what it takes, the types, the unit tests, with every shell a host may have as its `sh`, the browser tests, in parts on several machines, that `dashboard/dist` is what its source builds, `tools/smoke-system.ts`, and `tools/smoke-ssh.ts` there and in a container with BusyBox.
- **In the oldest Orca that the manifest asks for**, on Linux, and not in that of `.github/orca.sh`: `.github/try-oldest.sh` installs what is published there and opens its panel.
- **On Windows, on Windows and Linux with ARM processors, and on Macs with Apple and Intel ones**: the unit tests and `tools/smoke-system.ts`, and on all but Windows `tools/smoke-ssh.ts`.
- **In what Orca runs the plugin in, too**: each of those two tools wherever it runs in Node, but for the container, and the unit tests in Bun on Linux, Windows and an Intel Mac. `.github/bun.sh` stops if that Bun is not the one inside Orca.

It runs on each pull request, on `main` and by hand on any branch: `gh workflow run ci.yml --ref <branch>`. Only a release and its rehearsal have the Mac with Apple silicon: GitHub does not always have one to give, and a run that does not get it ends as failed. Before a change to what is read on a Mac is merged, ask for it by hand, with `-f without=none`. The machines with ARM are in every run, because GitHub has them as soon as the others.

A pull request can be merged only once some of these jobs, by their names, have gone well. "Linux, and the panel" is one of them, and stands for the job of Linux and every part of the panel.

It does not check the panel inside Orca, but for that it opens in the oldest one, a paired host, SSH over a network or from Windows, or what a virtual machine does not have: a GPU, a battery and most sensors. Those need a real computer.

### What is published

Orca installs every file there is at the tag of a version. So the tag is not on a commit of `main` but on one made from it, on no branch, that has only what Orca uses and what a person may want to read.

- **What goes in is `FILES`, in `.github/pack.sh`.** A new file outside those folders is not published until it is there.
- **A link in the README or in `docs/` to any other file has to be a whole address**, to `main`: it is not there for whoever reads them in a version.
- **It has to take less than 5 MB**: each pull request gets a warning from 4.8 MB on and fails over 5, and `.github/size.sh` says what takes the most. The rest of the repository has no limit. Still, data that a function can make is not kept in a file, and a test is never taken out for its size.
- **`.github/try-pack.sh` tries the last commit as Orca will have it**, with nothing else beside it. Each pull request does it too, so what is missing is known long before a release.
- **`engines.orca` is the oldest Orca in which it installs, starts and shows its panel.** To raise it, change the manifest, the README and the hash in `.github/try-oldest.sh`: the CI stops until the three agree.
- **Anyone can check that a version is only files of `main`, unchanged.** After `git fetch --tags`, `git diff --diff-filter=d --stat vX.Y.Z^ vX.Y.Z` says nothing, and `git merge-base --is-ancestor vX.Y.Z^ origin/main && echo yes` says yes. Not with 0.1.0, which is a commit of `main` itself.

## How to publish

Only when the maintainer asks. Orca lists the newest `vX.Y.Z` tag within the hour, and a version it has listed cannot be changed, so the tag is the last thing to be made. `.github/workflows/release.yml` makes it, never a person.

1. Choose the version (below). `git fetch --tags`, because the tags are not on `main` and do not come by themselves, and then `git log --format=%s <last tag>..main` has the title of every change since the last one.
2. Raise `version` in `orca-plugin.json`. It is the only place that has it: the panel takes it from there when it is built.
3. Add the version to `CHANGELOG.md`, in words for the people who use it: the titles are only a reminder. Say so if Orca will ask to approve the update. This is also the text of the release.
4. If the panel looks different, run `npm run media` for the cover and the screenshots. They are of the dark theme, and one of the light one. It makes `.github/social.png` too, which GitHub shows with a link to the repository: only the maintainer can put it there, in its Settings, under Social preview.
5. Build the panel and commit it all together, `dashboard/dist` included, in a pull request like any other.
6. Once it is in `main`, rehearse: `gh workflow run release.yml`. It runs the CI on every system, checks the version and shows the text, and publishes nothing.
7. Publish: `gh workflow run release.yml -f publish=true`. It checks everything again and makes the tag and the release, unless something has been merged since it started. Within the hour, look at `https://orca.dev/plugins/juanvillasanteg/fleetstats`. If it says `under-review`, somebody at Orca has to look at it first: ask for it in an issue of `stablyai/orca-community-plugins`, with what the worker runs and why.

**When the job of a Mac, or of a machine with ARM, ends up `cancelled`**, nothing is published, and `gh run view <run>` says why:

- "Was not acquired by Runner": GitHub had none to give, and it never started. The maintainer decides whether to try later or to do without it, with `-f without=macos-latest`, or the name of the one that is missing, in both commands.
- "Has exceeded the maximum execution time": it started and hung. Try again. One that hangs or fails is never left out.

**If a version is bad, publish another one.** GitHub does not let a published tag be moved, nor its number be used again even if the release is deleted. Only the title and the text of a release can be corrected. Copies installed from Orca's directory update by themselves, but only after twelve hours, so a quick fix spares most people the bad one. Those installed from the repository wait for `orca plugin update`.

### Which number to raise

- **The first**, with a `!` in the title: somebody loses something or has to do something. A setting or a figure goes away, or a host with an earlier version is no longer understood, which should never be needed.
- **The second**, with `feat:`: there is something new. Also when it needs a newer Orca (`engines.orca`), or when Orca will ask to approve it.
- **The third**, with `fix:` or `perf:`: the same as before, but right or cheaper.

While the first is 0, what would raise it raises the second.

- **Orca holds an update until it is approved**, on each host, when the manifest gains a capability, a higher `execution`, a command, a shortcut, an event to listen to, a panel, a status bar item or a setting, or changes what a setting accepts or its default. From 1.4.287 on the description of a setting and the names of its options can change without that; before, any change to one does it. Keep those together in one version. FleetStats has no setting there: one that the manifest does not have holds nothing, and Orca keeps it the same.
- **Hosts with different versions are normal**: each updates in its own time, and a paired one says only in its log that an update is waiting. A host says what its version knows, and the rest is left out.

## Security and privacy

- Never change anything on a host, or close a process that FleetStats did not start. It only looks.
- Read only what is shown. Never read a process's arguments or environment, and never keep or publish its path.
- Never read a serial number or a computer's UUID, not even beside something else: ask for the one thing that is wanted, or have `grep` leave the rest where it is. A MAC address that Node or `netstat` give with the rest is dropped there and then.
- A local address goes only in the answer to the panel that asks for it (`fleet.addresses`): never in a sample, a host's state, the log, a message, an error or an alert. `test/addresses.test.ts` looks for them there. A paired host has none to show. Do not promise more than that: whoever can manage this Orca can open the panel.
- Whoever can open the panel can write in the settings, so none of them says what is run: the worker finds Orca's command by itself (`src/cli.ts`). Do not add one.
- To run another program, add it to `src/programs.ts` with the reason, and start it with `spawn` or `execFile` from `src/start.ts`. Nothing else may import `node:child_process`, and `test/programs.test.ts` has to reach the code that runs it.
- No network requests. SSH is only for the hosts a person has chosen, with strict host keys, no prompts and no forwarding. That a host is paired is not a choice, and its name in Orca is not an SSH alias: one may be suggested, but never connected to, not even to test it, until the person has chosen it. How a host is connected to (its alias or address, its port and where its key is) never goes in the log, which paired computers read, nor in a message that could end up there, nor in an alert, which Orca hands on to paired phones. Never open a key, nor look whether it is there: only `ssh` does. `ssh`, its `%` and `${}`, a shell and a terminal read what the person writes, so each thing has a rule that says what it may have. What `ssh` writes is only told apart in `problemIn` and never shown. Do not loosen those options in `src/ssh.ts`. Nothing a host answers is ever run, there or here, and every answer has a limit to its size.
- What a person calls a host (`called`, `src/host-label.ts`), or calls it only in the status bar (`name` of a `BarHost`), is only for the panel and the status bar of this computer: never for the log, a beacon or an alert, nor for what goes by the name in Orca, as a command. Its `name` is no better for those when Orca does not have it: it is how it is connected to. Nothing goes by either but what is shown: a host is its id.
- The name of a disk is what a person wrote or a path: it is in a reading and in the panel, and never in an alert, in what is kept or in any other line of the log.
- What Orca knows is asked of its command. Never read its database or its other private files.
- This repository is public. Names of computers, personal paths, addresses, SSH aliases and real readings never go in it. Those in tests, samples and captures are invented.
