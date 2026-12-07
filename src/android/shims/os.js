// node:os for the Android build.
export const tmpdir = () => `${window.OnyxNative?.dataDir?.() || '/data'}/tmp`;
export const homedir = () => window.OnyxNative?.dataDir?.() || '/data';
export const platform = () => 'android';
export const EOL = '\n';
export default { tmpdir, homedir, platform, EOL };
