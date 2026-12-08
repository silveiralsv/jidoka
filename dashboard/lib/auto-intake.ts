// Whether auto intake may be switched on for an account: a Linear or a Shortcut token, and a repo of its own settings
// (the watch plans on the first one). Pure, so the Settings form (a client component) can import it.
export const canAutoIntake = (a: { linear: { set: boolean }; shortcut: { set: boolean }; saved: string[] }) => (a.linear.set || a.shortcut.set) && a.saved.length > 0;
