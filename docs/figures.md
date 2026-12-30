# How the figures are counted

What the [table of the README](../README.md#what-is-read-on-each-system) does not say: where each figure comes from, what it leaves out, and [what has been tried](#what-has-been-tried-and-what-has-not).

## The graphs

- **The last bar is the newest reading**, and so is the last column of pixels or of the map of the cores: it is what the figure says, and changes with each one, unless nothing has been read for two and a half minutes. Once its time is over, a bar is the average of its time, and a column of pixels is the reading that stands out in it.
- **Two tones are two parts**, but for the edge of what fills up, as the memory: of the CPU, User and, fainter and on top of it, System. A bar has one tone when the host does not tell them apart, or did not for a good part of that time.
- **How high something got in the time of a bar** is said on pointing at it, where the graph is of one thing alone, as the GPU, a temperature or a core: "up to 63%". With **Show highest**, in Settings > Appearance, which is off at first, it is drawn too, also where that is not said: in grey over each bar, up to the highest that was read in that time. Over one hour or six, it is the highest of each minute. Of User and System, and of the watts of two chips, it is the most that both came to at once; and of a core, the highest of its averages of 5 seconds. The last bar has what there has been in its time so far, if that is more than now. There is none where nothing was read, nor of the memory or its pressure, whose bars fill up, of a battery, or of what the network moves each day. Lines and pixels have none.
- **With one hour or six, a line and a column of pixels of what has two parts go by the average of each minute**, in the overview too, because only the averages of the parts come to the whole. A shorter peak is not there, nor its red.
- **The last six hours are kept while Orca is open.** Closing it forgets them, but for some 15 minutes that a paired host has in its own log. Of the last half hour there is every reading, and of the rest each minute, with its average, its highest and its lowest. What was not read is a hole, as while a computer slept.
- **A paired host with the plugin has a new reading every 5 seconds**, however fast the refresh rate in Settings is, and is asked for each one when it should be there. This computer and the hosts over SSH go as fast as the rate.
- **Some figures are read more slowly than that rate, for what reading them costs.** With the panel open, this computer reads at the rate, up to once a second, what the disk moves, the temperature of the processor on Windows and, if it has no battery, the temperature and the watts of an NVIDIA GPU. On Linux and WSL that is only of the first GPU and those like it, with their use and their memory, and on Linux only where the system never puts any of them to sleep. The other temperatures and GPUs, and the battery, are read every 5 seconds, or every 10 if the panel is drawn that seldom. What the disk of a Mac or of a host over SSH moves is read every 20 seconds, as anywhere with the panel closed, and most of the rest of a Mac every half a minute.
- **Save energy**, in Settings, which is off at first, draws all that is on screen every 10 seconds, always or only on battery. Nothing is read more often for it but this computer's battery, to know when it is unplugged. This computer goes on being read every 5 seconds for the hosts that are paired with it. The averages come to the same, and a short peak of this computer or of a host over SSH looks lower. A desktop is never on battery, but for one with a UPS that is giving, where Windows or macOS says so.
- **The status bar** says figures of now, the CPU, the memory and then the GPU, or a word in their place: a host that does not answer is offline, as is one that does not let this computer in over SSH; and one that is on its way is connecting. [A WSL of this computer](wsl.md) that is off, or that nobody is using, says that, and is not one of those that are off. Pointing at it says how many hosts there are, which are off and how each one is. A figure from more than 75 seconds ago is in neither.
  - **A paired host, or one over SSH, that it tells of is read every 15 seconds** while no panel shows it, also the one that is over a limit and takes that place, and the rest as often as you choose in Settings, under **With the panel closed**, every minute at first. The others that are over a limit, which are only counted there, are read every minute at least. The memory of a paired one with Windows or Linux comes from Orca, every 45 seconds. Each read of a paired host starts Orca's command once, which is some hundredths of a second of processor, or a few tenths. The GPU is read every half a minute, as always while nobody looks.
  - **The busiest** is by its CPU, of the hosts that are not in the status bar already, and only where that is measured. Another takes its place once it is 15 points ahead for a minute, or 5 for five minutes, and at once when it is off. To compare them the others are read every minute at least, however long you choose there.
  - **A host is only said to be off once it has not answered for a minute**, for a short cut not to look like that.
  - **With Show any host over a limit turned off**, only a host that is in the status bar says there that it is over one. The alerts, and what the panel says, are the same.
  - **The names are cut to fit**, in the middle, and the figures never are. The tooltip has the whole name.
- **An average and a total are of what was read.** What the network and the disk move, and the watts of the processor, are counted by the system itself, so nothing of them is missed when some readings are, for up to two and a half minutes. Only a Mac says what its processor draws at that moment. It is read every half a minute, or every 5 seconds while the panel shows it and it is plugged in: every 10 if the panel is drawn that seldom. When the network was gone or it is another adapter, the count begins again: a total can say less than there was, and never more.
- **A stretch that you choose of a graph**, in the panel of a component, is counted as all of it is:
  - **Each reading is of the stretch in which it was taken**, as of its bar, and counts for the time since the one before. So two stretches side by side come to what both do together, and one with all of the graph says the same as with none. With one hour or six, each minute is one reading, and one that is cut in two counts in each part for its time.
  - **What something comes to**, as the energy or the traffic, is of the readings and the time between them, not of how high the bars are.
  - **Where a part of it was not read** it says how much was, "8 of 12 min", and the figures are of that. With less than half of it, or with a single reading, there is no average and no total. A minute, with one hour or six, is enough: it is of many readings. With none chosen, a total goes back only to the last gap.
  - **How much the memory has changed** is from what it was at as the stretch began to its last reading. Of a battery it is the same: how much was used or charged and, from five minutes and two points on, how much that is an hour, if nothing is missing. If it went both ways it is only how much more or less there is. What went in and out of it, in Wh, is told apart.
  - **It is of every graph with hours in that panel**, each with its own figures. The days of the network are chosen apart.
  - **It stays at its hours** while readings come. What has left the graph is no longer counted.
- **For how long something has been over its limit** does not depend on the time that the graphs cover, up to the last half hour. Of before that it is only known with the last hour or six chosen: with less it says "at least", and never more than there are readings of.

## CPU and processes

- **User and System** are the programs' part and the system's own. On Windows and Linux, what runs in a virtual machine or in WSL is of the programs. What a Mac does with it has not been checked. There is only the total when Windows does not say how long its virtual machines have run, or says it too late, as a very busy one does now and then, and in a reading in which a virtual machine closes.
- **The first reading of a host's CPU can be an estimate**, from its load. It leaves the graph as soon as the CPU is measured. Estimates of a minute or more stay in it, as when the plugin of a host stopped for a while, but the average, the highest and the lowest are only of what was measured, if there is any. A host without the plugin has nothing else, and beside its CPU it says "estimated".
- **How fast it goes, in GHz, is the average of its cores, each counted by how long it has worked** since the reading before. A core at rest goes at no speed, so it does not lower it, and of a chip with two kinds of core each kind is in it by what it has done. It is beside how hot it is, on the page of the host and in the panel of the CPU, and it is Windows' own counter, "Actual Frequency". WSL has that of its Windows, as with its watts, and while that Windows is one of your hosts too it is told only there. One that is only read through its WSL tells it as well.
  - **It is told once it has been seen to change.** A virtual machine always says the same, which is not the speed it goes at. The same goes for a computer whose processor is held at one speed: nothing tells the two apart, so it does not show how fast it goes now either.
  - **An early Windows 10 does not have that counter.** Then only the base speed is told, there and in a WSL.
  - **Linux without WSL and Macs do not have it.** A Mac does not give it to a normal user.
- **The base speed is the one the processor is sold with**, and it can go faster or slower. Of two kinds of core, it is that of the fast ones. It is after the name of the processor in its panel, and after its cores in the details of the system. With Linux it is there where the kernel says it, and a WSL has that of its Windows. Where nothing says it, as in a Mac or a host with an earlier version, it is there if it is in the name of the processor, as in those of Intel for years. An Apple chip has none.
- **On Linux the CPU comes to what `top` says.** Serving interrupts is work, and of the system. What the host of a virtual machine takes from it (`st`) is not work of that computer.
- **The memory of a process** is Task Manager's on Windows and Activity Monitor's on a Mac. On Linux files and shared memory are left out, so it is less than the `RES` of `top`; where the system does not tell them apart it is `RES`, and the memory panel says so. What several copies of a process have in common is counted in each.
- **The watts of a Mac**, only with an Intel processor, are those of the whole chip, with the graphics in it, as it counts them itself: the same as Windows gives. Those of an AMD GPU are its own count too, in whole watts. What goes into their supplies is more, and is not told.
- **A paired host sends its busiest processes**, about 60, every 30 seconds. This computer and the hosts read over SSH have the full list, to search and sort.

## Memory, system and temperatures

- **WSL has only a part of the memory of its Windows**, and its figures are of that part. The modules and the model of the computer are shown under the name of its Windows, unless that Windows is one of your hosts and says them itself, or WSL cannot run Windows programs. [A WSL that is read from its own Windows](wsl.md) has nothing of that computer, its GPU neither.
- **In what a Mac's memory is made of**, what an app says can be thrown away is counted once, with the apps. This has not been compared with Activity Monitor on a Mac yet.
- **The model and the modules** are what the maker wrote in the computer, and many wrote nothing. One built from parts has the name of its board. The speed of a module is the one it runs at, with the most it can beside it when that is higher. A Mac with an Intel processor says that a slot is empty, but memory that is soldered looks the same as slots that are full: with none empty, only the modules are told.
- **There are no temperature limits.** The systems do not say what is too hot for each chip, so a temperature is never called high.

## GPU

- **Of several, the first is the one with the most memory of its own**, and on a Mac the first that is not in the processor. On Windows, one that is in the processor is the first only when no other has memory of its own. The overview and the temperature are of that one. If it gives nothing at all, the next one takes its place. It never changes because another works more.
- **Each has its own use and figures**, on the page and in the panel of the GPU. They are never added up nor averaged, but for what they draw, and what one does not give is left out, never taken from another. Of its use, and of the memory of its own, there is what they have been in the time that the graphs cover, and of the rest, what it is now. One in the processor works in the memory of the computer, which it borrows or has a part kept for it: it says how much of that it has, with no graph, unless it is the first. While one is not read, its graphs have a hole. While it is asleep it is at 0%, and how much of its memory is in use is not known: that graph is not there until it wakes, and then it has a hole. When one is unplugged, what was known of it goes with it.

  | Of each GPU but the first | Windows | Linux | Mac with an Intel processor |
  | --- | --- | --- | --- |
  | Which are told | All | NVIDIA and AMD, the processor's own among them | All |
  | Name | Yes | NVIDIA | Yes |
  | Memory | Yes | NVIDIA | AMD |
  | Temperature and watts | NVIDIA, not on laptops | NVIDIA. Of an AMD one, only the temperature | AMD. Of the one in the processor, only the temperature |
  | Said to be asleep | No, it is at 0% | Yes | When macOS has turned it off |

- **The watts in all are those of the processor and of every GPU that says its own**, in the overview, on the page and in the panel, which tells how much each one draws. What the graphics in the processor draw is never added, because the processor's watts have it already. While a GPU that says its watts is asleep or gives no answer there are only the processor's, and no total: it would look as if less were used. Nor is there one of the time before a host said those of all its GPUs. One with an earlier version says only those of the first, and not that it has more.
- **Whose the memory is**, on Windows, is told by what the driver of each GPU says, as Windows writes it in the registry. One that is not in the processor has its own, however little. For one in the processor, 1 GB or more is a part of the computer's that is kept for it; with less, it is told with what it may borrow too. Where the registry does not say it, or makes no sense, one with 1 GB or more is taken as not in the processor, and one with less as in it.
- **Two of the same name** have a number, by the order they are told in. It is not the one that the system gives them.
- **In WSL** there are only those of NVIDIA: the others of its Windows are not seen from there.
- **On a Mac with two GPUs that are not in the processor**, each has the temperature that it says itself, or none: its sensors do not say which one they are of.
- **The memory of an AMD GPU on a Mac** has no figure for all there is. It is the whole number of GB that what is in use, what is free and what waits to be used again come just short of. On some Macs they come to more than the card has: then not all that is in use is in there, and nothing of it is told.
- **One that is asleep is left alone.** Asking a laptop's second GPU for its figures would wake it and use its battery. It is at 0% while it sleeps, and so is one that a Mac has turned off. Reading the processor's own graphics does not wake it. On Linux, one that is not the first and may go to sleep is read every half a minute at most, for it to be able to. There are two exceptions, which are read every 5 seconds while the panel shows that host, or every 10 if it is drawn that seldom: those of AMD in a host over SSH, and those of NVIDIA when the first one is of NVIDIA too, because asking for one asks for all. For the same reason, while one of several NVIDIA GPUs sleeps the others are not read. Whether reading one that is on keeps a Mac from turning it off is not known, so on battery it is read every half a minute and no more. WSL cannot tell whether it is asleep, so on battery it gives no GPU.
- **Intel GPUs on Linux** give no load without administrator rights, so they are not shown.

## Battery

- **Its watts are those that go into it or out of it.** On battery, that is what the whole laptop uses, with its screen. Plugged in, it is only what the battery takes: what the charger gives to the rest is not known. With a charger that gives too little, the battery is in use too, and it says so. One that is full and plugged in is at 0 W, which is a reading too: a battery that does not say its watts has no graph of them. The power of the processor and the GPUs is of those alone.
- **Its health** is what it holds when it is full, out of what it held when it was new. Many do not count how many times they have been charged. What cannot be right is left out, such as watts that never change.
- **How long it takes to be full** is what is missing at the rate it charges now, but on a Mac, which works it out by itself. It charges more slowly near the end, so from 80% on it says "about", and it can be more.
- **In WSL and in other virtual machines** the battery is made up: it has the charge of the real one and the time that is left, but neither its watts nor its health.
- **Two batteries** of a laptop are told as one. That of a mouse or a headset is not told. A UPS connected by USB is counted by Windows with the computer's own battery, so then there are neither watts nor health. On Linux a UPS is not told.

## Disks

- **A disk is nearly full with less than 10% of it free, and less than 25 GB too.** It is red from then on, and there is an alert, once each time: the next one only comes after it has had half as much again as that free. A GB is 1,000 MB, as disks are sold.
- **Some are never judged, because they are full by design or too little is known of them.** How much room they have is told all the same:
  - one that cannot be written to, or of less than 1 GB
  - on a Mac, all but the one it starts from, as those of Time Machine
  - on Linux, those that the desktop mounts as you plug them in, and in a WSL all but its own
  - on Windows, any other drive of less than 32 GB, where makers leave the recovery. One connected by USB looks the same as one inside, and is judged
  - the other disks of a host that does not say which system it has, and its own if that was read more than 3 minutes ago
- **The disk of a WSL is a file on one of its Windows**, so much room in it says nothing: with that Windows among your hosts, it tells how much it has used. When it is nearly full it is told as any other, because soon nothing can be written in it. That of its Windows is another disk, with an alert of its own.
- **On a Mac, what macOS could throw away is not counted as free**, as in `df`. Finder counts it, so it can say that there is more.

## Network

What it moves each day is in its panel: today, yesterday, the last 7 and 30 days, and a bar for each day. It is what the adapter in use counts. With a VPN that is its own adapter or the one under it, as the system says, and never both.

- **Each computer counts its own**, by its own calendar. A host over SSH is counted from this computer, by its calendar and only while it is read, also when it is paired.
- **When in doubt it counts less, and never more.** What was moved while Orca was closed is counted only when it is known to be of today. Up to a minute can be missed when another adapter takes its place, or ten on Windows if both were connected already, and up to five when the computer is cut off.
- **A day that was not counted has no bar and no figure**, and a total says how many days it has: "2 of 30 days".
- **If you travel**, a day that is over stays as it was. The next ones are of the new time zone, at the latest once Orca has started again.

## Hosts with Fleet Monitor

Fleet Monitor 1.6.1 does not tell User and System, nor how fast the processor goes, nor what the computer and its memory are, nor the watts and the health of a battery, nor what the network moves each day. And it counts some figures another way:

- **On Linux**, the CPU leaves out software interrupts, so with a lot of network traffic it says less, and the memory of a process is `RES`.
- **On a Mac**, the memory that can be thrown away is counted with the cached files as well, so it says that less is free.

## What has been tried, and what has not

- **On real computers: only Windows and WSL 2**, on four of them, **and one Mac with an Intel processor**. Of those with Windows, one is a laptop, whose battery has been read charging and in use, with the same watts and health that Windows itself says. Another has an NVIDIA GPU beside its processor's own graphics, and both have been read. How fast its processor goes is what Windows' own counter says, at rest and at its limit, and its WSL says the same. A third has Windows on an ARM processor, where FleetStats works, but its figures have not been checked one by one. On the Mac it works too. There, the scripts that read the name, the use, the memory, the temperature and the watts of its AMD GPU, its memory modules, its temperatures and the watts of its processor have given what they should. Its other figures have not been checked. Over SSH, only WSL 2 has been read, from Windows and from Linux, and through it the Windows with an NVIDIA GPU, whose figures were the ones it says itself. From its own Windows, only the Ubuntu of two of them, and that of one has been compared with what the same readers say inside it.
- **On GitHub's machines only: Macs with an Apple chip, and Linux without WSL, on ARM too.** They run the code that reads a computer with every change, but for those Macs, which do before a version is published if GitHub has one to give. The ones with Linux and macOS read themselves over SSH too, and so does a container with BusyBox. They are virtual: they have no battery, and hardly any has a GPU or a sensor.
- **With invented data only:**
  - the battery of a Mac or of a laptop with Linux, two batteries, a UPS, and a charger that gives too little
  - AMD GPUs on Linux, and laptops with two GPUs, but for the AMD one of that Mac
  - the base speed of the processor on Linux without WSL, how fast one with two kinds of core goes, and a Windows that does not count that
  - more than two GPUs, two that are the same, two that say their watts, and one that is unplugged
  - the model and the memory modules of a computer with Linux or a Mac with an Apple chip, but for what WSL asks of its Windows
  - of a Mac with an Intel processor, a GPU that macOS has turned off, and slots that are empty
  - over SSH, a login in a browser and a security key
  - a disk that is nearly full, and its alert
  - more than three hosts

So nobody has seen yet how FleetStats reads a real Mac with an Apple chip or a computer with only Linux. Most of that code comes from Fleet Monitor, whose author measured it on Macs with an M1 Max and an M2 Max and on a Windows 11 desktop.
