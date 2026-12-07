// node:http: on Android the native side runs the phone-form web server
// (PhoneServer.kt); electron/phonelogin.js's own server isn't used there.
export const createServer = () => {
  throw new Error('Not available on Android');
};
export default { createServer };
