# FleetStats

A plugin for [Orca](https://github.com/stablyai/orca) that shows how this computer and every host you have paired with it are doing: processor, memory, GPU, temperatures, power, network, disks, battery and processes, each with its last half hour.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="media/fleet-light.png">
  <img src="media/fleet-dark.png" alt="The overview of three hosts, the page of one of them and its CPU panel, with invented data.">
</picture>

- **Overview**: a card for each host, which you can drag into the order you want. A WSL host sits under its Windows computer.
- **A host's page**: a card for each component, and a sentence on what has happened to it.
- **A component's panel**: its history, who is using it and its details. The one for processes is the full list, to search and sort.
- **Status bar and alerts**: how the hosts are at a glance, and a desktop notification when one runs short of memory.

A host shows only what it reports. A component it says nothing about is left out rather than shown empty.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="media/details-light.png">
  <img src="media/details-dark.png" alt="The memory, processes and battery panels of three hosts, with invented data.">
</picture>

## Install

It needs Orca 1.4.274 or newer. On a Linux desktop, Orca's command is `orca-ide` rather than `orca`.

```bash
orca plugin install juanvillasanteg/fleetstats
```

Orca lists what the plugin asks for and gives you the command that approves it. Then run **Show FleetStats** from the command palette, or click FleetStats in the status bar.

Install it on each paired host too, to see everything about it:

```bash
orca plugin install juanvillasanteg/fleetstats --environment "<host name>"
```

A paired host without the plugin still appears, with its memory and an estimate of its CPU, which is all Orca itself tells. A host that runs [Fleet Monitor](https://github.com/mswdev/orca-fleet-monitor), which FleetStats comes from, is read as if it ran FleetStats.

The panel is in English. The status bar and the alerts follow Orca's language, in the eleven it comes in. Corrections to the translations are welcome.

## What is read on each system

Everything is read without administrator rights, from what the system already offers.

| | Windows | Linux | Mac |
| --- | --- | --- | --- |
| CPU, whole and per core | Yes | Yes | Yes, performance and efficiency cores apart |
| Memory | In use, with Task Manager's breakdown | In use | In use, with its breakdown, pressure and swap |
| GPU load | Yes, from Windows 10 1709 | AMD and NVIDIA | Yes |
| GPU name and memory | Yes | NVIDIA | No |
| CPU temperature | The hottest thermal zone, which may not be the CPU's own sensor | Yes, where the kernel has a sensor | Yes, on the chips it knows |
| GPU temperature | NVIDIA, not on laptops | Yes, where there is a sensor | Yes, on the chips it knows |
| CPU power | Where Windows has an energy meter | Only in WSL, from its Windows | No |
| GPU power | NVIDIA, not on laptops | NVIDIA | No |
| Network and disks | Yes | Yes | Yes |
| Battery | Yes | Yes | Yes |
| Processes | Yes | Yes | Yes, with their energy impact |

- **Of several GPUs, the one with the most memory of its own is shown, and only that one**: its name, load, memory, temperature and power. What it does not give is left out, never taken from another; if it gives nothing at all, the next one is shown. A Mac does not say how much memory each has: there it is the first that is not in the processor, and if there are two of those the temperature is that of the hottest.
- **A GPU that is asleep is left alone.** Asking a laptop's second GPU for its figures would wake it and use its battery. It is at 0% while it sleeps, though the processor's own graphics, which are not shown, may be at work. WSL cannot tell whether it is asleep, so on battery it gives none of its GPU's figures.
- **Intel GPUs on Linux** give no load without administrator rights, so they have none here.
- **A paired host sends its busiest processes**, about 60, every 30 seconds. This computer and the hosts read over SSH have the full list.
- **There are no temperature limits.** The systems do not say what is too hot for each chip, so a temperature is never called high.

### What has been tried, and what has not

This panel has been used on real computers with **Windows and WSL 2 only**, three of them, one with an NVIDIA GPU beside its processor's own graphics. The rest has been tried only with invented data and automatic tests: Macs, Linux on its own hardware, AMD and Intel GPUs on Linux, laptops with two GPUs, and fleets of more than three hosts.

The code that reads a computer also runs on GitHub's virtual machines, and has worked on all of them: Linux, Windows and Macs with Intel processors with every change, and Macs with Apple ones before a version is published, unless its notes say otherwise. Those machines have no battery, and hardly any has a GPU or a sensor to read.

Over SSH, a real host has been read only with WSL 2, from Windows and from Linux. GitHub's Linux and Mac machines read themselves over SSH, with the same figures as without it, and so does a container with BusyBox. No Mac has been read over a network yet, nor one with a battery.

Most of the code that reads each system comes from Fleet Monitor, whose author measured it on Macs with an M1 Max and an M2 Max and on a Windows 11 desktop. If something looks wrong on your computer, please [open an issue](https://github.com/juanvillasanteg/fleetstats/issues).

## Hosts over SSH

A paired host with Linux or macOS can be read over SSH instead of through the plugin's log, which gives its full list of processes. **Nothing has to be installed on it.** For now this is set up by hand, and it needs FleetStats loaded from a folder of yours (see [Develop](#develop)), because its configuration goes in that folder.

1. You need an SSH alias for the host that connects without asking for anything: a key, and the host already in `known_hosts`. The same goes for any host on the way to it (`ProxyJump`). A Mac has to have **Remote Login** on, in System Settings > General > Sharing.
2. Create `ssh-hosts.json` beside `orca-plugin.json`, with the id Orca gives the host (`orca environment list --json`) and its SSH alias. Git ignores this file.

   ```json
   { "<environment id>": "my-host" }
   ```

3. Reload the plugin.

**It connects only to the hosts in that file.** Pairing one with Orca is not enough, and its name there is never taken for an alias.

FleetStats keeps one connection open while it reads the host, and sends it a script that the host's own `/bin/sh` runs from memory, as your SSH user. It copies nothing to the host and changes nothing on it. It does not matter which shell you use there.

- **It ends with the connection**, and by itself some five minutes after a connection that was cut.
- **It costs little.** On a desktop with 450 processes, a reading takes 2 to 4 ms of one core, and up to 15 with the list of processes, which is read only while you look at it and every 30 seconds otherwise. The first list costs more, because it asks for the name of every program: some 20 ms, and with BusyBox, as in Alpine, about 0.7 ms for each process, which is a fifth of a second with 300. After that only the new ones are asked for. It takes about 9 MB of memory; a Mac, some 30 MB more.
- **Windows hosts cannot be read this way.** They are read through the plugin.

[src/programs.ts](src/programs.ts) lists what the script runs on the host, and [src/ssh-scripts.ts](src/ssh-scripts.ts) is the script. If you copied the collector of an earlier version to a host, you can delete `~/.local/share/fleetstats` there.

## Privacy

- **What is read**: the figures above, the computer's name, its system, processor and uptime, and the name, process id, owner, start time and use of its processes. Never their arguments or their environment. Where a program's name comes from its path, only the name is kept.
- **What leaves the computer**: FleetStats makes no network requests of its own and sends nothing to its author or to anyone else. So that a paired computer can show this one, it writes a reading to its own log in Orca every 5 seconds, and its busiest processes every 30. Any Orca paired with this computer can read that log, and so can anyone who can run Orca's command line on it. Turn off **Publish this computer's readings** in the plugin's settings to stop it.
- **Over SSH**, only if you set it up, the host answers through your own connection. The folders its programs are in stay on it: only their names are sent.
- **It only looks.** It never changes anything on a host, and never closes a process other than the ones it starts itself.
- **What it runs**: to read a computer it runs a few programs that are already there, such as PowerShell on Windows or `ps` on a Mac. [src/programs.ts](src/programs.ts) lists every one, on which system, what for and exactly what it is asked. FleetStats refuses to start any other, or to ask a host for it over SSH, and a test fails when the code and the list do not agree. The list also says what that cannot see.

The history is kept in memory for half an hour and is lost when Orca closes.

## Develop

```bash
npm ci
npm run build:panel       # builds dashboard/dist/index.html
orca plugin dev load .    # loads this folder into Orca
```

`npm run dev:panel` shows the panel in a browser without Orca, at `http://127.0.0.1:4196/dev/`: with invented hosts, or with the real readings of the computer it runs on. [AGENTS.md](AGENTS.md) explains how the project is built, tested and published.

## Credits

FleetStats started from two plugins under the MIT licence, and would not exist without them:

- [Fleet Monitor](https://github.com/mswdev/orca-fleet-monitor), by mswdev and its contributors. The part that reads the hosts, the status bar item, the alerts and their translations come from it.
- [Activity Monitor](https://github.com/aamonnaig4/orca-plugins), by aamonnaig4. The first version of this panel was built on it.

## License

[MIT](LICENSE). The panel is built with [Svelte](https://svelte.dev), whose notice is in [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
