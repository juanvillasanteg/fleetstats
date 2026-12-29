// Whether there is an alert when a disk is nearly full: a setting that the panel writes and the worker reads. Orca keeps it
// with the others of the plugin, but the manifest does not have it: with a new one there, Orca holds an update until the
// person approves it on each host. It is not with the others because what these need brings in every language.
export const DISK_ALERTS = 'diskAlerts'
/** They are on unless the person has turned them off, also when Orca does not say. */
export const areDiskAlertsOn = (value: unknown): boolean => value !== false
