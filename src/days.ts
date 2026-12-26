// The days of a calendar by their number: how many there are since the 1st of January of 1970. So one follows
// another whatever they last, and one is the same day for whoever reads it in another time zone.

/** How many days are told of what the network has moved (src/daily-traffic.ts), today among them. */
export const DAYS_TOLD = 30

/** The day it is at `at` where this computer is: one is of 23 hours and another of 25 where the clock changes. */
export const dayOf = (at: number): number => Math.floor((at - new Date(at).getTimezoneOffset() * 60_000) / 86_400_000)
