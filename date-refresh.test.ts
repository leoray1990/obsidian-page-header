import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readSettings } from './config';
import { accelerateDates } from './date-refresh';

function fixture() {
  const log: string[] = [];
  const sibling = { parentNode: null as unknown };
  const parent = {
    removeChild(el: { parentNode: unknown }) { el.parentNode = null; log.push('remove'); },
    insertBefore(el: { parentNode: unknown }, next: unknown) {
      assert.equal(next, sibling);
      el.parentNode = parent;
      log.push('insert');
    },
  };
  sibling.parentNode = parent;
  const flags = { focused:false, dates:true, enabled:true };
  const list = { isConnected:true, parentNode:parent, nextSibling:sibling,
    ownerDocument:{ activeElement:null }, contains:()=>flags.focused, querySelector:()=>flags.dates };
  class View {
    file = {};
    metadataEditor = { propertyListEl:list as unknown as HTMLElement };
    loadFrontmatter(value: string) {
      log.push(value);
      if (value === 'bad') throw Error('bad');
      return this.file;
    }
  }
  const view = new View();
  const reset = accelerateDates(view,()=>flags.enabled);
  return {log, view, reset, flags, list, parent};
}

test('enabled by default and an explicit opt-out survives saving', () => {
  assert.ok(readSettings(null).fastDateSwitch);
  assert.equal(readSettings(readSettings({ fastDateSwitch:false })).fastDateSwitch, false);
});

test('only a file switch with existing date fields detaches the original list', () => {
  const {log, view, flags} = fixture();
  view.loadFrontmatter('edit');
  view.file = {};
  assert.equal(view.loadFrontmatter('switch'),view.file);
  view.loadFrontmatter('same file');
  flags.enabled = false;
  view.file = {};
  view.loadFrontmatter('disabled');
  flags.enabled = true;
  flags.dates = false;
  view.file = {};
  view.loadFrontmatter('plain');
  flags.dates = flags.focused = true;
  view.file = {};
  view.loadFrontmatter('focused');
  assert.deepEqual(log,['edit','remove','switch','insert','same file','disabled','plain','focused']);
});

test('errors restore the exact parent and unloading restores the inherited method', () => {
  const {log, view, reset, list, parent} = fixture();
  view.file = {};
  assert.throws(()=>view.loadFrontmatter('bad'),/bad/);
  assert.equal(list.parentNode,parent);
  reset();
  assert.equal(Object.prototype.hasOwnProperty.call(view,'loadFrontmatter'),false);
  view.file = {};
  view.loadFrontmatter('after');
  assert.deepEqual(log,['remove','bad','insert','after']);
});

test('unknown host and subsequent plugin wrappers remain intact', () => {
  accelerateDates({file:null},()=>true)();
  const {view, reset, log} = fixture();
  const wrapper = view.loadFrontmatter.bind(view);
  view.loadFrontmatter = wrapper;
  reset();
  view.file = {};
  view.loadFrontmatter('after');
  assert.equal(view.loadFrontmatter,wrapper);
  assert.deepEqual(log,['after']);
});
