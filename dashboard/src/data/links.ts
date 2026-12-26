// Opening a page in the person's browser. The panel asks for nothing itself: Orca opens it, and may ask the
// person first.

/** The part of the frame's `orca.shell` that is used. It is only in the desktop app. */
export type FrameShell = { openExternal(url: string): Promise<{ opened: boolean; reason?: 'cancelled' | 'consent-unavailable' }> }

/** Opens `url`, only from what the person has just pressed. False when it cannot be opened; that they say no
 *  to Orca is not that. */
export async function openLink(shell: FrameShell | undefined, url: string): Promise<boolean> {
  if (!shell) return false
  try {
    const { opened, reason } = await shell.openExternal(url)
    return opened || reason !== 'consent-unavailable'
  } catch (err) {
    return (err as { code?: string } | null)?.code === 'cancelled'
  }
}
