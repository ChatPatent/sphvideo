/* 永久媒体源：统一给出「无有效期的播放地址」。
   播放页只认 SPH_MEDIA.url(id)，不再解密分桶签名直链；
   media/auth 用派生密钥的 SHA-256 证明换一枚 HttpOnly 会话 cookie，
   因此视频地址可以永久公开，但没鉴权的人拿到地址也播不了。 */
(function () {
  'use strict';
  var CFG = { base: 'media/', legacy: true, permanentReady: false };
  var bootP = null;

  function hexToBytes(h) {
    var a = new Uint8Array(h.length / 2);
    for (var i = 0; i < a.length; i++) a[i] = parseInt(h.substr(i * 2, 2), 16);
    return a;
  }
  function bytesToHex(b) {
    return Array.from(new Uint8Array(b)).map(function (x) {
      return ('0' + x.toString(16)).slice(-2);
    }).join('');
  }
  function base() {
    var s = String(CFG.base || 'media/');
    if (s.charAt(s.length - 1) !== '/') s += '/';
    return s;
  }
  function keyHex() {
    var h = '';
    try { h = localStorage.getItem('sph_site_ck_v2') || ''; } catch (e) {}
    if (!h) { try { h = localStorage.getItem('sph_vip_ck_v1') || ''; } catch (e) {} }
    if (!h) { try { h = sessionStorage.getItem('sph_site_ck') || ''; } catch (e) {} }
    return h;
  }
  function auth() {
    var h = keyHex();
    if (!h || !window.crypto || !crypto.subtle) return Promise.resolve(false);
    return crypto.subtle.digest('SHA-256', hexToBytes(h)).then(function (buf) {
      return fetch(base() + 'auth', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'p=' + bytesToHex(buf),
        cache: 'no-store'
      });
    }).then(function (r) { return r.ok; }).catch(function () { return false; });
  }
  function boot() {
    if (bootP) return bootP;
    bootP = fetch('data/media.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : {}; })
      .then(function (c) {
        if (c && typeof c === 'object') {
          if (c.base) CFG.base = c.base;
          if (typeof c.legacy === 'boolean') CFG.legacy = c.legacy;
          if (typeof c.permanentReady === 'boolean') CFG.permanentReady = c.permanentReady;
        }
        return auth();
      })
      .catch(function () { return auth(); });
    return bootP;
  }

  window.SPH_MEDIA = {
    boot: boot,
    url: function (id) { return base() + encodeURIComponent(id) + '.mp4'; },
    /* 过渡期才允许回退到带有效期的签名直链；永久源就绪后由守护置 false */
    legacy: function () { return CFG.legacy === true; },
    permanent: function () { return CFG.permanentReady === true; },
    config: function () { return CFG; }
  };
})();
