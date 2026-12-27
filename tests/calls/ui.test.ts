import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Vue from 'vue';
import { readFileSync } from 'node:fs';
import { compileScript, parse } from '@vue/compiler-sfc';
import ts from 'typescript';
import * as presentation from '../../src/components/calls/presentation';

let calls: any;
const activeChains = [{ id: 'link', senderId: 'me', receiver: { username: 'Peer' } }];
let confirmed: (() => unknown) | undefined;
const dialog = vi.fn(() => ({ onOk: (cb: () => unknown) => { confirmed = cb; } }));
function component(file: string): Vue.Component {
  const { descriptor } = parse(readFileSync(new URL('../../src/' + file, import.meta.url), 'utf8'));
  const compiled = compileScript(descriptor, { id: 'call-ui-test', inlineTemplate: true });
  const code = ts.transpileModule(compiled.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports: { default?: Vue.Component } = {};
  new Function('require', 'exports', code)((id: string) => {
    if (id === 'vue') return Vue;
    if (id === 'quasar') return { useQuasar: () => ({ dialog, notify: vi.fn() }) };
    if (id === 'src/stores/calls') return { useCallsStore: () => calls };
    if (id === 'src/stores/auth') return { useAuthStore: () => ({ user: { id: 'me' } }) };
    if (id === 'src/stores/links') return { useLinksStore: () => ({ links: activeChains, activeChains }) };
    if (id === 'src/components/calls/presentation') return presentation;
    if (id.startsWith('src/components/calls/')) return { default: component(id.slice(4)) };
    throw new Error(`Unexpected import ${id}`);
  }, exports);
  return exports.default!;
}
type Node = { type: string; props: Record<string, any>; text: string; children: Node[]; parent: Node | null };
const node = (type: string, text = ''): Node => ({ type, props: {}, text, children: [], parent: null });
const renderer = Vue.createRenderer<Node, Node>({
  createElement: node, createText: (text) => node('#text', text), createComment: () => node('#comment'),
  setText: (n, text) => { n.text = text; }, setElementText: (n, text) => { n.text = text; },
  parentNode: n => n.parent, nextSibling: n => n.parent?.children[n.parent.children.indexOf(n) + 1] ?? null,
  patchProp: (n, key, _old, value) => { n.props[key] = value; },
  insert: (n, parent) => { n.parent = parent; parent.children.push(n); },
  remove: n => { if (n.parent) n.parent.children = n.parent.children.filter(x => x !== n); },
});
const unmounts: Array<() => void> = [];
function mountWithProps(file: string, props: Record<string, unknown>) {
  const root = node('root'); const app = renderer.createApp(Vue.defineComponent({ render: () => Vue.h(component(file), props) }));
  app.directive('close-popup', {});
  for (const name of ['QPage', 'QBtn', 'QIcon', 'QList', 'QItem', 'QItemSection', 'QItemLabel', 'QSeparator', 'QSpinner', 'QToggle', 'QTooltip', 'QSelect', 'QMenu'])
    app.component(name, Vue.defineComponent({ setup: (_, { attrs, slots }) => () => Vue.h(name, attrs, slots.default?.()) }));
  app.mount(root); unmounts.push(() => app.unmount()); return root;
}
function mount(file: string) {
  const root = node('root'); const app = renderer.createApp(component(file));
  app.directive('close-popup', {});
  for (const name of ['QPage', 'QBtn', 'QIcon', 'QList', 'QItem', 'QItemSection', 'QItemLabel', 'QSeparator', 'QSpinner', 'QToggle', 'QTooltip', 'QSelect', 'QMenu'])
    app.component(name, Vue.defineComponent({ setup: (_, { attrs, slots }) => () => Vue.h(name, attrs, slots.default?.()) }));
  app.mount(root); unmounts.push(() => app.unmount()); return root;
}
const find = (root: Node, predicate: (n: Node) => boolean): Node[] => [ ...(predicate(root) ? [root] : []), ...root.children.flatMap(n => find(n, predicate)) ];
const text = (root: Node): string => root.text + root.children.map(text).join(' ');
function setup(overrides: Record<string, any> = {}) {
  calls = Vue.reactive({ state: { phase: 'IDLE' }, busy: false, call: null, error: null, minimized: false, android: false, enabled: true, supported: true, ready: false, canCall: true, clearHistory: vi.fn(async () => {}), ...overrides });
}
afterEach(() => { unmounts.splice(0).forEach(f => f()); confirmed = undefined; vi.clearAllMocks(); });

describe('call UI regressions', () => {
  it('counts a call the other side gave up on as missed, but not one answered or declined here', () => {
    const call = (extra: object) => ({ callerId: 'peer', answeredAt: null, endReason: null, ...extra }) as never;
    expect(presentation.isMissedCall(call({ state: 'MISSED' }), 'me')).toBe(true);
    expect(presentation.isMissedCall(call({ state: 'CANCELLED', endReason: 'cancelled' }), 'me')).toBe(true);
    expect(presentation.isMissedCall(call({ state: 'DECLINED', endReason: 'declined' }), 'me')).toBe(false);
    expect(presentation.isMissedCall(call({ state: 'ENDED', answeredAt: '2026-12-21T01:00:00Z' }), 'me')).toBe(false);
    expect(presentation.isMissedCall(call({ state: 'MISSED', callerId: 'me' }), 'me')).toBe(false);
  });
  it('labels outgoing calls by how they ended', () => {
    const label = (endReason: string) => text(mountWithProps('components/calls/ChatCallRow.vue', {
      call: { id: 'c', linkId: 'link', callerId: 'me', state: 'ENDED', endReason, createdAt: new Date().toISOString() }, time: '01:00', callable: true,
    }));
    expect(label('timeout')).toContain('No answer');
    expect(label('failed')).toContain('Could not connect');
  });
  it('routes ringtone, vibration and microphone choices through store actions', () => {
    setup({ ringtone: 'system', vibrate: true, microphones: [], micDeviceId: '', setRingtone: vi.fn(), setVibrate: vi.fn(), setMicrophone: vi.fn(), loadMicrophones: vi.fn() });
    const root = mount('components/calls/CallSettings.vue');
    find(root, n => n.props['aria-label'] === 'Call ringtone')[0]!.props['onUpdate:modelValue']('silent');
    find(root, n => n.props['aria-label'] === 'Vibrate for calls')[0]!.props['onUpdate:modelValue'](false);
    find(root, n => n.props['aria-label'] === 'Call microphone')[0]!.props['onUpdate:modelValue']('mic');
    expect(calls.setRingtone).toHaveBeenCalledWith('silent');
    expect(calls.setVibrate).toHaveBeenCalledWith(false);
    expect(calls.setMicrophone).toHaveBeenCalledWith('mic');
  });
  it('honors silent mode, live ringtone changes and vibration cleanup', async () => {
    const play = vi.fn(async () => {}), pause = vi.fn(), vibrate = vi.fn();
    vi.stubGlobal('Audio', class { play = play; pause = pause; removeAttribute = vi.fn(); });
    vi.stubGlobal('navigator', { vibrate });
    setup({ state: { phase: 'RINGING' }, busy: true, ringtone: 'silent', vibrate: true });
    mount('components/calls/CallOverlay.vue');
    expect(play).not.toHaveBeenCalled();
    expect(vibrate).toHaveBeenCalledWith([500, 300, 500]);
    calls.ringtone = 'system'; await Vue.nextTick();
    expect(play).toHaveBeenCalledTimes(1);
    calls.state.phase = 'ENDED'; calls.busy = false; await Vue.nextTick();
    expect(pause).toHaveBeenCalledTimes(1);
    expect(vibrate).toHaveBeenLastCalledWith(0);
    vi.unstubAllGlobals();
  });
  it('renders human-readable end reasons instead of protocol tokens', () => {
    setup({ state: { phase: 'ENDED', reason: 'max-duration', role: 'callee' } });
    const root = mount('components/calls/CallOverlay.vue');
    expect(text(root)).toContain('Call ended');
    expect(text(root)).not.toContain('max duration');
  });
  it('hides the in-app call overlay CSS when the native call window is active', () => {
    const css = readFileSync(new URL('../../src/components/calls/CallOverlay.vue', import.meta.url), 'utf8');
    expect(css.indexOf('.call-overlay.call-overlay--hidden')).toBeGreaterThan(
      css.indexOf('.call-overlay:not(.call-overlay--mini)'),
    );
  });
  it('draws the overlay and the desktop window with the same call screen', () => {
    for (const file of ['components/calls/CallOverlay.vue', 'pages/CallWindowPage.vue'])
      expect(readFileSync(new URL('../../src/' + file, import.meta.url), 'utf8')).toContain(
        '<CallPanel',
      );
  });
  it('styles call surfaces with appearance tokens and passes only validated appearance', () => {
    const read = (file: string) =>
      readFileSync(new URL('../../src/' + file, import.meta.url), 'utf8');
    for (const file of [
      'components/calls/CallPanel.vue',
      'components/calls/CallOverlay.vue',
      'components/calls/CallSettings.vue',
      'components/calls/ChatCallRow.vue',
      'pages/CallWindowPage.vue',
    ]) {
      const source = read(file);
      expect(source, file).toContain('var(--m-radius-');
      expect(source, file).not.toMatch(/border-radius:\s*0(?:px)?\b/);
    }
    const host = read('composables/useDesktopCallWindow.ts');
    expect(host).toContain('appearance: theme.appearance');
    expect(host).not.toContain('prefs:');
    const win = read('pages/CallWindowPage.vue');
    expect(win).toContain('applyAppearance(next.appearance)');
    expect(win).toContain('var(--m-radius-panel)');
  });
  it('lets a shrunken window answer or decline', () => {
    const view = presentation.callSnapshot({ state: { phase: 'RINGING' }, call: null, error: null, stats: null } as never, [], 'me');
    const root = mountWithProps('components/calls/CallPanel.vue', { view, compact: true });
    expect(find(root, n => ['Accept call', 'Decline call'].includes(n.props['aria-label']))).toHaveLength(2);
  });
  it('does not turn a history fetch error into a global voice dialog', () => {
    setup({ error: 'Could not load call history.' });
    const root = mount('components/calls/CallOverlay.vue');
    expect(find(root, n => n.props.role === 'dialog')).toHaveLength(0);
  });
  it('never hides incoming answer controls behind a minimized previous call', () => {
    setup({ state: { phase: 'RINGING' }, busy: true, minimized: true });
    const root = mount('components/calls/CallOverlay.vue');
    expect(find(root, n => n.props['aria-label'] === 'Accept call')).toHaveLength(1);
    expect(find(root, n => n.props['aria-label'] === 'Minimize call')).toHaveLength(0);
  });
  it('keeps mute unavailable until media is connecting or active', () => {
    setup({ state: { phase: 'DIALING' }, busy: true });
    const root = mount('components/calls/CallOverlay.vue');
    expect(find(root, n => n.props['aria-label'] === 'Mute')[0]?.props.disabled).toBe(true);
  });
  it('requires confirmation and blocks duplicate history mutations until settled', async () => {
    let finish!: () => void;
    setup({ clearHistory: vi.fn(() => new Promise<void>(resolve => { finish = resolve; })) });
    const root = mount('components/calls/CallSettings.vue');
    const clearLog = () => find(root, n => n.type === 'button' && text(n).includes('clear'))[0]!;
    const button = clearLog();
    button.props.onClick(); expect(calls.clearHistory).not.toHaveBeenCalled();
    confirmed!(); await Vue.nextTick();
    expect(calls.clearHistory).toHaveBeenCalledTimes(1);
    expect(clearLog().props.disabled).toBe(true);
    finish(); await Vue.nextTick();
  });
  it('renders inline chat call rows with direction, duration and a redial action', async () => {
    const callBack = vi.fn(), remove = vi.fn();
    const endedAt = '2026-12-21T01:02:42Z';
    const missed = {
      id: 'call-missed', linkId: 'link', callerId: 'peer', calleeId: 'me', state: 'MISSED',
      endReason: 'timeout', createdAt: '2026-12-21T01:00:00Z', endedAt: '2026-12-21T01:00:00Z',
      answeredAt: null,
    };
    const connected = {
      id: 'call-connected', linkId: 'link', callerId: 'me', calleeId: 'peer', state: 'ENDED',
      endReason: 'normal', createdAt: '2026-12-21T01:02:00Z', answeredAt: '2026-12-21T01:02:00Z', endedAt,
    };
    const root = mountWithProps('components/calls/ChatCallRow.vue', {
      call: missed, time: '01:00', callable: true, disabled: false, onCallBack: callBack, onRemove: remove,
    });
    expect(text(root)).toContain('Missed voice call');
    expect(find(root, n => n.type === 'button' && String(n.props.class).includes('is-missed'))).toHaveLength(1);
    await find(root, n => n.type === 'button')[0]!.props.onClick();
    expect(callBack).toHaveBeenCalledTimes(1);
    find(root, n => n.type === 'QItem' && text(n).includes('delete'))[0]!.props.onClick();
    expect(remove).toHaveBeenCalledTimes(1);
    const connectedRoot = mountWithProps('components/calls/ChatCallRow.vue', {
      call: connected, time: '01:02', callable: true, disabled: false,
    });
    expect(text(connectedRoot)).toContain('Outgoing voice call · 0:42');
    const disabledRoot = mountWithProps('components/calls/ChatCallRow.vue', {
      call: missed, time: '01:00', callable: false, disabled: false,
    });
    expect(find(disabledRoot, n => n.type === 'button')[0]?.props.disabled).toBe(true);
  });
});
