# Changelog

## 0.1.0

The first version of FleetStats, which starts from [Fleet Monitor](https://github.com/mswdev/orca-fleet-monitor) 1.6.1 and [Activity Monitor](https://github.com/aamonnaig4/orca-plugins).

- A new panel: the overview of every host, a page for each host with a card for each component, and a panel for each component with its history, who uses it and its details.
- Each graph covers the last 5, 15 or 30 minutes, or the last hour or six, as lines, bars or pixels, and in six sets of colours. Red is kept for what is over its limit.
- The six hours are kept while Orca is open. In the last hour and the last six, the graphs of a host that has been read for less time say since when.
- How much of the processor is of the programs and how much of the system, on every host with this version. On Windows, what runs in WSL and in other virtual machines is of the programs.
- What each core does now, and has done, on every host that reports its cores.
- How hot the processor and the GPU have been, on every host that reports it.
- The GPU's name and memory on Windows, and the history of its memory.
- What each computer is: its system, its model or its board, its memory modules and the slots that are free, and for how long it has been on. The local addresses of this computer and of the hosts over SSH too, which no other computer gets.
- A host with WSL says so, also when its Windows is not among the hosts, and tells what memory its Windows has.
- The full list of processes, to search and sort, with each one's CPU as a share of the whole processor or of one core.
- Hosts with Linux or macOS can be read over SSH, with nothing to install on them, whether Orca has them paired or not. They are chosen and tested in the panel, under Settings.
- Hosts that run Fleet Monitor are read too.
