import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { AppState } from 'react-native';
import { useSyncExternalStore } from 'react';
import { acknowledge, CODE_ALPHABET, decodeSaved, edit, emptyState, mergeRemote, normalizeCode,
  doneOverflow, duplicateItems, findListItem, forgetItem, orderedGroups, planItemMove, insertionPatches, learnedSlot, recordCheck, closeTrip, searchName, reorderShops, STARTER_GROUPS, GROUP_ICONS, validName, type GroupIcon, type Item, type ItemSort, type SavedState, type Shop, type Write } from './model';
import { firebaseConfigured, joinRemote, publishShop, sendWrites, watchShop, stopSharing } from './firebase';

const STORAGE_KEY = 'shoppendo.v1';
export const UNDO_MS = 3000;
let saved = emptyState();
let view = { data: saved, ready: false, error: '', syncing: false, undo: null as { label: string; restore: () => void; startedAt: number } | null };
let undoTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
let saveChain: Promise<void> = Promise.resolve();
let pendingSave: Promise<void> | undefined;
let durable = true;
let syncing: Promise<void> | undefined;
let syncTimer: ReturnType<typeof setTimeout> | undefined;
// Each sync costs Firestore reads and writes, so group edits: send once the user has paused for
// SYNC_QUIET_MS, but never later than SYNC_MAX_MS after the first unsent edit.
export const SYNC_QUIET_MS = 2000;
export const SYNC_MAX_MS = 6000;
let syncDeadline = 0;
let loaded: Promise<void> | undefined;
const watchers = new Map<string, () => void>();
const starting = new Set<string>();
const id = () => Crypto.randomUUID();
const shopId = () => Array.from(Crypto.getRandomBytes(20), n => CODE_ALPHABET[n & 31]).join('');

function notify(update: Partial<typeof view> = {}) {
  // Skip no-op notifications (e.g. repeated syncing/error flags) so subscribed screens don't re-render.
  if (view.data === saved && (Object.keys(update) as (keyof typeof view)[]).every(key => Object.is(view[key], update[key]))) return;
  view = { ...view, ...update, data: saved };
  listeners.forEach(listener => listener());
}

function offerUndo(label: string, restore: () => void) {
  clearTimeout(undoTimer);
  notify({ undo: { label, restore, startedAt: Date.now() } });
  undoTimer = setTimeout(() => notify({ undo: null }), UNDO_MS);
}

export function errorMessage(error: unknown) {
  const code = (error as { code?: string })?.code;
  if (code?.includes('configuration-not-found') || code?.includes('operation-not-allowed') || code?.includes('admin-restricted')) return 'Sharing is not available yet. Your lists are saved on this phone.';
  if (code?.includes('unauthorized-domain') || code?.includes('invalid-api-key')) return 'Sharing is not available in this build yet. Your local lists still work.';
  if (code?.includes('permission-denied')) return 'Sharing access was denied. Your edits are saved on this phone.';
  if (code?.includes('network') || code?.includes('unavailable')) return 'Offline for now. Your edits will sync when you reconnect.';
  return error instanceof Error ? error.message : 'Something went wrong. Your local lists have been kept.';
}

function limitDone(next: SavedState) {
  for (const shop of next.shops) {
    for (const itemId of doneOverflow(shop)) next = edit(next, { id: id(), shopId: shop.id, target: 'items', entityId: itemId, data: { deleted: true, updatedAt: Date.now() } });
  }
  return next;
}

function persist(next: SavedState) {
  next = limitDone(next);
  const outboxChanged = next.outbox !== saved.outbox;
  saved = next;
  notify();
  // Serialize after the UI update instead of blocking the tap, and let edits made while a save
  // is still queued or in flight share a single write of the latest state.
  if (!pendingSave) {
    const queued = saveChain.then(() => { pendingSave = undefined; return AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(saved)); });
    pendingSave = queued;
    saveChain = queued.then(() => { durable = true; }).catch(() => {
      durable = false;
      notify({ error: 'Could not save to this device. Keep the app open and free up some storage, then try again.' });
    });
  }
  const write = pendingSave;
  // Never send a change until its durable local copy exists.
  void write.then(() => {
    // Each new edit restarts the quiet window, but the deadline from the first edit caps it,
    // so continuous edits cannot postpone syncing forever.
    // Remote snapshots and local preferences must not flush pending edits early.
    if (outboxChanged && saved.outbox.length) scheduleSync();
  }).catch(() => {});
  return write;
}

