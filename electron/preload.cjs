// Sandboxed preload: exposes a minimal, whitelisted bridge as window.iptv.
const { contextBridge, ipcRenderer } = require('electron');

const INVOKE = new Set([
  'app:info',
  'app:error', // the error log (Settings, System, Diagnostics)
  'app:errors',
  'app:errors-clear',
  'app:quit',
  'app:restart',
  'app:toggleFullscreen',
  'system:update:check',
  'system:update:run',
  'system:reboot',
  'net:status',
  'net:scan',
  'net:connect',
  'net:forget',
  'profiles:list',
  'profiles:save',
  'profiles:delete',
  'profiles:activate',
  'settings:get',
  'settings:update',
  'audio:outputs',
  'system:poweroff',
  'volume:change',
  'discover:lists',
  'adult:show',
  'adult:pin',
  'trailer:get',
  'trailer:play',
  'system:provision:status',
  'system:provision:run',
  'viewers:list',
  'viewers:activate',
  'viewers:save',
  'viewers:pin',
  'viewers:remove',
  'viewers:askOnStart',
  'sync:status',
  'health:check',
  'system:sleep',
  'system:wake',
  'ui:navigate',
  'ui:takeOpen',
  'storage:drives',
  'storage:list',
  'storage:eject',
  'phonelogin:start',
  'phonelogin:stop',
  'bt:status',
  'bt:scan',
  'bt:pair',
  'bt:connect',
  'bt:disconnect',
  'bt:forget',
  'bt:openSystemSettings',
  'discover:recs',
  'discover:details',
  'ai:ask', // Ask ONYX
  'cloudsync:now', // Sync across devices
  'cloudsync:status',
  'cloudsync:start',
  'cloudsync:stop',
  'reminder:osd',
  'reminder:watch',
  'ai:recap', // Catch me up, What is this
  'discover:credits',
  'discover:person',
  'discover:collection',
  'epg:search',
  'epg:status', // TV guide: sources and matching for Settings
  'epg:candidates', // Fix guide for this channel: the picker
  'epg:fix',
  'epg:live', // live now and next from the provider for channels with a gap
  'catchup:play', // watch a past programme again (catch-up channels)
  'ai:blurb', // one line about a programme with no description
  'ask:show',
  'catalog:load',
  'epg:load',
  'epg:nowNext',
  'epg:range',
  'epg:grid',
  'epg:short',
  'vod:info',
  'series:info',
  'cache:clear',
  'art:get',
  'art:testKey',
  'ai:testKey',
  'ai:english',
  'ai:suggest',
  'ai:recommend',
  'art:refreshLogos',
  'doc:get',
  'doc:set',
  'player:play',
  'player:command',
  'player:playlist',
]);
const EVENTS = new Set([
  'catalog:progress',
  'catalog:updated',
  'epg:progress',
  'epg:updated',
  'player:closed',
  'player:state',
  'player:key',
  'system:update:progress',
  'volume:changed',
  'player:window',
  'phonelogin:submit',
  'phonelink:keys', // API keys pasted on a phone (Settings → Library)
  'phonelink:ask', // Ask ONYX typed or dictated on a phone
  'phonelink:sync', // sync code typed on a phone
  'ask:show', // Ask ONYX handed from the player overlay to the menus
  'voice:result', // Android speech recogniser (not sent on desktop; harmless)
  // Android-only (FastZap.kt → overlay), listened for on every platform: must be allowed
  // here or api.on() throws and the overlay goes blank on the box and desktops.
  'osd:reminder', // a programme you set a reminder for is starting
  'reminder:watch',
  'osd:fastzap',
  'osd:digits',
  'sync:status',
  'power:sleeping',
  'storage:changed',
  'remote:key',
  'ui:navigate',
  'ui:open',
  'remote:raw',
  'settings:keys',
]);

contextBridge.exposeInMainWorld('iptv', {
  async invoke(channel, arg) {
    if (!INVOKE.has(channel)) throw new Error(`Blocked channel ${channel}`);
    const res = await ipcRenderer.invoke(channel, arg);
    if (!res.ok) throw new Error(res.error);
    return res.data;
  },
  on(channel, cb) {
    if (!EVENTS.has(channel)) throw new Error(`Blocked event ${channel}`);
    const fn = (_e, data) => cb(data);
    ipcRenderer.on(channel, fn);
    return () => ipcRenderer.removeListener(channel, fn);
  },
});
