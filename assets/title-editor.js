/* 「添加标题」入口：对「标题待补」卡片，验证编辑密码后可改标题。
   - 编辑密码不在页面里，只有 data/edit.enc 密文包；验证靠 AES-GCM 解密成功与否；
   - 提交后当前页立即生效并即时重算分类，同时静默导出一条更新请求，
     由本机无窗口后台任务合并进权威目录、重加密并发布。 */
(function () {
  'use strict';
  var EDIT_KEY = null, curId = null;
  var modal, passBox, editBox, passInput, titleInput, msg, submitBtn;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(text) {
    var el = document.getElementById('toast');
    if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; document.body.appendChild(el); }
    el.textContent = text; el.hidden = false;
    clearTimeout(el._t); el._t = setTimeout(function () { el.hidden = true; }, 8000);
  }
  function rowById(id) {
    var d = window.SPH_VIDEOS || [], r = null;
    d.forEach(function (x) { if (x.id === id) r = x; });
    return r;
  }
  function detectLang(t) {
    var cjk = (t.match(/[\u4e00-\u9fff]/g) || []).length;
    var lat = (t.match(/[A-Za-z]/g) || []).length;
    if (!cjk && lat >= 3) return '英文';
    if (cjk >= 2) return '中文';
    if (lat >= 8) return '英文';
    return '待确认';
  }

  function build() {
    modal = document.createElement('div');
    modal.className = 'te-backdrop';
    modal.innerHTML =
      '<div class="te-card" role="dialog" aria-modal="true" aria-label="添加标题">' +
      '  <div class="te-head"><strong>✎ 添加 / 修改标题</strong><button class="btn ghost" data-te-close>关闭</button></div>' +
      '  <div id="te-pass-box">' +
      '    <p class="te-sub">此操作需要编辑验证。</p>' +
      '    <label for="te-pass">编辑密码</label>' +
      '    <input id="te-pass" type="password" autocomplete="new-password" spellcheck="false" placeholder="请输入编辑密码" />' +
      '    <button class="btn primary" id="te-verify">验证</button>' +
      '  </div>' +
      '  <div id="te-edit-box" hidden>' +
      '    <p class="te-sub" id="te-old"></p>' +
      '    <label for="te-title">视频标题</label>' +
      '    <input id="te-title" type="text" maxlength="90" spellcheck="false" placeholder="输入新的中文或英文标题" />' +
      '    <p class="te-hint">提交后本页立即更新，系统后台会在下一次同步时重算视频分类并全站生效。</p>' +
      '    <button class="btn primary" id="te-submit">提交标题</button>' +
      '    <button class="btn ghost" data-te-exit>退出编辑</button>' +
      '  </div>' +
      '  <p class="te-msg" id="te-msg"></p>' +
      '</div>';
    document.body.appendChild(modal);
    passBox = modal.querySelector('#te-pass-box');
    editBox = modal.querySelector('#te-edit-box');
    passInput = modal.querySelector('#te-pass');
    titleInput = modal.querySelector('#te-title');
    msg = modal.querySelector('#te-msg');
    submitBtn = modal.querySelector('#te-submit');

    modal.addEventListener('click', function (e) {
      if (e.target === modal || e.target.hasAttribute('data-te-close')) close();
      if (e.target.hasAttribute('data-te-exit')) {
        EDIT_KEY = null;
        editBox.hidden = true; passBox.hidden = false;
        passInput.value = ''; msg.textContent = '';
        passInput.focus();
      }
    });
    modal.querySelector('#te-verify').addEventListener('click', verify);
    passInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); verify(); } });
    submitBtn.addEventListener('click', submit);
    titleInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  }

  function open(id) {
    curId = id;
    var v = rowById(id);
    if (!v) return;
    if (!modal) build();
    modal.hidden = false;
    modal.style.display = 'flex';
    msg.textContent = '';
    if (EDIT_KEY) {
      passBox.hidden = true; editBox.hidden = false;
    } else {
      passBox.hidden = false; editBox.hidden = true;
      passInput.value = ''; passInput.focus();
    }
    modal.querySelector('#te-old').textContent = '当前：' + v.title;
    titleInput.value = '';
    titleInput.placeholder = '输入新标题（当前：' + v.title + '）';
  }

  function close() {
    if (!modal) return;
    modal.style.display = 'none';
    modal.hidden = true;
  }

  function verify() {
    var pass = passInput.value;
    if (!pass) return;
    msg.textContent = '验证中…';
    window.SPH_GATE.verifyWith(pass, 'data/edit.enc').then(function (r) {
      if (!r || !r.data || !r.data.ok) throw new Error('bad');
      EDIT_KEY = r.key;
      passInput.value = '';
      passBox.hidden = true; editBox.hidden = false;
      msg.textContent = '';
      titleInput.focus();
    }).catch(function () {
      msg.textContent = '验证失败，请重新输入正确的编辑密码。';
      passInput.value = ''; passInput.focus();
    });
  }

  function submit() {
    if (!EDIT_KEY || !curId) return;
    var v = rowById(curId);
    if (!v) return;
    var t = titleInput.value.trim().replace(/\s+/g, ' ');
    if (t.length < 2) { msg.textContent = '标题太短，请至少输入 2 个字符。'; return; }
    v.title = t;
    v.lang = detectLang(t);
    var tags = [];
    v.category = window.SPH_CLASSIFY(t, tags);
    var seen = [];
    tags.forEach(function (x) { if (x && seen.indexOf(x) < 0 && seen.length < 3) seen.push(x); });
    v.tags = seen;
    if (window.SPH_RERENDER) window.SPH_RERENDER();
    toast('已提交《' + t + '》：本页已更新并重新归类，系统后台将同步到全站。');
    close();
    try {
      var payload = { id: v.id, objectId: v.objectId || '', title: t,
                      category: v.category, lang: v.lang, ts: Date.now() };
      var blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'sph-title-' + v.id + '.json';
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 3000);
    } catch (e) {}
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-title]');
    if (b) open(b.getAttribute('data-title'));
  });
})();
