// The slice of Node's Buffer the shared modules use: base64 / hex / utf8 conversion.
const enc = new TextEncoder();
const dec = new TextDecoder();

export class Buffer extends Uint8Array {
  static from(v, encoding) {
    if (typeof v === 'string') {
      if (encoding === 'base64') {
        const bin = atob(v.replace(/[^A-Za-z0-9+/=]/g, ''));
        const b = new Buffer(bin.length);
        for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
        return b;
      }
      if (encoding === 'hex') {
        const b = new Buffer(v.length >> 1);
        for (let i = 0; i < b.length; i++) b[i] = parseInt(v.substr(i * 2, 2), 16);
        return b;
      }
      const u = enc.encode(v);
      const b = new Buffer(u.length);
      b.set(u);
      return b;
    }
    const u = v instanceof ArrayBuffer ? new Uint8Array(v) : Uint8Array.from(v);
    const b = new Buffer(u.length);
    b.set(u);
    return b;
  }
  static isBuffer(v) {
    return v instanceof Buffer;
  }
  static concat(list) {
    const b = new Buffer(list.reduce((n, x) => n + x.length, 0));
    let o = 0;
    for (const x of list) {
      b.set(x, o);
      o += x.length;
    }
    return b;
  }
  toString(encoding) {
    if (encoding === 'base64') {
      let s = '';
      for (let i = 0; i < this.length; i += 0x8000) s += String.fromCharCode(...this.subarray(i, i + 0x8000));
      return btoa(s);
    }
    if (encoding === 'hex') return [...this].map((x) => x.toString(16).padStart(2, '0')).join('');
    return dec.decode(this);
  }
}
export default { Buffer };
