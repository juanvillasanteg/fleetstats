// What the status bar item says, which is a setting that the panel has too. It is not with the others because
// what these need brings in every language.
export const STATUS_BAR_SHOWS = ['off', 'local', 'all'] as const
/** Nothing, as there is no item; how busy this computer is; or how many hosts there are. */
export type StatusBarShows = (typeof STATUS_BAR_SHOWS)[number]
/** As the setting has it: this computer unless something else is chosen. */
export const statusBarShows = (value: unknown): StatusBarShows => STATUS_BAR_SHOWS.find((one) => one === value) ?? 'local'
