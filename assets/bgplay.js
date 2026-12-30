/* 手机锁屏续播 / 系统媒体控制
 * 画面用页面里的 <video>，后台声音用同源隐藏 <audio>（同一个视频文件）。
 * 手机浏览器在锁屏 / 切到其他应用时会暂停 <video>，但 <audio> 允许继续出声，
 * 配合 Media Session 可在锁屏界面显示标题与 播放/暂停/进度 控制。
 * 桌面端保留画中画（PiP），不支持时再退回 <audio> 后台播放。
 */
(function () {
  'use strict';

  function isMobile() {
    try {
      var ua = navigator.userAgent || '';
      if (/Android|iPhone|iPad|iPod|Mobile|HarmonyOS|OpenHarmony/i.test(ua)) return true;
      if (navigator.userAgentData && navigator.userAgentData.mobile) return true;
      if (window.matchMedia && matchMedia('(pointer: coarse)').matches &&
          (navigator.maxTouchPoints || 0) > 0) return true;
    } catch (e) {}
    return false;
  }

  function attach(opts) {
    var video = opts && opts.video;
    if (!video) return null;
    var getMeta = (opts && opts.meta) || function () { return {}; };
    var onState = (opts && opts.onState) || function () {};
    var onTime = (opts && opts.onTime) || function () {};

    var audio = document.createElement('audio');
    audio.preload = 'auto';
    audio.setAttribute('playsinline', '');
    audio.style.display = 'none';
    document.body.appendChild(audio);

    var mode = 'video';          /* 'video' | 'audio' */
    var pendingSeek = null;

    function curEl() { return mode === 'audio' ? audio : video; }
    function curTime() { return mode === 'audio' ? (audio.currentTime || 0) : (video.currentTime || 0); }
    function isPlaying() {
      if (mode === 'audio') return !audio.paused && !audio.ended;
      return !video.paused && !video.ended;
    }

    function setMeta() {
      if (!('mediaSession' in navigator)) return;
      try {
        var m = getMeta() || {};
        navigator.mediaSession.metadata = new MediaMetadata({
          title: m.title || '',
          artist: m.artist || '专利评估交易谈判',
          album: m.album || ''
        });
      } catch (e) {}
    }
    function bindActions() {
      if (!('mediaSession' in navigator)) return;
      function safe(name, fn) { try { navigator.mediaSession.setActionHandler(name, fn); } catch (e) {} }
      safe('play', function () { try { var p = curEl().play(); if (p && p.catch) p.catch(function () {}); } catch (e) {} });
      safe('pause', function () { try { curEl().pause(); } catch (e) {} });
      safe('seekto', function (d) {
        try { if (d && typeof d.seekTime === 'number') curEl().currentTime = d.seekTime; } catch (e) {}
      });
      safe('seekbackward', function (d) {
        var s = (d && d.seekOffset) || 10;
        try { curEl().currentTime = Math.max(0, curTime() - s); } catch (e) {}
      });
      safe('seekforward', function (d) {
        var s = (d && d.seekOffset) || 10;
        try {
          var el = curEl(), max = isFinite(el.duration) ? el.duration : curTime() + s;
          el.currentTime = Math.min(max, curTime() + s);
        } catch (e) {}
      });
      safe('stop', function () { try { curEl().pause(); } catch (e) {} });
    }
    function updatePos() {
      if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
      try {
        var el = curEl(), d = el.duration;
        if (!isFinite(d) || d <= 0) return;
        navigator.mediaSession.setPositionState({
          duration: d,
          playbackRate: el.playbackRate || 1,
          position: Math.max(0, Math.min(d, el.currentTime || 0))
        });
      } catch (e) {}
    }

    /* ---- <audio>：后台声音 ---- */
    audio.addEventListener('loadedmetadata', function () {
      if (pendingSeek != null) {
        try { audio.currentTime = pendingSeek; } catch (e) {}
        pendingSeek = null;
      }
    });
    audio.addEventListener('playing', function () { if (mode === 'audio') onState('audio'); });
    audio.addEventListener('timeupdate', function () {
      if (mode !== 'audio') return;
      onTime(audio.currentTime, !audio.paused && !audio.ended);
      updatePos();
    });
    audio.addEventListener('ended', function () {
      if (mode !== 'audio') return;
      mode = 'video';
      try { video.currentTime = audio.currentTime; } catch (e) {}
      setMeta(); bindActions();
      onState('video');
    });

    /* ---- <video>：画面 ---- */
    video.addEventListener('timeupdate', function () {
      if (mode !== 'video') return;
      onTime(video.currentTime, !video.paused && !video.ended);
      updatePos();
    });
    video.addEventListener('play', function () {
      /* 用户在画面里直接点了播放：退出后台声音模式，回到画面 */
      if (mode !== 'audio') return;
      var t = audio.currentTime || 0;
      try { audio.pause(); } catch (e) {}
      mode = 'video';
      try { video.currentTime = t; } catch (e) {}
      setMeta(); bindActions();
      onState('video');
    });

    function startAudio() {
      var src = video.currentSrc || video.src;
      if (!src) return false;
      var t = video.currentTime || 0;
      var rate = video.playbackRate || 1;
      mode = 'audio';
      audio.playbackRate = rate;
      if (audio.src !== src) {
        audio.src = src;
        pendingSeek = t;
      } else {
        pendingSeek = null;
        try { audio.currentTime = t; } catch (e) {}
      }
      try { video.pause(); } catch (e) {}
      setMeta(); bindActions();
      var p = audio.play();
      if (p && p.catch) p.catch(function () {
        if (mode === 'audio' && audio.paused) { mode = 'video'; onState('video'); }
      });
      onTime(t, true);
      onState('audio');
      updatePos();
      return true;
    }

    function backToVideo() {
      if (mode !== 'audio') return;
      var t = audio.currentTime || 0;
      var rate = audio.playbackRate || 1;
      try { audio.pause(); } catch (e) {}
      mode = 'video';
      try { video.currentTime = t; } catch (e) {}
      try { video.playbackRate = rate; } catch (e) {}
      var p = video.play();
      if (p && p.catch) p.catch(function () {});
      setMeta(); bindActions();
      onTime(t, true);
      onState('video');
      updatePos();
    }

    function stopAudio() {
      if (mode !== 'audio') return;
      mode = 'video';
      try { audio.pause(); } catch (e) {}
      try { audio.removeAttribute('src'); audio.load(); } catch (e) {}
      pendingSeek = null;
      onState('video');
    }

    async function enableBackground() {
      if (isMobile()) {
        if (startAudio()) return 'audio';
        return '';
      }
      try { if (video.paused) await video.play(); } catch (e) {}
      if (document.pictureInPictureEnabled && video.requestPictureInPicture) {
        try {
          if (document.pictureInPictureElement !== video) await video.requestPictureInPicture();
          setMeta(); bindActions(); updatePos();
          return 'pip';
        } catch (e) {}
      }
      if (startAudio()) return 'audio';
      return '';
    }

    setMeta(); bindActions();

    return {
      isMobile: isMobile(),
      isAudio: function () { return mode === 'audio'; },
      time: curTime,
      playing: isPlaying,
      enableBackground: enableBackground,
      backToVideo: backToVideo,
      stopAudio: stopAudio,
      audioEl: audio
    };
  }

  window.SPH_BG = { attach: attach, isMobile: isMobile };
})();
