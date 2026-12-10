import type { ConversationMenu } from "../chief/use-conversation-menu";

/** What the home conversation tells the drawer: the Chief of Staff, its specialists, the switcher. */
export type DrawerHome = {
  chief: { id: string; name: string } | null;
  specialists: boolean;
  menu: ConversationMenu;
};

let open = false;
// Becomes true the first time the drawer opens or a swipe starts, so it is built only when needed.
let engaged = false;
let home: DrawerHome | null = null;
let owner: symbol | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

export function subscribeDrawer(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function drawerOpen(): boolean {
  return open;
}

export function drawerEngaged(): boolean {
  return engaged;
}

export function drawerHome(): DrawerHome | null {
  return home;
}

export function setDrawerOpen(next: boolean): void {
  if (open === next || (next && !home)) return;
  open = next;
  if (next) engaged = true;
  notify();
}

export function openDrawer(): void {
  setDrawerOpen(true);
}

export function closeDrawer(): void {
  setDrawerOpen(false);
}

/** A swipe from the edge has started: build the drawer so it slides in with content. */
export function engageDrawer(): void {
  if (engaged || !home) return;
  engaged = true;
  notify();
}

/** Update the drawer as its conversation loads, keeping it open for the same conversation. */
export function publishDrawerHome(nextOwner: symbol, next: DrawerHome): void {
  if (owner !== nextOwner) {
    open = false;
    engaged = false;
    owner = nextOwner;
  }
  home = next;
  notify();
}

export function clearDrawerHome(previousOwner: symbol): void {
  if (owner !== previousOwner) return;
  owner = null;
  home = null;
  open = false;
  engaged = false;
  notify();
}
