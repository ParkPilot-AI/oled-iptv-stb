// node:child_process: there are no other programs to run on Android.
const no = () => {
  throw new Error('Not available on Android');
};
export const spawn = no;
export const execFile = (cmd, args, opts, cb) => (typeof opts === 'function' ? opts : cb)?.(new Error('Not available on Android'));
export const execFileSync = no;
export default { spawn, execFile, execFileSync };
