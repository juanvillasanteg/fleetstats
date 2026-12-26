# Changelog

## 0.1.0

The first version of FleetStats, which starts from [Fleet Monitor](https://github.com/mswdev/orca-fleet-monitor) 1.6.1 and [Activity Monitor](https://github.com/aamonnaig4/orca-plugins).

- A new panel: the overview of every host, a page for each host with a card for each component, and a panel for each component with its history, who uses it and its details.
- Each graph covers the last 5, 15 or 30 minutes, or the last hour or six, as lines, bars or pixels, and in six sets of colours. Red is kept for what is over its limit.
- The last bar of a graph, or its last column of pixels, is the newest reading, and changes with each one. Once its time is over, it is drawn as the others.
- The six hours are kept while Orca is open. In the graphs of a host that has been read for less time, what there is keeps its place, with nothing before it.
- How much of the processor is of the programs and how much of the system, on every host with this version. On Windows, what runs in WSL and in other virtual machines is of the programs.
- What each core does now, and has done, on every host that reports its cores.
- How hot the processor and the GPU have been, on every host that reports it, in °C or °F: that is chosen in the panel too, under Settings.
- The GPU's name and memory on Windows, and the history of its memory.
- How many watts go into the battery of a laptop or out of it, with their history. On battery, that is what the whole laptop uses. And how worn the battery is: what it holds now, what it held when it was new and how many times it has been charged. Whatever it does not report is left out.
- What each computer is: its system, its model or its board, its memory modules and the slots that are free, and for how long it has been on. The local addresses of this computer and of the hosts over SSH too, in the panel alone: they are not sent to any other computer, nor written to the log.
- A host with WSL says so, also when its Windows is not among the hosts, and tells what memory its Windows has.
- How much each host has received and sent: today, yesterday, in the last 7 and 30 days, and a bar for each day, in the panel of its network. It is counted from the first time this version runs on it, or since it is read over SSH.
- The full list of processes, to search and sort, with each one's CPU as a share of the whole processor or of one core, as you choose under Settings.
- Hosts with Linux or macOS can be read over SSH, with nothing to install on them, whether Orca has them paired or not. They are chosen and tested in the panel, under Settings.
- The status bar says how busy this computer's CPU and memory are, and in their place which host is over a limit and why. It can say how many hosts there are instead, or not be there: that is chosen in the panel, under Settings.
- The version is at the end of Settings, with a way to report a problem on GitHub and to star the project. Both only open a page in your browser.
- Hosts that run Fleet Monitor are read too.
