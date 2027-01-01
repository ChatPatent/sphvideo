/* 公开站访问验证：PBKDF2-SHA256 + AES-256-GCM，口令仅存在于内存中。
   站点上没有任何口令、口令哈希或可比对的字面量。
   输入正确密码后，仅把「派生密钥」保存在用户当前浏览器的本机存储中（非口令、
   不可反推、不上传、不写 URL），此后跨会话直接打开，不再反复要求输入密码。
   验证框默认隐藏，只有本机确无有效密钥时才显示，避免一闪而过的打扰。 */
(function () {
  'use strict';
  var ITER = 210000;
  var CK = null;
  var SS_KEY = 'sph_site_ck';
  var LS_KEY = 'sph_site_ck_v2';

  /* 跨域名选路时的密钥桥：镜像页 URL 的 fragment 里带派生密钥，
     fragment 不会发给服务器；写入本机后立即从地址栏/历史中抹掉。 */
  function bridgeKey() {
    try {
      var m = /^#sph_k=([0-9a-f]{64})$/.exec(location.hash || '');
      if (!m) return;
      localStorage.setItem(LS_KEY, m[1]);
      history.replaceState(null, '', location.pathname + location.search);
    } catch (e) {}
  }
  bridgeKey();

  function hexToBytes(h) {
    var a = new Uint8Array(h.length / 2);
    for (var i = 0; i < a.length; i++) a[i] = parseInt(h.substr(i * 2, 2), 16);
    return a;
  }
  function bytesToHex(b) {
    return Array.from(new Uint8Array(b)).map(function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
  }
  function saveKey(key) {
    try {
      return crypto.subtle.exportKey('raw', key).then(function (buf) {
        var h = bytesToHex(buf);
        try { localStorage.setItem(LS_KEY, h); } catch (e) {}
        try { sessionStorage.setItem(SS_KEY, h); } catch (e) {}
      }).catch(function () {});
    } catch (e) { return Promise.resolve(); }
  }
  function loadKey() {
    try {
      var h = null;
      try { h = localStorage.getItem(LS_KEY); } catch (e) {}
      if (!h) { try { h = sessionStorage.getItem(SS_KEY); } catch (e) {} }
      if (!h) return Promise.resolve(null);
      return crypto.subtle.importKey('raw', hexToBytes(h), 'AES-GCM', false, ['decrypt']);
    } catch (e) { return Promise.resolve(null); }
  }
  function clearKeys() {
    try { localStorage.removeItem(LS_KEY); } catch (e) {}
    try { sessionStorage.removeItem(SS_KEY); } catch (e) {}
  }

  function b64bytes(s) {
    var b = atob(s.replace(/\s/g, '')), a = new Uint8Array(b.length);
    for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
    return a;
  }
  async function derive(pass, salt) {
    var base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass),
      'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: salt, iterations: ITER, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, true, ['decrypt']);
  }
  async function fetchRaw(file) {
    // 静态托管 CDN 默认 max-age=600，追加时间戳破边缘缓存，保证刚推送的目录/脚本立即可见
    var u = String(file || '') + (String(file || '').indexOf('?') >= 0 ? '&' : '?') + 't=' + Date.now();
    var res = await fetch(u, { cache: 'no-store' });
    if (!res.ok) throw new Error('fetch');
    var raw = b64bytes(await res.text());
    return { salt: raw.slice(0, 16), iv: raw.slice(16, 28), ct: raw.slice(28) };
  }
  /* 新数据包明文为 zlib 压缩（首字节 0x78），解密后按需解压；旧包为纯 JSON 自动兼容 */
  async function gunzip(buf) {
    var u8 = new Uint8Array(buf);
    if (u8.length > 1 && u8[0] === 0x78 && typeof DecompressionStream !== 'undefined') {
      try {
        var ds = new DecompressionStream('deflate');
        var stream = new Blob([u8]).stream().pipeThrough(ds);
        var out = await new Response(stream).arrayBuffer();
        return new Uint8Array(out);
      } catch (e) {}
    }
    return u8;
  }
  async function plainJson(key, r) {
    var buf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: r.iv, tagLength: 128 }, key, r.ct);
    var bytes = await gunzip(buf);
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  async function decrypt(pass, file) {
    var r = await fetchRaw(file);
    var key = await derive(pass, r.salt);
    return { key: key, data: await plainJson(key, r) };
  }
  async function decryptWithKey(key, file) {
    var r = await fetchRaw(file);
    return { key: key, data: await plainJson(key, r) };
  }

  /* 直链按视频 id 分 16 桶存放，点播时只取 1 桶（~15KB），不拖慢首页 */
  var LINK_CACHE = {};
  function bucketOf(id) {
    var h = 0, s = String(id);
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return (h % 16).toString(16);
  }
  function getLink(id, force) {
    if (!force && LINK_CACHE[id]) return Promise.resolve(LINK_CACHE[id]);
    if (!CK) return Promise.reject(new Error('locked'));
    var b = bucketOf(id);
    if (force) {
      Object.keys(LINK_CACHE).forEach(function (k) {
        if (bucketOf(k) === b) delete LINK_CACHE[k];
      });
    }
    var f = 'data/links/' + b + '.enc' + (force ? '?t=' + Date.now() : '');
    return fetchRaw(f).then(function (r) {
      return plainJson(CK, r);
    }).then(function (d) {
      var m = (d && d.links) || {};
      Object.keys(m).forEach(function (k) { LINK_CACHE[k] = m[k]; });
      if (LINK_CACHE[id]) return LINK_CACHE[id];
      throw new Error('no link');
    });
  }

  /* 已验证窗口向同源新窗口出借内存密钥 */
  function serveKey() {
    window.addEventListener('message', function (e) {
      if (e.origin !== location.origin) return;
      if (e.data && e.data.t === 'sph_key_req' && CK) {
        try { e.source.postMessage({ t: 'sph_key', k: CK }, e.origin); } catch (err) {}
      }
    });
  }
  function askOpener(cb) {
    if (!window.opener || window.opener === window) return false;
    var h = function (e) {
      if (e.origin !== location.origin || !e.data || e.data.t !== 'sph_key' || !e.data.k) return;
      window.removeEventListener('message', h);
      cb(e.data.k);
    };
    window.addEventListener('message', h);
    try { window.opener.postMessage({ t: 'sph_key_req' }, location.origin); } catch (err) {}
    return true;
  }

  function hideBoot() {
    var b = document.getElementById('sph-boot');
    if (b) b.style.display = 'none';
  }
  function showGate(gateId, msgId, formId, passId, btnId, onSubmit) {
    var gate = document.getElementById(gateId);
    var form = document.getElementById(formId);
    var pass = document.getElementById(passId);
    var btn = document.getElementById(btnId);
    var msg = document.getElementById(msgId);
    gate.style.display = 'flex';
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = pass.value;
      if (!v) return;
      btn.disabled = true; btn.textContent = '验证中…'; msg.textContent = '';
      msg.classList.remove('ok');
      onSubmit(v).then(function () { pass.value = ''; })
        .catch(function () {
          msg.textContent = '验证失败，请重新输入正确的访问密码。';
          msg.classList.remove('ok');
          pass.value = ''; pass.focus();
        }).then(function () { btn.disabled = false; btn.textContent = '验证并进入'; });
    });
    pass.focus();
  }

  /* 「重置密码」：先过邮箱门，只有授权邮箱匹配才导出本机请求，
     由无窗口后台任务把带 token 的重置链接发到邮箱（不匹配则一个字节都不产生）。 */
  function emitReset(scope) {
    try {
      var nonce = '';
      var a = new Uint8Array(8);
      crypto.getRandomValues(a);
      nonce = bytesToHex(a);
      var payload = { scope: scope || 'home', ts: Date.now(), nonce: nonce };
      var blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
      var link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'sph-reset-' + (scope || 'home') + '-' + Date.now() + '.json';
      document.body.appendChild(link); link.click();
      setTimeout(function () { URL.revokeObjectURL(link.href); link.remove(); }, 3000);
    } catch (e) {}
  }
  function requestReset(scope) {
    if (window.SPH_RESET_MAIL) {
      window.SPH_RESET_MAIL(scope || 'home',
        function () { emitReset(scope); },
        function (text, ok) {
          var msg = document.getElementById('gate-msg');
          if (msg) { msg.textContent = text; msg.classList.toggle('ok', !!ok); }
        });
      return;
    }
    emitReset(scope);
  }
  function bindReset(scope) {
    var a = document.getElementById('reset-link');
    if (!a) return;
    a.addEventListener('click', function (e) {
      e.preventDefault();
      requestReset(scope);
    });
  }

  window.SPH_GATE = {
    ITER: ITER,
    decrypt: decrypt,
    decryptWithKey: decryptWithKey,
    verifyWith: function (pass, file) { return decrypt(pass, file); },
    boot: function (opts) {
      var file = opts.file || 'data/list.enc';
      var gateId = opts.gateId || 'gate', appId = opts.appId || 'app';
      var done = false;
      bindReset(opts.scope || 'home');

      // 已验证窗口可主动把内存密钥推给新窗口（不依赖 opener 方向）
      window.addEventListener('message', function (e) {
        if (done || e.origin !== location.origin) return;
        if (e.data && e.data.t === 'sph_key' && e.data.k) {
          decryptWithKey(e.data.k, file).then(unlock).catch(function () {});
        }
      });

      function unlock(result) {
        if (done) return;
        done = true;
        CK = result.key;
        serveKey();
        saveKey(result.key);
        hideBoot();
        var gate = document.getElementById(gateId);
        var app = document.getElementById(appId);
        if (gate) gate.style.display = 'none';
        if (app) { app.hidden = false; app.style.display = ''; }
        try { opts.onUnlock(result.data.items || result.data, result.key); } catch (e) { console.error(e); }
      }
      function show() {
        if (done) return;
        hideBoot();
        showGate(gateId,
          opts.msgId || 'gate-msg', opts.formId || 'gate-form',
          opts.passId || 'pass', opts.btnId || 'gate-btn', function (pass) {
            return decrypt(pass, file).then(unlock);
          });
      }
      loadKey().then(function (k) {
        if (done) return;
        if (k) {
          return decryptWithKey(k, file).then(unlock).catch(function () {
            clearKeys(); show();
          });
        }
        var asked = askOpener(function (key) {
          decryptWithKey(key, file).then(unlock).catch(show);
        });
        if (!asked) show();
        else setTimeout(function () { if (!done) show(); }, 1600);
      });
    },
    forget: function () { clearKeys(); },
    currentKey: function () { return CK; },
    getLink: getLink,
    bucketOf: bucketOf,
    requestReset: requestReset
  };
})();