function update(write: Omit<Write, 'id'>) {
  const next = edit(saved, { ...write, id: id() });
  if (next !== saved) void persist(next).catch(() => {});
}

// Apply position patches (from insertionPatches) plus extra fields for the placed item as item writes.
function placeItem(state: SavedState, shopId: string, itemId: string, patches: Record<string, object>, fields: Partial<Item>) {
  let next = edit(state, { id: id(), shopId, target: 'items', entityId: itemId, data: { ...fields, ...patches[itemId] } });
  for (const [entityId, data] of Object.entries(patches)) {
    if (entityId !== itemId) next = edit(next, { id: id(), shopId, target: 'items', entityId, data: { ...data, updatedAt: Date.now() } });
  }
  return next;
}

// Keep the check-off trip that teaches the usual pick-up order (stored on this phone only).
function trackCheck(state: SavedState, shopId: string, item: Item, done: boolean) {
  return recordCheck(state, shopId, { key: searchName(item.name), groupId: item.groupId, at: Date.now(), done });
}

export async function load() {
  loaded ??= (async () => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      const restored = raw ? decodeSaved(raw) : emptyState();
      // A trip left open since the last session has ended if enough time has passed.
      saved = closeTrip(limitDone(restored), Date.now());
      if (saved !== restored) await persist(saved);
      notify({ ready: true, error: '' });
      void flush();
      refreshWatchers();
    } catch (error) {
      notify({ error: errorMessage(error) });
      loaded = undefined;
    }
  })();
  return loaded;
}

function scheduleSync() {
  const now = Date.now();
  if (!syncTimer) syncDeadline = now + SYNC_MAX_MS;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => { syncTimer = undefined; void flush(); }, Math.max(0, Math.min(SYNC_QUIET_MS, syncDeadline - now)));
}

export function flush() {
  clearTimeout(syncTimer);
  syncTimer = undefined;
  if (!firebaseConfigured || !view.ready) return Promise.resolve();
  if (!saved.outbox.length) { refreshWatchers(); return Promise.resolve(); }
  syncing ??= (async () => {
    try {
      while (saved.outbox.length) {
        const firstShop = saved.outbox[0].shopId;
        // All pending edits for one shop become one document write.
        const batch = saved.outbox.filter(w => w.shopId === firstShop);
        await saveChain;
        if (!durable) break;
        notify({ syncing: true });
        await sendWrites(batch, saved.shops.find(shop => shop.id === firstShop));
        // Writes added during the network request must remain in the outbox.
        await persist(acknowledge(saved, batch.map(w => w.id)));
      }
      if (durable) notify({ error: '' });
    } catch (error) {
      notify({ error: errorMessage(error) });
    } finally {
      syncing = undefined;
      notify({ syncing: false });
      refreshWatchers();
    }
  })();
  return syncing;
}

function refreshWatchers() {
  if (!firebaseConfigured) return;
  const shared = saved.shops.filter(s => s.shared);
  for (const [shopId, stop] of watchers) {
    if (!shared.some(s => s.id === shopId)) { stop(); watchers.delete(shopId); }
  }
  for (const shop of shared) {
    if (watchers.has(shop.id) || starting.has(shop.id) || saved.outbox.some(w => w.shopId === shop.id && w.target === 'shop' && w.data.createdAt)) continue;
    starting.add(shop.id);
    void watchShop(shop, (target, data) => {
      let next = mergeRemote(saved, shop.id, target, data);
      // Tidy copies already on the list twice; every phone removes the same ones.
      const current = next.shops.find(s => s.id === shop.id);
      for (const itemId of current ? duplicateItems(current) : []) {
        next = edit(next, { id: id(), shopId: shop.id, target: 'items', entityId: itemId, data: { deleted: true, updatedAt: Date.now() } });
      }
      if (next !== saved) void persist(next).catch(() => {});
    }, error => notify({ error: errorMessage(error) })).then(stop => {
      if (saved.shops.some(s => s.id === shop.id && s.shared)) watchers.set(shop.id, stop);
      else stop();
    }).catch(error => notify({ error: errorMessage(error) })).finally(() => starting.delete(shop.id));
  }
}

