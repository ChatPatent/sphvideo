/* 「重置密码」邮箱门：必须先输入授权邮箱，匹配后才允许触发后台发送重置链接。
   - 页面与源码都不出现邮箱明文，只保存 SHA-256 校验值；
   - 不匹配只给中性提示，不产生任何请求（避免任何人点击都往邮箱塞信）；
   - 60 秒冷却，防止正确邮箱被反复提交刷信。 */
(function () {
  'use strict';
  var HASH = '9cef9200d921477c2828efa9f09ab96b5af95abd68be6e66047cb60d5cb92026';
  var COOL_KEY = 'sph_reset_last';
  var COOL_MS = 60000;

  function hex(buf) {
    return Array.from(new Uint8Array(buf)).map(function (x) {
      return ('0' + x.toString(16)).slice(-2);
    }).join('');
  }
  function match(v) {
    if (!window.crypto || !crypto.subtle || !window.TextEncoder) return Promise.resolve(false);
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(v.trim().toLowerCase()))
      .then(function (b) { return hex(b) === HASH; })
      .catch(function () { return false; });
  }
  function cooldown() {
    try {
      var t = parseInt(localStorage.getItem(COOL_KEY) || '0', 10);
      return t && Date.now() - t < COOL_MS;
    } catch (e) { return false; }
  }
  function mark() {
    try { localStorage.setItem(COOL_KEY, String(Date.now())); } catch (e) {}
  }

  function dialog(onSubmit, onDone) {
    var ov = document.createElement('div');
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    ov.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(12,18,26,.58);' +
      'display:flex;align-items:center;justify-content:center;padding:20px;';
    var card = document.createElement('div');
    card.style.cssText = 'width:100%;max-width:370px;background:#fff;color:#1b1f24;' +
      'border-radius:16px;padding:26px 24px 20px;box-shadow:0 12px 40px rgba(0,0,0,.28);' +
      'font-family:system-ui,-apple-system,"Microsoft YaHei",sans-serif;';
    card.innerHTML =
      '<h2 style="margin:0 0 8px;font-size:18px;">重置访问密码</h2>' +
      '<p style="margin:0 0 18px;font-size:12.5px;line-height:1.7;color:#5b6472;">' +
      '请输入授权邮箱地址。只有与授权邮箱匹配时，系统才会发送重置链接；不匹配不会发送任何邮件。</p>' +
      '<input id="sph-rm-mail" type="email" autocomplete="off" spellcheck="false" ' +
      'placeholder="请输入邮箱地址" style="width:100%;padding:11px 13px;font-size:14px;' +
      'border:1px solid #d9e0e8;border-radius:10px;outline:none;box-sizing:border-box;" />' +
      '<p id="sph-rm-msg" style="min-height:18px;margin:9px 0 12px;font-size:12px;color:#b3261e;"></p>' +
      '<div style="display:flex;gap:10px;">' +
      '<button id="sph-rm-cancel" class="btn" style="flex:1;padding:10px;border-radius:10px;' +
      'border:1px solid #d9e0e8;background:#f6f7f9;cursor:pointer;font-size:13px;">取消</button>' +
      '<button id="sph-rm-ok" class="btn primary" style="flex:1;padding:10px;border-radius:10px;' +
      'border:0;background:#0b6f4c;color:#fff;cursor:pointer;font-size:13px;">确认</button></div>';
    ov.appendChild(card);
    document.body.appendChild(ov);
    var input = card.querySelector('#sph-rm-mail');
    var msg = card.querySelector('#sph-rm-msg');
    var closed = false;
    function close() { if (closed) return; closed = true; ov.remove(); }
    function submit() {
      var v = input.value || '';
      if (!v.trim()) { msg.textContent = '请输入邮箱地址。'; return; }
      var ok = card.querySelector('#sph-rm-ok');
      ok.disabled = true; ok.textContent = '校验中…';
      match(v).then(function (hit) {
        ok.disabled = false; ok.textContent = '确认';
        if (hit) { close(); onSubmit(); }
        else { msg.textContent = '邮箱地址不匹配，未发送任何邮件。'; }
      });
    }
    card.querySelector('#sph-rm-ok').addEventListener('click', submit);
    card.querySelector('#sph-rm-cancel').addEventListener('click', close);
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    ov.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') close();
      if (e.key === 'Enter') { e.preventDefault(); submit(); }
    });
    input.focus();
  }

  /* verify(scope, onPass, onMsg) —— onPass 由调用方执行真正的「发链接」动作 */
  window.SPH_RESET_MAIL = function (scope, onPass, onMsg) {
    function say(t, ok) { if (onMsg) onMsg(t, ok); }
    if (cooldown()) { say('重置链接刚刚已发送，请稍后再试。', false); return; }
    dialog(function () {
      mark();
      say('重置链接已发送，请查收邮箱。', true);
      try { onPass(); } catch (e) {}
    }, say);
  };
})();
