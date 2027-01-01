(function () {
  var data = window.SPH_VIDEOS || [];
  // 按发布时间倒序，保证新发视频排在分类第一位（即使目录密文来自未排序的旧链路）
  data.sort(function (a, b) {
    var pa = String(a.publish || '');
    var pb = String(b.publish || '');
    return pa < pb ? 1 : (pa > pb ? -1 : 0);
  });
  var list = document.getElementById('list');
  var chips = document.getElementById('chips');
  var langChips = document.getElementById('lang-chips');
  var search = document.getElementById('search');
  var countPill = document.getElementById('count-pill');
  var activeCat = '';
  var activeLang = '';
  var kw = '';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  var bgVideo = null;
  var toastTimer = null;
  function toast(msg) {
    var el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast'; el.className = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = msg; el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 6000);
  }

  function registerMediaSession(v) {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: v.title, artist: '专利评估交易谈判', album: '视频号英文视频'
      });
      navigator.mediaSession.setActionHandler('play', function () { bgVideo && bgVideo.play().catch(function () {}); });
      navigator.mediaSession.setActionHandler('pause', function () { bgVideo && bgVideo.pause(); });
    } catch (e) {}
  }

  function isMobileUA() {
    try {
      if (/Android|iPhone|iPad|iPod|Mobile|HarmonyOS|OpenHarmony/i.test(navigator.userAgent || '')) return true;
      if (navigator.userAgentData && navigator.userAgentData.mobile) return true;
      if (window.matchMedia && matchMedia('(pointer: coarse)').matches &&
          (navigator.maxTouchPoints || 0) > 0) return true;
    } catch (e) {}
    return false;
  }

  // 一键后台播放：同页视频起播 + 自动画中画，切标签/用其他软件时声音继续。
  async function startBackground(v) {
    if (!v) { toast('该视频暂无可播放地址'); return; }
    if (isMobileUA()) {
      /* 手机端：锁屏续播要在播放页里用后台音频实现，直接带到带自动开启参数的播放页 */
      var purl = 'play.html?id=' + encodeURIComponent(v.id) + '&bg=1';
      var nw = null;
      try { nw = window.open(purl, '_blank'); } catch (e) {}
      if (nw) { try { nw.focus(); } catch (e2) {} }
      else { location.href = purl; }
      return;
    }
    var url = v.playUrl || '';
    if (!url) {
      try { url = await window.SPH_GATE.getLink(v.id); } catch (e) { url = ''; }
    }
    if (!url) { toast('该视频暂无可播放地址'); return; }
    if (!bgVideo) {
      bgVideo = document.createElement('video');
      bgVideo.id = 'bg-player';
      bgVideo.playsInline = true;
      bgVideo.preload = 'auto';
      bgVideo.setAttribute('aria-label', '后台播放');
      document.body.appendChild(bgVideo);
    }
    try {
      bgVideo.src = url;
      bgVideo.load();
      await bgVideo.play();
      registerMediaSession(v);
      if (document.pictureInPictureEnabled && bgVideo.requestPictureInPicture) {
        try {
          await bgVideo.requestPictureInPicture();
          toast('后台播放已开启：画中画小窗可拖到角落，切换窗口声音继续');
          return;
        } catch (e) {}
      }
      // 浏览器不支持画中画时回退到独立小窗
      var w = window.open('play.html?id=' + encodeURIComponent(v.id) + '&bg=1',
        'sph_player_' + v.id,
        'width=440,height=820,left=120,top=60,menubar=no,toolbar=no,location=yes,status=no,resizable=yes,scrollbars=yes');
      if (w) { try { w.focus(); } catch (e) {} }
      toast('已打开独立播放小窗');
    } catch (e) {
      toast('后台播放被浏览器拦截，请先点击一次「▶ 在线播放」再试');
    }
  }

  function cardHtml(v) {
    var tags = (v.tags || []).map(function (t) { return '<span class="tag">' + esc(t) + '</span>'; }).join('');
    // 早期历史视频的签名直链已永久失效，且无可用本地副本：不再给出点了必然报错的播放按钮
    if (v.unavailable) {
      return '<article class="card">' +
        '<img class="cover" src="' + esc(v.cover || 'assets/finder-avatar.jpg') + '" alt="' + esc(v.title) + ' 封面" loading="lazy" />' +
        '<div class="card-body">' +
          '<h3>' + esc(v.title) + '</h3>' +
          '<p class="en">' + [v.titleEn, v.publish, v.lang, v.duration].filter(Boolean).map(esc).join(' · ') + '</p>' +
          '<div class="facts">' + tags + '</div>' +
          '<div class="actions"><span class="btn ghost">该历史视频源文件已失效</span></div>' +
        '</div>' +
      '</article>';
    }
    return '<article class="card">' +
      '<img class="cover" src="' + esc(v.cover || 'assets/finder-avatar.jpg') + '" alt="' + esc(v.title) + ' 封面" loading="lazy" />' +
      '<div class="card-body">' +
        '<h3>' + esc(v.title) + '</h3>' +
        '<p class="en">' + [v.titleEn, v.publish, v.lang, v.duration].filter(Boolean).map(esc).join(' · ') + '</p>' +
        '<div class="facts">' + tags + '</div>' +
        '<div class="actions">' +
          '<a class="btn primary play-link" href="play.html?id=' + esc(v.id) + '" target="_blank" rel="opener">▶ 在线播放（新窗口）</a>' +
          '<button class="btn" data-bg="' + esc(v.id) + '" data-url="play.html?id=' + esc(v.id) + '">▶ 后台播放</button>' +
          (v.transcript ? '<a class="btn ghost notranslate" lang="en" translate="no" href="' + esc(v.transcript) + '" target="_blank" rel="noopener">English Transcript</a>' : '') +
          (/标题待补/.test(v.title) ? '<button class="btn ghost te-trigger" data-title="' + esc(v.id) + '">✎ 添加标题</button>' : '') +
        '</div>' +
      '</div>' +
    '</article>';
  }

  function render() {
    var cats = [];
    data.forEach(function (v) { if (cats.indexOf(v.category) < 0) cats.push(v.category); });

    if (!chips.dataset.built) {
      chips.innerHTML = '<button class="chip active" data-cat="">全部分类（' + data.length + '）</button>' +
        cats.map(function (c) {
          var n = data.filter(function (v) { return v.category === c; }).length;
          return '<button class="chip" data-cat="' + esc(c) + '">' + esc(c) + '（' + n + '）</button>';
        }).join('');
      chips.dataset.built = '1';
      var langs = [];
      data.forEach(function (v) { var l = v.lang || '英文'; if (langs.indexOf(l) < 0) langs.push(l); });
      langChips.innerHTML = '<span class="lang-label">语言：</span>' +
        '<button class="chip active" data-lang="">全部（' + data.length + '）</button>' +
        langs.map(function (l) {
          var n = data.filter(function (v) { return (v.lang || '英文') === l; }).length;
          return '<button class="chip" data-lang="' + esc(l) + '">' + esc(l) + '（' + n + '）</button>';
        }).join('');
    }

    var shown = data.filter(function (v) {
      if (activeLang && (v.lang || '英文') !== activeLang) return false;
      if (activeCat && v.category !== activeCat) return false;
      if (!kw) return true;
      var hay = [v.title, v.titleEn, v.category, v.publish, v.lang, (v.tags || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(kw) >= 0;
    });

    countPill.textContent = '共 ' + data.length + ' 条 · ' + cats.length + ' 个分类';

    if (!shown.length) { list.innerHTML = '<div class="empty">没有匹配的视频，换个关键词试试。</div>'; return; }
    var byCat = {};
    shown.forEach(function (v) { (byCat[v.category] = byCat[v.category] || []).push(v); });
    list.innerHTML = Object.keys(byCat).map(function (c) {
      return '<section class="category">' +
        '<h2>' + esc(c) + '</h2>' +
        '<p class="cat-sub">' + byCat[c].length + ' 条视频</p>' +
        '<div class="grid">' + byCat[c].map(cardHtml).join('') + '</div>' +
      '</section>';
    }).join('');
  }

  langChips.addEventListener('click', function (e) {
    var b = e.target.closest('.chip');
    if (!b) return;
    activeLang = b.dataset.lang || '';
    Array.prototype.forEach.call(langChips.querySelectorAll('.chip'), function (x) { x.classList.remove('active'); });
    b.classList.add('active');
    render();
  });
  chips.addEventListener('click', function (e) {
    var b = e.target.closest('.chip');
    if (!b) return;
    activeCat = b.dataset.cat || '';
    Array.prototype.forEach.call(chips.querySelectorAll('.chip'), function (x) { x.classList.remove('active'); });
    b.classList.add('active');
    render();
  });
  search.addEventListener('input', function () { kw = search.value.trim().toLowerCase(); render(); });
  list.addEventListener('click', function (e) {
    // 显式 window.open 保留 opener 并克隆会话密钥；被拦截时让链接默认跳转（同标签也会自动验证）
    var a = e.target.closest && e.target.closest('a.play-link');
    if (a) {
      var w = null;
      try { w = window.open(a.href, '_blank'); } catch (err) {}
      if (w) {
        e.preventDefault();
        try { w.focus(); } catch (err) {}
        // 主动推送内存密钥，子页无需 opener 也无需重复输密码
        var k = window.SPH_GATE && window.SPH_GATE.currentKey();
        if (k) {
          var n = 0;
          var iv = setInterval(function () {
            try { w.postMessage({ t: 'sph_key', k: k }, location.origin); } catch (err) {}
            if (++n > 25) clearInterval(iv);
          }, 200);
        }
      }
      return;
    }
    var b = e.target.closest('[data-bg]');
    if (b) {
      var target = null;
      data.forEach(function (x) { if (x.id === b.dataset.bg) target = x; });
      startBackground(target);
    }
  });
  // 供「添加标题」提交后即时重渲染（分类/标签随标题变化重算）
  window.SPH_RERENDER = function () { delete chips.dataset.built; render(); };
  render();
})();