export const getShopSnapshot = () => view;

// Stable subscribe function: an inline one makes React resubscribe on every render.
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function useShops() {
  return useSyncExternalStore(subscribe, getShopSnapshot);
}

export const actions = {
  undo() {
    const restore = view.undo?.restore;
    clearTimeout(undoTimer); notify({ undo: null }); restore?.();
  },
  clearError() { notify({ error: '' }); },
  async retry() { await persist(saved); await flush(); refreshWatchers(); },
  addShop(input: string) {
    const now = Date.now();
    const groups = Object.fromEntries(STARTER_GROUPS.map(group => [id(), { ...group, createdAt: now }]));
    const shop: Shop = { id: shopId(), name: validName(input, 80), createdAt: now, shared: false, groupOrder: Object.keys(groups), groups, items: {} };
    void persist({ ...saved, shops: [...saved.shops, shop] }).catch(() => {});
    return shop.id;
  },
  renameShop(shopId: string, name: string) {
    update({ shopId, target: 'shop', entityId: '', data: { name: validName(name, 80) } });
  },
  removeShop(shopId: string) {
    const shop = saved.shops.find(s => s.id === shopId);
    if (!shop) return;
    const index = saved.shops.indexOf(shop);
    const pending = saved.outbox.filter(w => w.shopId === shopId);
    const groupIds = new Set(Object.keys(shop?.groups ?? {}));
    const collapsed = saved.collapsed.filter(id => groupIds.has(id));
    const learned = saved.learning?.[shopId];
    const { [shopId]: _, ...learning } = saved.learning ?? {};
    const { trip, ...rest } = saved;
    void persist({ ...rest, ...(trip && trip.shopId !== shopId ? { trip } : {}), learning,
      shops: saved.shops.filter(s => s.id !== shopId), outbox: saved.outbox.filter(w => w.shopId !== shopId), collapsed: saved.collapsed.filter(id => !groupIds.has(id)) }).catch(() => {});
    refreshWatchers();
    offerUndo(`${shop.name} removed`, () => {
      if (saved.shops.some(s => s.id === shopId)) return;
      const shops = [...saved.shops]; shops.splice(index, 0, shop);
      void persist({ ...saved, shops, outbox: [...saved.outbox, ...pending], collapsed: [...new Set([...saved.collapsed, ...collapsed])],
        ...(learned ? { learning: { ...saved.learning, [shopId]: learned } } : {}) }).catch(() => {});
      refreshWatchers();
    });
  },
  reorderShops(order: string[]) {
    const shops = reorderShops(saved.shops, order);
    if (shops !== saved.shops) void persist({ ...saved, shops }).catch(() => {});
  },
  addGroup(shopId: string, input: string) {
    const shop = saved.shops.find(s => s.id === shopId)!;
    if (orderedGroups(shop).length >= 100) throw new Error('A shop can have up to 100 groups.');
    const groupId = id();
    const name = validName(input, 80);
    update({ shopId, target: 'groups', entityId: groupId, data: { name, icon: 'bag', createdAt: Date.now() } });
    update({ shopId, target: 'shop', entityId: '', data: { groupOrder: [...orderedGroups(saved.shops.find(s => s.id === shopId)!), groupId].filter((v, i, a) => a.indexOf(v) === i) } });
    return groupId;
  },
  editGroup(shopId: string, groupId: string, name: string, icon: GroupIcon) {
    if (!saved.shops.find(s => s.id === shopId)?.groups[groupId] || !GROUP_ICONS.includes(icon)) return;
    update({ shopId, target: 'groups', entityId: groupId, data: { name: validName(name, 80), icon } });
  },
  deleteGroup(shopId: string, groupId: string) {
    const group = saved.shops.find(s => s.id === shopId)?.groups[groupId];
    if (!group || group.deleted) return;
    update({ shopId, target: 'groups', entityId: groupId, data: { deleted: true } });
    offerUndo(`${group.name} deleted`, () => update({ shopId, target: 'groups', entityId: groupId, data: { deleted: false } }));
  },
  reorder(shopId: string, groupOrder: string[]) {
    const shop = saved.shops.find(s => s.id === shopId)!;
    const known = orderedGroups(shop);
    if (groupOrder.length !== known.length || new Set(groupOrder).size !== known.length || groupOrder.some(id => !shop.groups[id])) return;
    update({ shopId, target: 'shop', entityId: '', data: { groupOrder } });
  },
  collapse(groupId: string, collapse?: boolean) {
    const set = new Set(saved.collapsed);
    if (collapse ?? !set.has(groupId)) set.add(groupId); else set.delete(groupId);
    void persist({ ...saved, collapsed: [...set] }).catch(() => {});
  },
  setItemSort(itemSort: ItemSort) {
    if ((saved.itemSort ?? 'group') === itemSort) return;
    void persist({ ...saved, itemSort }).catch(() => {});
  },
  setViewMode(viewMode: 'groups' | 'list') {
    void persist({ ...saved, viewMode }).catch(() => {});
  },
  addItem(shopId: string, groupId: string, input: string) {
    const shop = saved.shops.find(s => s.id === shopId);
    if (!shop?.groups[groupId] || shop.groups[groupId].deleted) throw new Error('This group is no longer available.');
    const now = Date.now();
    const itemId = id();
    const item: Item = { name: validName(input), groupId, done: false, deleted: false, createdAt: now, updatedAt: now };
    // Slot the item where it is usually picked up; unknown items go last.
    const beforeId = learnedSlot(shop, saved.learning?.[shopId], item.name, groupId) ?? null;
    void persist(placeItem(saved, shopId, itemId, insertionPatches(shop, groupId, itemId, item, beforeId), item)).catch(() => {});
    return itemId;
  },
  // Add by name the way the Add item sheet does: an item already on the list is left alone, a done or
  // missing one goes back on the list, anything else is added to groupId.
  quickAdd(shopId: string, name: string, groupId: string): { result: 'duplicate' | 'restored' | 'added'; id: string; name: string; groupId: string } {
    const shop = saved.shops.find(s => s.id === shopId);
    const existing = shop ? findListItem(shop, name) : undefined;
    if (existing && !existing[1].done && !existing[1].missing) return { result: 'duplicate', id: existing[0], name: existing[1].name, groupId: existing[1].groupId };
    if (existing) {
      actions.restoreItem(shopId, existing[0]);
      return { result: 'restored', id: existing[0], name: existing[1].name, groupId: existing[1].groupId };
    }
    const added = actions.addItem(shopId, groupId, name);
    return { result: 'added', id: added, name: name.trim(), groupId };
  },
  moveItem(shopId: string, itemId: string, groupId: string, beforeId: string | null = null, allowCompleted = false) {
    const shop = saved.shops.find(s => s.id === shopId);
    if (!shop) return;
    const patches = planItemMove(shop, itemId, groupId, beforeId, allowCompleted);
    let next = saved;
    for (const [entityId, data] of Object.entries(patches)) {
      next = edit(next, { id: id(), shopId, target: 'items', entityId, data: { ...data, updatedAt: Date.now() } });
    }
    if (next !== saved) void persist(next).catch(() => {});
  },
  toggleItem(shopId: string, itemId: string) {
    const item = saved.shops.find(s => s.id === shopId)?.items[itemId];
    if (!item || item.deleted) return;
    const done = !item.done;
    const next = edit(saved, { id: id(), shopId, target: 'items', entityId: itemId, data: { done, missing: false, updatedAt: Date.now() } });
    void persist(trackCheck(next, shopId, item, done)).catch(() => {});
    return done;
  },
  // Put a done or missing item back on the list, in its learned place when one is known.
  restoreItem(shopId: string, itemId: string) {
    const shop = saved.shops.find(s => s.id === shopId);
    const item = shop?.items[itemId];
    if (!shop || !item || item.deleted) return;
    const fields = { done: false, missing: false, updatedAt: Date.now() };
    const beforeId = learnedSlot(shop, saved.learning?.[shopId], item.name, item.groupId, itemId);
    const patches = beforeId === undefined ? {} : insertionPatches(shop, item.groupId, itemId, item, beforeId);
    void persist(trackCheck(placeItem(saved, shopId, itemId, patches, fields), shopId, item, false)).catch(() => {});
  },
  setItemMissing(shopId: string, itemId: string, missing: boolean) {
    const item = saved.shops.find(s => s.id === shopId)?.items[itemId];
    if (!item || item.deleted) return;
    const next = edit(saved, { id: id(), shopId, target: 'items', entityId: itemId, data: { missing, done: false, updatedAt: Date.now() } });
    // A missing item was not picked up: never learn from it.
    void persist(trackCheck(next, shopId, item, false)).catch(() => {});
  },
  renameItem(shopId: string, itemId: string, input: string) {
    const name = validName(input);
    const item = saved.shops.find(s => s.id === shopId)?.items[itemId];
    // Another phone may have erased the item while it was being edited here.
    if (!item || item.name === name) return;
    update({ shopId, target: 'items', entityId: itemId, data: { name, updatedAt: Date.now() } });
  },
  deleteItem(shopId: string, itemId: string) {
    const item = saved.shops.find(s => s.id === shopId)?.items[itemId];
    if (!item || item.deleted) return;
    update({ shopId, target: 'items', entityId: itemId, data: { deleted: true, updatedAt: Date.now() } });
    offerUndo(`${item.name} deleted`, () => {
      if (!saved.shops.find(s => s.id === shopId)?.items[itemId]) return; // Erased on another phone meanwhile.
      update({ shopId, target: 'items', entityId: itemId, data: { deleted: false, updatedAt: Date.now() } });
    });
  },
  // All items → delete: erase every record of this name from the store (list, Done, Missing and
  // removed copies) and forget its learned place, so it no longer appears anywhere. Undo puts it all back.
  eraseItem(shopId: string, name: string) {
    const shop = saved.shops.find(s => s.id === shopId);
    if (!shop) return;
    const key = searchName(name);
    const erased = Object.entries(shop.items).filter(([, item]) => searchName(item.name) === key);
    if (!erased.length) return;
    const learned = saved.learning?.[shopId];
    let next = saved;
    for (const [entityId] of erased) next = edit(next, { id: id(), shopId, target: 'items', entityId, data: {}, remove: true });
    const forgotten = forgetItem(learned, key);
    if (forgotten !== learned) next = { ...next, learning: { ...next.learning, [shopId]: forgotten! } };
    void persist(next).catch(() => {});
    offerUndo(`${name.trim()} deleted`, () => {
      let restored = saved;
      for (const [entityId, item] of erased) restored = edit(restored, { id: id(), shopId, target: 'items', entityId, data: { ...item, updatedAt: Date.now() } });
      if (learned && forgotten !== learned) restored = { ...restored, learning: { ...restored.learning, [shopId]: learned } };
      if (restored !== saved) void persist(restored).catch(() => {});
    });
  },
  // Empty the list (or just its Missing or Done section): hide those items in live categories without
  // erasing them. Names stay available as suggestions; categories, order and each item's state are kept for undo.
  clearItems(shopId: string, section: 'all' | 'missing' | 'done' = 'all') {
    const shop = saved.shops.find(s => s.id === shopId);
    if (!shop) return;
    const ids = Object.entries(shop.items)
      .filter(([, item]) => !item.deleted && shop.groups[item.groupId] && !shop.groups[item.groupId].deleted
        && (section === 'all' || (section === 'missing' ? item.missing : item.done && !item.missing))).map(([itemId]) => itemId);
    if (!ids.length) return;
    let next = saved;
    for (const entityId of ids) next = edit(next, { id: id(), shopId, target: 'items', entityId, data: { deleted: true, updatedAt: Date.now() } });
    void persist(next).catch(() => {});
    const kind = section === 'all' ? '' : `${section} `;
    offerUndo(`${ids.length} ${kind}${ids.length === 1 ? 'item' : 'items'} removed`, () => {
      const current = saved.shops.find(s => s.id === shopId);
      if (!current) return;
      let restored = saved;
      for (const entityId of ids) {
        if (current.items[entityId]?.deleted) restored = edit(restored, { id: id(), shopId, target: 'items', entityId, data: { deleted: false, updatedAt: Date.now() } });
      }
      if (restored !== saved) void persist(restored).catch(() => {});
    });
  },
  async share(shopId: string) {
    if (!firebaseConfigured) throw new Error('Shop sharing is not connected yet. Your lists still work on this phone.');
    const shop = saved.shops.find(s => s.id === shopId)!;
    if (!shop.shared) {
      const writes: Write[] = [
        { id: id(), shopId, target: 'shop', entityId: '', data: { name: shop.name, groupOrder: shop.groupOrder, createdAt: shop.createdAt } },
        ...Object.entries(shop.groups).map(([entityId, data]): Write => ({ id: id(), shopId, target: 'groups', entityId, data })),
        ...Object.entries(shop.items).map(([entityId, data]): Write => ({ id: id(), shopId, target: 'items', entityId, data })),
      ];
      await persist({ ...saved, shops: saved.shops.map(s => s.id === shopId ? { ...s, shared: true } : s), outbox: [...saved.outbox, ...writes] });
    }
    await flush();
    if (saved.outbox.some(w => w.shopId === shopId)) {
      throw new Error(view.error || 'Connect to the internet to finish sharing this shop. Your list is saved here.');
    }
    await publishShop(saved.shops.find(s => s.id === shopId)!);
    return shopId;
  },
  async stopSharing(shopIdToStop: string) {
    await flush();
    await stopSharing(shopIdToStop);
    const newId = shopId();
    watchers.get(shopIdToStop)?.();
    watchers.delete(shopIdToStop);
    // The local copy gets a new ID: carry its learned pick-up order and open trip over.
    const { [shopIdToStop]: learned, ...learning } = saved.learning ?? {};
    await persist({ ...saved,
      ...(learned ? { learning: { ...learning, [newId]: learned } } : {}),
      ...(saved.trip?.shopId === shopIdToStop ? { trip: { ...saved.trip, shopId: newId } } : {}),
      shops: saved.shops.map(shop => shop.id === shopIdToStop ? { ...shop, id: newId, shared: false } : shop),
      outbox: saved.outbox.filter(write => write.shopId !== shopIdToStop) });
    notify({ error: '' });
    return newId;
  },
  async join(input: string) {
    const code = normalizeCode(input);
    if (!code) throw new Error('Enter the full shop ID, including all five groups of letters and numbers.');
    if (saved.shops.some(s => s.id === code)) return code;
    const shop = await joinRemote(code);
    await persist({ ...saved, shops: [...saved.shops.filter(s => s.id !== code), shop] });
    refreshWatchers();
    return code;
  },
};

// Retry while active; flush the short batching window on app state transitions.
setInterval(() => { if (view.ready && AppState.currentState === 'active') void flush(); }, 15000);
AppState.addEventListener('change', () => {
  // Returning after a long break ends the previous shopping trip and learns from it.
  const closed = view.ready ? closeTrip(saved, Date.now()) : saved;
  if (closed !== saved) void persist(closed).catch(() => {});
  void flush();
});
