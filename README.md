# FleetStats

A plugin for [Orca](https://github.com/stablyai/orca) that shows how this computer and every host paired with it are doing: processor, memory, GPU, temperatures, power, network, disks, battery and processes, for up to the last six hours.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="media/fleet-light.png">
  <img src="media/fleet-dark.png" alt="The overview of a laptop, a Mac and a workstation, the page of the workstation and the panel of its CPU, with invented data.">
</picture>

- **Overview**: a card for each host, in the order you drag them into. A WSL host is under its Windows, unless you move it.
- **A host's page**: a card for each component, with what it is at now and how it has been.
- **A component's panel**: its history, which processes use it and its details, such as each core of the CPU, the watts and the health of a battery, what the network has moved each day or the slots of the memory.
- **Status bar**: how busy the CPU and the memory of this computer are, "12% · 45%", or which host is over a limit and why.
- **Alerts**: a desktop notification when a host runs short of memory.

What a host does not report is left out, rather than shown empty. The hosts in these pictures, and all their data, are invented.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="media/details-light.png">
  <img src="media/details-dark.png" alt="The panels of a laptop's battery and network and of a workstation's memory, with invented data.">
</picture>

## Install

It needs Orca 1.4.274 or newer. Open [its page in Orca's directory](https://orca.dev/plugins/juanvillasanteg/fleetstats) and press **Open in Orca**, or use a terminal. On a Linux desktop, Orca's command is `orca-ide` rather than `orca`.

```bash
orca plugin install juanvillasanteg.fleetstats
```

Orca lists what the plugin asks for and gives you the command that approves it. Then run **Show FleetStats** from the command palette, or click what FleetStats says in the status bar.

**Install it on each paired host too**, to see everything about it:

```bash
orca plugin install juanvillasanteg.fleetstats --environment "<host name>"
```

- **Without the plugin**, a paired host still appears, with its memory and an estimate of its CPU. One with Windows has only its memory. That is all Orca itself tells.
- **A host with Linux or macOS** can be [read over SSH](#hosts-over-ssh) instead, with nothing to install on it.
- **A host with [Fleet Monitor](https://github.com/mswdev/orca-fleet-monitor)**, which FleetStats comes from, is read too, with what that plugin tells.

Installed like this, it updates by itself. Installed from this repository, as `juanvillasanteg/fleetstats`, it waits for `orca plugin update juanvillasanteg.fleetstats`.

## Settings

The graphs cover the last 5, 15 or 30 minutes, or the last hour or six. Under **Settings**, in the panel, they can be bars, lines or pixels, in six sets of colours. Red is only a warning, as when something is over its limit.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="media/styles-light.png">
  <img src="media/styles-dark.png" alt="The same three hosts with lines, with pixels and over six hours, each in another set of colours, with invented data.">
</picture>

There you also choose how often the hosts are read, °C or °F, whether the CPU of a process is its share of the whole processor or of one core, what the status bar says, and which hosts are read over SSH. The limits, the alerts and what this computer publishes are among the plugin's settings in Orca.

The panel is in English. The status bar and the alerts follow Orca's language, in the eleven it comes in. Corrections to the translations are welcome.

## What is read on each system

Everything is read without administrator rights, from what the system already offers.

| | Windows | Linux | Mac |
| --- | --- | --- | --- |
| CPU, whole and per core | Yes | Yes | Yes, performance and efficiency cores apart |
| CPU temperature | The hottest thermal zone, which may not be the CPU's own sensor | Where the kernel has a sensor | On the chips it knows |
| CPU power | Where Windows has an energy meter | Only in WSL, from its Windows | No |
| Memory | In use, with Task Manager's breakdown | In use | In use, with its breakdown, pressure and swap |
| Memory modules | Slots, type, speed, maker and part | The same, with systemd 248 or newer. In WSL, those of its Windows | Type and maker, with an Apple chip |
| GPU load | From Windows 10 1709 | AMD and NVIDIA | Yes |
| GPU name and memory | Yes | NVIDIA | No |
| GPU temperature | NVIDIA, not on laptops | Where there is a sensor | On the chips it knows |
| GPU power | NVIDIA, not on laptops | NVIDIA | No |
| Network and disks | Yes | Yes | Yes |
| Battery, and how long it will last or take to be full | Yes | Yes | Yes |
| Watts, health and cycles of the battery | What the battery reports | What the battery reports, but not in WSL | What the battery reports |
| Processes | Yes | Yes | Yes, with their energy impact |
| System and model | Yes | Yes. In WSL, its own system and the computer of its Windows | Yes. With an Intel processor, the model's identifier |

[How the figures are counted](#how-the-figures-are-counted) says more of each.

### What has been tried, and what has not

- **On real computers: Windows and WSL 2 only**, on three of them. One is a laptop, whose battery has been read charging and in use, with the same watts and health that Windows itself says. Another has an NVIDIA GPU beside its processor's own graphics. Over SSH, only WSL 2 has been read, from Windows and from Linux.
- **On GitHub's machines only: Macs, Linux without WSL, and Windows and Linux on ARM.** They run the code that reads a computer with every change, but for the Macs with an Apple chip, which do before a version is published unless its notes say otherwise. The ones with Linux and macOS read themselves over SSH too, and so does a container with BusyBox. They are virtual: they have no battery, and hardly any has a GPU or a sensor.
- **With invented data only:**
  - the battery of a Mac or of a laptop with Linux, two batteries, a UPS, and a charger that gives too little
  - AMD GPUs on Linux, and laptops with two GPUs
  - the model and the memory modules of a computer with Linux or macOS, but for what WSL asks of its Windows
  - over SSH, a login in a browser and a security key
  - more than three hosts

So nobody has seen yet how FleetStats reads a real Mac, a computer with only Linux or a laptop with ARM. Most of that code comes from Fleet Monitor, whose author measured it on Macs with an M1 Max and an M2 Max and on a Windows 11 desktop.

If something looks wrong on yours, please say so: **Report a problem**, at the end of **Settings**, begins an [issue](https://github.com/juanvillasanteg/fleetstats/issues) for you.

## Hosts over SSH

A host with Linux or macOS can be read over SSH, with all there is of it and its full list of processes. **Nothing has to be installed on it**, and it does not have to be paired with Orca. One with Windows can only be read through the plugin.

1. Open **Settings** in the panel and, under **Hosts**, press the host, or **Add a host over SSH** for one that Orca does not have.
2. Choose the name you connect with: what you write after `ssh` in a terminal. You can pick one of those in your `~/.ssh/config`, or write any other name or address.
3. **Test the connection**. It connects once and keeps nothing yet. It says how many cores and how much memory the host has and, if it is paired, whether that matches what Orca says of it. Two computers can match, so it also says the hostname, unless it is the name you see already: check that it is the one you expect, and save it. Press it again in **Settings** to test it, to change its name or to stop reading it.

It has to connect without asking for anything: with a key, and with the host already in `known_hosts`, and so does any host on the way to it (`ProxyJump`). A Mac needs **Remote Login**, in System Settings > General > Sharing. On Windows, use PowerShell for what you do in a terminal: WSL has another `ssh`, with keys and a configuration of its own.

- **It connects only to the hosts you have chosen.** Pairing one with Orca is not enough.
- **It uses your own `ssh`**, the first one in your `PATH`, with the keys and the configuration it already has. FleetStats never sees your keys, and never accepts the key of a host for you.
- **Nothing is copied to the host or changed on it.** One connection stays open, and the host's own `/bin/sh` runs a script from memory, as your SSH user. It ends with the connection, or by itself some five minutes after one that was cut.
- **It costs little.** On a desktop with 450 processes, a reading takes 2 to 4 ms of one core, and up to 20 with the list of processes, or 30 with BusyBox, as in Alpine. The first list costs more. The script takes about 9 MB of memory; on a Mac, some 30 MB more.
- **When it cannot connect** it says why and what to do, and tries again less and less often: at the latest after 5 minutes when the host does not answer, and after an hour when somebody has to do something. You can try again at any moment, from the host's page.
- **A host that you add here and pair afterwards** is there twice, until you say on its page that they are the same one. One that you pair again is another for Orca: remove the old one under **Settings > Hosts**.
- **What you choose is kept by Orca** on this computer. An update leaves it alone, and uninstalling the plugin deletes it.

[src/ssh-scripts.ts](src/ssh-scripts.ts) is the script, and [src/programs.ts](src/programs.ts) lists what it runs on the host.

## Privacy

- **It only looks.** It never changes anything on a host, and never closes a process other than the ones it starts itself.
- **What is read**: the figures above, the computer's name, its system, processor and uptime, its model or its board and its memory modules, and the name, process id, owner, start time and use of its processes. Never their arguments or their environment. Where a program's name comes from its path, only the name is kept. It asks for no serial number and no UUID.
- **What leaves the computer**: FleetStats makes no network requests of its own, and sends nothing to its author or to anyone else. So that a paired computer can show this one, it writes a reading to its own log in Orca every 5 seconds, with what the computer is and how much it has received and sent each day, and its busiest processes every 30. Any Orca paired with this computer can read that log, and so can anyone who can run Orca's command line on it. Turn off **Publish this computer's readings**, in the plugin's settings, to stop it.
- **Local addresses** are read only while the System panel of this computer or of a host over SSH is open, to be shown in it. They are not kept, written to the log, said in an alert or sent to any other computer. Whoever can manage this Orca, also from a paired computer that you let do it, can open the panel here and see them.
- **Over SSH**, a host answers through your own connection. To offer you names, FleetStats reads your `~/.ssh/config` and the files it includes when you open that part of the panel, and takes nothing but the names. The ones you choose stay on this computer: they are never written to the log, nor said in an alert. The folders of a host's programs stay on it: only their names are sent.
- **What is kept**: the history, in memory only, until Orca closes. Orca keeps, in this plugin's own data, how much was received and sent on the last 40 days with something, of this computer and of each host over SSH, and what the adapter had counted at the last reading, when that was and for how long the computer had been on. No program, address or network name: of the adapter and of a host over SSH there is only a mark that tells one from another. Taking out a host takes out what it had, and uninstalling the plugin deletes it all.
- **What it runs**: a few programs that are already there, such as PowerShell on Windows or `ps` on a Mac. [src/programs.ts](src/programs.ts) lists every one, on which system, what for and exactly what it is asked. FleetStats refuses to start any other, here or over SSH. The list also says what that cannot see.
- **Report a problem** and **Star on GitHub**, at the end of **Settings**, ask Orca to open a page of GitHub in your browser, and only when you press them. The address of a report has the versions of FleetStats and of Orca, and whether this computer has Windows, macOS or Linux and an x64 or an arm64 processor: nothing else. What you write there is public, and you can read it all before you send it.

## How the figures are counted

### The graphs

- **The last bar is the newest reading**, and so is the last column of pixels or of the map of the cores: it is what the figure says, and changes with each one, unless nothing has been read for two and a half minutes. Once its time is over, a bar is the average of its time, and a column of pixels is the reading that stands out in it.
- **The last six hours are kept while Orca is open.** Closing it forgets them, but for some 15 minutes that a paired host has in its own log. Of the last half hour there is every reading, and of the rest each minute, with its average, its highest and its lowest. What was not read is a hole, as while a computer slept.
- **An average and a total are of what was read.** What the network and the disk move, and the watts of the processor, are counted by the system itself, so nothing of them is missed when some readings are, for up to two and a half minutes. When the network was gone or it is another adapter, the count begins again: a total can say less than there was, and never more.
- **For how long something has been over its limit** does not depend on the time that the graphs cover, up to the last half hour. Of before that it is only known with the last hour or six chosen: with less it says "at least", and never more than there are readings of.

### CPU and processes

- **User and System** are the programs' part and the system's own. On Windows and Linux, what runs in a virtual machine or in WSL is of the programs. What a Mac does with it has not been checked. There is only the total when Windows does not say how long its virtual machines have run, or says it too late, as a very busy one does now and then, and in a reading in which a virtual machine closes.
- **The first reading of a host's CPU can be an estimate**, from its load. It leaves the graph as soon as the CPU is measured. Estimates of a minute or more stay in it, as when the plugin of a host stopped for a while, but the average, the highest and the lowest are only of what was measured, if there is any. A host without the plugin has nothing else, and beside its CPU it says "estimated".
- **On Linux the CPU comes to what `top` says.** Serving interrupts is work, and of the system. What the host of a virtual machine takes from it (`st`) is not work of that computer.
- **The memory of a process** is Task Manager's on Windows and Activity Monitor's on a Mac. On Linux files and shared memory are left out, so it is less than the `RES` of `top`; where the system does not tell them apart it is `RES`, and the memory panel says so. What several copies of a process have in common is counted in each.
- **A paired host sends its busiest processes**, about 60, every 30 seconds. This computer and the hosts read over SSH have the full list, to search and sort.

### Memory, system and temperatures

- **WSL has only a part of the memory of its Windows**, and its figures are of that part. The modules and the model of the computer are shown under the name of its Windows, unless that Windows is one of your hosts and says them itself, or WSL cannot run Windows programs.
- **In what a Mac's memory is made of**, what an app says can be thrown away is counted once, with the apps. This has not been compared with Activity Monitor on a Mac yet.
- **The model and the modules** are what the maker wrote in the computer, and many wrote nothing. One built from parts has the name of its board. The speed of a module is the one it runs at, with the most it can beside it when that is higher.
- **There are no temperature limits.** The systems do not say what is too hot for each chip, so a temperature is never called high.

### GPU

- **Of several, only the one with the most memory of its own is shown**, and what it does not give is left out, never taken from another. If it gives nothing at all, the next one is shown. A Mac does not say how much memory each has: there it is the first that is not in the processor, and if there are two of those the temperature is that of the hottest.
- **One that is asleep is left alone.** Asking a laptop's second GPU for its figures would wake it and use its battery. It is at 0% while it sleeps, though the processor's own graphics may be at work. WSL cannot tell whether it is asleep, so on battery it gives no GPU.
- **Intel GPUs on Linux** give no load without administrator rights, so they are not shown.

### Battery

- **Its watts are those that go into it or out of it.** On battery, that is what the whole laptop uses, with its screen. Plugged in, it is only what the battery takes: what the charger gives to the rest is not known. With a charger that gives too little, the battery is in use too, and it says so. The power of the processor and the GPU is of those two alone.
- **Its health** is what it holds when it is full, out of what it held when it was new. Many do not count how many times they have been charged. What cannot be right is left out, such as watts that never change.
- **How long it takes to be full** is what is missing at the rate it charges now, but on a Mac, which works it out by itself. It charges more slowly near the end, so from 80% on it says "about", and it can be more.
- **In WSL and in other virtual machines** the battery is made up: it has the charge of the real one and the time that is left, but neither its watts nor its health.
- **Two batteries** of a laptop are told as one. That of a mouse or a headset is not told. A UPS connected by USB is counted by Windows with the computer's own battery, so then there are neither watts nor health. On Linux a UPS is not told.

### Network

What it moves each day is in its panel: today, yesterday, the last 7 and 30 days, and a bar for each day. It is what the adapter in use counts. With a VPN that is its own adapter or the one under it, as the system says, and never both.

- **Each computer counts its own**, by its own calendar. A host over SSH is counted from this computer, by its calendar and only while it is read, also when it is paired.
- **When in doubt it counts less, and never more.** What was moved while Orca was closed is counted only when it is known to be of today. Up to a minute can be missed when another adapter takes its place, and up to five when the computer is cut off.
- **A day that was not counted has no bar and no figure**, and a total says how many days it has: "2 of 30 days".
- **If you travel**, a day that is over stays as it was. The next ones are of the new time zone, at the latest once Orca has started again.

### Hosts with Fleet Monitor

Fleet Monitor 1.6.1 does not tell User and System, nor what the computer and its memory are, nor the watts and the health of a battery, nor what the network moves each day. And it counts some figures another way:

- **On Linux**, the CPU leaves out software interrupts, so with a lot of network traffic it says less, and the memory of a process is `RES`.
- **On a Mac**, the memory that can be thrown away is counted with the cached files as well, so it says that less is free.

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

The logos of Windows, macOS and Linux are trademarks of their owners, who have nothing to do with FleetStats: they only say which system each host has. Tux, the penguin, was drawn by Larry Ewing with The GIMP. The drawings used here are from [Remix Icon](https://remixicon.com), [Simple Icons](https://simpleicons.org) and [Ionicons](https://ionic.io/ionicons). All the other icons are from [Lucide](https://lucide.dev).

## License

[MIT](LICENSE). The panel is built with [Svelte](https://svelte.dev), and has icons of other projects. Their notices are in [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
