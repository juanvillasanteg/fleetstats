# FleetStats

A plugin for [Orca](https://github.com/stablyai/orca) that shows how this computer and every host paired with it are doing: processor, memory, GPU, temperatures, power, network, disks, battery and processes, for up to the last six hours.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="media/fleet-light.webp">
  <img src="media/fleet-dark.webp" alt="The overview of a laptop, a Mac and a workstation, and the whole page of the workstation, with invented data.">
</picture>

- **Overview**: a card for each computer, in the order you drag them into. A Windows and its WSL share one. Each host is whole, with its graphs, or in one line, with a bar for its GPU, its CPU and its memory: the arrow at its end folds and opens it, and a button at the top folds them all, or opens all that you have added.
- **A host's page**: a card for each component, with what it is at now and how it has been. **Rename**, in its options, calls the host something else in FleetStats on this computer, and nowhere else.
- **A component's panel**: its history, which processes use it and its details, such as each core of the CPU, the health of a battery or what the network has moved each day. Drag over a graph for the figures of that stretch alone.
- **Status bar**: how busy the CPU and the memory are of this computer, or of the one or two hosts you choose, with the GPU if you want. One of them can be the busiest, whichever that is. A host that is over a limit takes their place, with what is wrong, unless you turn that off.
- **Alerts**: a desktop notification when a host runs short of memory, or a disk of it is nearly full.

What a host does not report is left out. The hosts in the pictures, and all their data, are invented.

<img src="media/details-dark.webp" alt="The panels of a laptop's CPU, battery and network, with invented data.">

## Install

It needs Orca 1.4.277 or newer: an older one refuses to install it, so update Orca first. Open [its page in Orca's directory](https://orca.dev/plugins/juanvillasanteg/fleetstats) and press **Open in Orca**, or use a terminal. On a Linux desktop, Orca's command is `orca-ide` rather than `orca`.

```bash
orca plugin install juanvillasanteg.fleetstats
```

The command finds it only if Orca has its community catalog, which the button does not need. If it is missing, add it in **Settings > Plugins > ⋯ > Catalog sources**: `https://github.com/stablyai/orca-community-plugins.git`, with `main` as the ref.

Orca lists what the plugin asks for and gives you the command that approves it. Then run **Show FleetStats** from the command palette, or click what it says in the status bar.

**To see everything about another computer**, pair it and install FleetStats there too:

1. Open the Orca app on the other computer. Under **Settings > Remote Orca Servers**, share it there and add it here.
2. In a terminal on this computer, not the other, install FleetStats there with this.

```bash
orca plugin install juanvillasanteg.fleetstats --environment "<its name in Orca>"
```

**With Orca**, under the **+** after the last host of the panel, has these steps too.

- **Without the plugin**, a paired host has only what Orca itself tells: its memory and, if it is not a Windows one, an estimate of its CPU. **More stats**, on its card, has the command with its name in it, under **With FleetStats**, or says why there is none.
- **A server without the app** has no plugins yet, so FleetStats cannot be installed there: the one that Orca itself puts in a host, over SSH or in WSL, and usually that of `orca serve`.
- **A host with Linux or macOS** can be [read over SSH](#hosts-over-ssh) instead, with nothing to install on it.
- **A host with [Fleet Monitor](https://github.com/mswdev/orca-fleet-monitor)**, which FleetStats comes from, is read too, with [what that plugin tells](docs/figures.md#hosts-with-fleet-monitor).

Installed like this, it updates by itself. Installed from this repository, as `juanvillasanteg/fleetstats`, it waits for `orca plugin update juanvillasanteg.fleetstats`.

## Settings

The graphs cover the last 5, 15 or 30 minutes, or the last hour or six. Under **Settings > Appearance**, in the panel, they can be bars, lines or pixels, in six sets of colours. Bars can also show how high each one got, with **Show highest**. A host in one line has bars, figures or both there. Red is only a warning, as when something is over its limit.

Under **Settings** you also choose how often the hosts are read, with the panel open and with it closed (a paired one with the plugin has something new every 5 seconds), whether this computer shares its readings with the ones paired with it, whether to save energy, always or on battery (what is on screen is then drawn every 10 seconds), °C or °F, what the CPU of a process is a share of, what the status bar says and of which hosts, whether there is an alert when the memory runs low or a disk is nearly full, and which hosts are read over SSH. **Limits** is from how much on the CPU and the memory are busy, in red and critical. All of them are in the panel: Orca's own settings have none.

The panel is in English. The status bar and the alerts follow Orca's language. Corrections to the translations are welcome.

## What is read on each system

Everything is read without administrator rights, from what the system already offers.

| | Windows | Linux | Mac |
| --- | --- | --- | --- |
| CPU, whole and per core | Yes | Yes | Yes, performance and efficiency cores apart |
| CPU temperature | The hottest thermal zone, which may not be the CPU's own sensor | Where the kernel has a sensor | On the chips it knows |
| CPU speed, now and base | Yes, that of now where Windows counts it | Only the base, where the kernel tells it. In WSL, that of its Windows | With an Intel processor, only the base |
| CPU power | Where Windows has an energy meter | Only in WSL, from its Windows | With an Intel processor |
| Memory | In use, with Task Manager's breakdown | In use | In use, with its breakdown, pressure and swap |
| Memory modules | Slots, type, speed, maker and part | The same, with systemd 248 or newer. In WSL, those of its Windows | Type and maker. With an Intel processor, speed and part too, and the slots if one is empty |
| GPU load | From Windows 10 1709 | AMD and NVIDIA | Yes |
| GPU name and memory | Yes | NVIDIA | With an Intel processor, the name, and the memory of an AMD one |
| GPU temperature | NVIDIA, not on laptops | Where there is a sensor | On the chips it knows, and AMD |
| GPU power | NVIDIA, not on laptops | NVIDIA | AMD |
| Several GPUs | [Each by itself](docs/figures.md#gpu) | NVIDIA and AMD. In WSL, NVIDIA | With an Intel processor |
| Network and disks | Yes | Yes | Yes |
| Battery, and how long it will last or take to be full | Yes | Yes | Yes |
| Watts, health and cycles of the battery | What the battery reports | What the battery reports, but not in WSL | What the battery reports |
| Processes | Yes | Yes | Yes, with their energy impact |
| System and model | Yes | Yes. In WSL, its own system and the computer of its Windows | Yes. With an Intel processor, the model's identifier |

The power in all is that of the processor and of every GPU that says its own, and not what the plug gives.

[How the figures are counted](docs/figures.md) says more of each: what it is, and when it is left out.

### What has been tried, and what has not

- **On real computers**: only Windows and WSL 2, on four of them, one a laptop with a battery and one with an ARM processor, and one Mac with an Intel processor and an AMD GPU. Over SSH, only WSL 2 and, through it, its Windows. From its own Windows, two WSLs, both with Ubuntu.
- **On GitHub's virtual machines**: Macs with Apple silicon, and Linux without WSL, on ARM too. They have no battery, and hardly any has a GPU or a sensor.
- **With invented data only**: the battery of a Mac or of a laptop with Linux, AMD GPUs on Linux, the base speed of the processor on Linux without WSL, laptops with two GPUs but for the AMD one of that Mac, more than two GPUs, more than three hosts, and [some more](docs/figures.md#what-has-been-tried-and-what-has-not).

If something looks wrong on yours, please say so: **Report a problem**, at the end of **Settings**, begins an [issue](https://github.com/juanvillasanteg/fleetstats/issues) for you.

## Hosts over SSH

A host with Linux or macOS can be read over SSH, with its full list of processes. Nothing has to be installed on it, and it does not have to be paired with Orca.

1. Press the **+** after the last host, or **Add a computer** in **Settings > Hosts**, and then **Over SSH**. If it is paired already, press its name there instead and, if that opens a menu, **Over SSH**.
2. Write its address and, if it needs them, your username there, the port and where the key is. Pasting `deploy@server:2222`, or a whole `ssh` command, fills in the rest. Or choose one of the names in your `~/.ssh/config`.
3. **Test the connection**, check that it is the computer you expect, and save it. If it is a WSL, **Show its Windows too** adds that Windows, with [nothing to install there either](docs/ssh.md#the-windows-of-a-wsl).

It has to connect without asking for anything: with a key, and with the host already in `known_hosts`. A Mac needs **Remote Login**, in System Settings > General > Sharing. On Windows, try it first in PowerShell: WSL has another `ssh`, with keys of its own.

FleetStats connects only to the hosts you have chosen, with your own `ssh`, and never sees your keys. It copies nothing to the host and changes nothing on it. [More about SSH](docs/ssh.md): what you can write, what it costs, what it does when it cannot connect, and what it runs there.

## The WSLs of this computer

On Windows, the WSLs of this computer can be read too, with nothing to install or set up in them. Open the one you want, and turn on **Its WSL** under this computer in **Settings > Hosts**, or **Show its WSL** in the options of its page. FleetStats never turns one on, and leaves it once nobody else is using it, for it to turn itself off as ever. One that is read over SSH already, or is paired and has the plugin up to date, is shown once. [More about it](docs/wsl.md).

## Privacy

- **It only looks.** It never changes anything on a host, nor closes a process that it did not start itself.
- **It reads** the figures above, which computer it is, its local addresses, and the name, id, owner, start time and use of its processes. It also reads the names in your `~/.ssh/config`, to offer them when you add a host. Never the arguments or the environment of a process, nor a serial number.
- **It sends nothing** to its author or to anyone else, and makes no network requests of its own.
- **It writes its readings to its own log in Orca**, for paired computers to show this one, with its busiest processes, but never its local addresses or how you connect to a host. Any Orca paired with this computer can read that log, and so can anyone who can run Orca's command line on it. Turn off **Share this computer's readings**, in **Settings**, to stop it: paired computers then see only what Orca itself tells.
- **It keeps** on this computer your settings, the hosts you read over SSH, with where the key is if you write it, the WSLs of this computer that you choose, the names you give to any host, how much was received and sent each day, and which disks an alert has told of, without their names. The history is only in memory, until Orca closes. Uninstalling the plugin deletes it all.
- **It opens GitHub** only when you press **Report a problem** or **Star on GitHub**. The address of a report says your versions of FleetStats and Orca and which system and processor you have, and nothing else.

[More about privacy](docs/privacy.md) has the detail, and [src/programs.ts](src/programs.ts) lists every program it runs and what it asks of each.

## Develop

A version has only what Orca uses. The source of the panel, the tests and the tools are in [`main`](https://github.com/juanvillasanteg/fleetstats/tree/main), and this needs them:

```bash
npm ci
npm run build:panel       # builds dashboard/dist/index.html
orca plugin dev load .    # loads this folder into Orca
```

`npm run dev:panel` shows the panel in a browser without Orca, at `http://127.0.0.1:4196/dev/`: with invented hosts, or with the real readings of the computer it runs on. [AGENTS.md](https://github.com/juanvillasanteg/fleetstats/blob/main/AGENTS.md) explains how the project is built, tested and published.

## Credits

FleetStats started from [Fleet Monitor](https://github.com/mswdev/orca-fleet-monitor), by mswdev and its contributors, under the MIT licence. Much of the part that reads the hosts is theirs.

The logos of Windows, macOS and Linux are trademarks of their owners, who have nothing to do with FleetStats: they only say which system each host has. Tux, the penguin, was drawn by Larry Ewing with The GIMP. The drawings are from [Remix Icon](https://remixicon.com), [Simple Icons](https://simpleicons.org) and [Ionicons](https://ionic.io/ionicons), and all the other icons from [Lucide](https://lucide.dev).

## License

[MIT](LICENSE). The panel is built with [Svelte](https://svelte.dev), and has icons of other projects. Their notices are in [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
