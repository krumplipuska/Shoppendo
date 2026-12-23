import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeSaved, emptyState } from '../src/model.ts';
import { REACT, settle, stubModules } from './stubs.mjs';

test('editing or undoing on an item another phone erased never damages the saved lists', async t => {
  const item = { name: 'Milk', groupId: 'dairy', done: false, deleted: false, createdAt: 1, updatedAt: 1 };
  const shop = { id: 'ABCDEFGHJKLMNPQRSTUV', name: 'Market', createdAt: 1, shared: true, groupOrder: ['dairy'],
    groups: { dairy: { name: 'Dairy', createdAt: 1 } }, items: { milk: item, eggs: { ...item, name: 'Eggs' } } };
  const world = globalThis.staleTest = { raw: JSON.stringify({ ...emptyState(), shops: [shop] }), sends: [] };
  const hook = stubModules('store.ts', {
    react: REACT,
    'expo-crypto': 'export const randomUUID = () => globalThis.crypto.randomUUID();',
    'react-native': "export const AppState = { currentState: 'active', addEventListener() {} };",
    '@react-native-async-storage/async-storage': `export default { getItem: async () => globalThis.staleTest.raw,
      setItem: async (_, raw) => { globalThis.staleTest.raw = raw; } };`,
    './firebase': `export const firebaseConfigured = true; export const publishShop = async () => {}; export const joinRemote = async () => {}; export const stopSharing = async () => {};
      export const sendWrites = async writes => { globalThis.staleTest.sends.push(...writes); };
      export const watchShop = async (_, receive) => { globalThis.staleTest.receive = receive; return () => {}; };`,
  });
  t.after(() => { hook.deregister(); delete globalThis.staleTest; });
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { actions, flush, load } = await import('../src/store.ts');
  await load(); await settle();

  actions.deleteItem(shop.id, 'eggs'); await flush(); await settle();
  const sent = world.sends.length;
  world.receive('shop', { ...shop, items: {} }); await settle(); // The other phone erased both.
  actions.undo();
  actions.renameItem(shop.id, 'milk', 'Oat milk'); await settle(); await flush(); await settle();
  assert.deepEqual(decodeSaved(world.raw).shops[0].items, {}, 'the lists still load and no partial item was stored');
  assert.equal(world.sends.length, sent, 'nothing about the erased items is sent');

  const kept = actions.addItem(shop.id, 'dairy', 'Butter'); await settle();
  actions.deleteItem(shop.id, kept); actions.undo(); await settle();
  assert.equal(decodeSaved(world.raw).shops[0].items[kept].deleted, false, 'a normal undo still works');
});
