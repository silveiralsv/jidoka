// When the auto refresh may fire: never over a refresh still running (they would pile up), never in a hidden tab.
export const nextRefresh = ({ pending, hidden }: { pending: boolean; hidden: boolean }): boolean => !pending && !hidden;
