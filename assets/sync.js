/* 播放进度跨窗口同步：播放页广播 currentTime，逐字稿页高亮并滚动到当前句。
   BroadcastChannel 为主，同源 localStorage storage 事件兜底（旧浏览器 / 隐私模式）。 */
(function () {
  'use strict';
  var CH = 'sph_transcript_sync';
  var LS = 'sph_sync_state';
  var bc = null;
  try { if (window.BroadcastChannel) bc = new BroadcastChannel(CH); } catch (e) {}
  var listeners = [];

  function deliver(d) {
    if (!d) return;
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](d); } catch (e) {}
    }
  }
  if (bc) bc.onmessage = function (e) { deliver(e.data); };
  window.addEventListener('storage', function (e) {
    if (e.key !== LS || !e.newValue) return;
    try { deliver(JSON.parse(e.newValue)); } catch (err) {}
  });

  /* 时间戳 '0:00' / '12:23' / '1:02:03' → 秒 */
  function parseTs(s) {
    if (typeof s === 'number') return s;
    var p = String(s || '').trim().replace(/^\[|\]$/g, '').split(':');
    var v = 0;
    for (var i = 0; i < p.length; i++) {
      var n = parseFloat(p[i]);
      if (!isFinite(n)) return 0;
      v = v * 60 + n;
    }
    return v;
  }
  /* 当前时间落在哪一句：返回最后一句起始 <= t 的行号 */
  function lineIndex(list, t) {
    var lo = 0, hi = list.length - 1, ans = -1;
    while (lo <= hi) {
      var m = (lo + hi) >> 1;
      var s = parseFloat(list[m].getAttribute('data-t')) || 0;
      if (s <= t + 0.15) { ans = m; lo = m + 1; } else { hi = m - 1; }
    }
    return ans;
  }
  function clock(t) {
    t = Math.max(0, Math.floor(t || 0));
    var m = Math.floor(t / 60), s = t % 60;
    return m + ':' + ('0' + s).slice(-2);
  }

  window.SPH_SYNC = {
    broadcast: function (id, t, playing) {
      var d = { id: id, t: t, playing: !!playing, ts: Date.now() };
      if (bc) { try { bc.postMessage(d); } catch (e) {} }
      try { localStorage.setItem(LS, JSON.stringify(d)); } catch (e) {}
    },
    listen: function (f) { listeners.push(f); },
    parseTs: parseTs,
    lineIndex: lineIndex,
    clock: clock
  };
})();
