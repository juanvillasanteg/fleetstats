# FleetStats

An Orca plugin that shows how this computer and every host paired with Orca are doing. This guide is for whoever works on it, agents included. It has what the code does not say by itself.

## Who it is for

Everyone who uses Orca, with nothing to set up: any mix of Windows, Mac and Linux, one host or many, with or without a GPU or a battery.

- **Any figure may be missing.** What a host does not report is left out: no empty box, no zero, no guess. An average or a length of time is said only once enough has been read.
- **Used on real computers only with Windows and WSL 2.** Macs, Linux on its own hardware, and AMD and Intel GPUs on Linux have been tried only with invented data, unit tests and the virtual machines of the CI. Do not say that something works there because its tests pass, and keep "What has been tried" in the README true.

## How it is built

- **The worker**, `src/`, is TypeScript that Orca runs as it is. The comment at the top of each reader (`win-*`, `linux-*`, `mac-*`) says what it reads, how often and what it costs.
- **A host over SSH** is read by those same readers, on this side. `src/ssh.ts` keeps the connection, `src/ssh-scripts.ts` is what the host runs, plain `sh` that only prints raw text, and `src/ssh-host.ts` gives that text to the readers as if it were their files and programs. A reader that looks at a new file or program needs it in the script too.
- **The panel**, `dashboard/src/`, is Svelte 5 in three layers: `data/` is what comes in, `model/` is what it means (pure functions, with tests) and `ui/` draws it and decides nothing. `data/` and `model/` never use `ui/`. Every word is in `text/en.ts`.
- **Hosts talk through lines in the plugin's log**, and other versions have to understand them: add optional keys, never change what one means. The prefixes are Fleet Monitor's, so that hosts with that plugin are read too. `test/fixtures/beacon-1.*.ts` are its first releases, frozen to check it.
- **A reading must stay cheap**: it happens every few seconds on every host. Never wake a GPU that is asleep.

## Design decisions

These are settled. Do not reopen them while working on something else.

- Three levels: a sober overview, a page for each host, and a panel for each component that comes up over it. Only the component is a panel.
- The page says how the host is now. The panel has the history and the detail.
- Bars and cool colours come first. Lines, pixels and the other colours are a choice in Settings, and change every graph at once. The overview stays grey with the cool colours.
- Red is only a warning: something is over its limit. Temperatures have no limit, because each chip has its own.
- Pointing at a graph shows the figures of that graph and of no other.

## How to work

- Each topic is a GitHub issue. It gets a branch from `main` and a pull request back into it, which the maintainer merges. `main` is the only branch that stays. Something else you find broken is another issue.
- A pull request is short: what changes, why, how it was tested, and `Closes #N`.
- **Each pull request becomes one commit in `main`, with its title as the message.** The title starts with the kind of change, `feat:`, `fix:`, `perf:`, `refactor:`, `docs:`, `test:`, `build:`, `ci:` or `chore:`, with a `!` before the colon if it breaks something. Then comes a plain sentence: "fix: Leave out a thermal zone that never changes".
- **Never commit, push or publish anything unless the maintainer asks for it.** That includes tags, releases and catalogs.
- The commits of a branch only have to be understood: one to three lines in plain language, with what changed and, if it is not obvious, why. No lists and no AI signatures, there or in the title.
- Text and comments are in plain English. Comments say why, not what.

Before calling something done:

1. `npm run typecheck`, `npm test` and `npm run validate`. They use Orca's command line, so Orca has to be installed.
2. `npm run test:panel` builds the panel and uses it in a real browser. It needs Chromium: `node node_modules/playwright-core/cli.js install chromium`.
3. Look at what you changed, in both themes and in a narrow sidebar. `npm run dev:panel` shows it with invented hosts (the scenes are in `dashboard/dev/main.ts`), and `dashboard/dev/shoot.ts` captures every screen.
4. If you touched a reader, run `node tools/smoke-system.ts` on the system it reads, and on Linux or a Mac `node tools/smoke-ssh.ts` too, which reads the same computer over SSH and compares both. If you cannot, say so.
5. If you touched the panel, `dashboard/dist` is built and goes in the same commit. Orca installs the repository as it is and builds nothing.

### What the CI checks

`.github/workflows/ci.yml` runs on GitHub's machines, with the release of Orca that `.github/orca.sh` names:

- **On each pull request**, on Linux: the manifest, the types, the unit tests, the browser tests, that `dashboard/dist` is what its source builds, `tools/smoke-system.ts`, and `tools/smoke-ssh.ts` there and in a container with BusyBox.
- **On `main` and by hand**, also the unit tests and `tools/smoke-system.ts` on Windows and on Macs with Apple and Intel processors, and `tools/smoke-ssh.ts` on the Macs. Before a change to a reader is merged, run it by hand on its branch: `gh workflow run ci.yml --ref <branch>`.

It does not check the panel inside Orca, a paired host, SSH over a network or from Windows, or what a virtual machine does not have: a GPU, a battery and most sensors. Those need a real computer.

## How to publish

Only when the maintainer asks:

1. Raise `version` in `orca-plugin.json`. It is the only place that has it.
2. Add the version to `CHANGELOG.md`, in words for the people who use it.
3. If the panel looks different, run `npm run media` for the cover and the screenshots.
4. Build the panel and commit it all together, `dashboard/dist` included, in a pull request like any other.
5. Once it is in `main` and the CI has passed there on every system, tag that commit of `main` as `vX.Y.Z`. Versions come only from those tags: Orca installs the newest.

## Security and privacy

- Never change anything on a host, or close a process that FleetStats did not start. It only looks.
- Read only what is shown. Never read a process's arguments or environment, and never keep or publish its path.
- To run another program, add it to `src/programs.ts` with the reason, and start it with `spawn` or `execFile` from `src/start.ts`. Nothing else may import `node:child_process`, and `test/programs.test.ts` has to reach the code that runs it.
- No network requests. SSH is only for the hosts a person has chosen, with strict host keys, no prompts and no forwarding. That a host is paired is not a choice, and its name in Orca is not an SSH alias: one may be suggested, but never connected to, not even to test it, until the person has chosen it. Do not loosen those options in `src/ssh.ts`. Nothing a host answers is ever run, there or here, and every answer has a limit to its size.
- What Orca knows is asked of its command. Never read its database or its other private files.
- This repository is public. Names of computers, personal paths, addresses, SSH aliases and real readings never go in it. Those in tests, samples and captures are invented.
