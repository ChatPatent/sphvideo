#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""视频站国内加速镜像服务（WorkBuddy sites 托管，单端口 HTTP）。

设计：
  - 页面 / JS / CSS / 封面图：直接读本目录的静态文件（随部署更新）；
  - 加密数据 data/* 与 vip/data.enc：由后台预热线程从 GitHub 仓库 main 分支
    全量拉入内存缓存（长连接 + 按类型 TTL），前端请求命中内存即毫秒级返回；
    本地刷新任务 push 新直链后，镜像自动跟上，无需重新部署；
  - 命中不到时实时向上游取，仍失败则回退旧缓存 / 本地静态副本；
  - 文本响应按 Accept-Encoding 输出 gzip；
  - /__diag 返回健康与上游状态。

仅监听 PORT 环境变量（默认 3000）+ 0.0.0.0。安全：只读本目录内文件，拒绝路径穿越。
"""
import os
import sys
import gzip
import json
import time
import base64
import ssl
import http.client
import threading
import urllib.request
import urllib.parse
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

ROOT = os.path.dirname(os.path.abspath(__file__))
PORT = int(os.environ.get('PORT', '3000'))
REPO = os.environ.get('SPH_REPO', 'ChatPatent/sphvideo')
BRANCH = os.environ.get('SPH_BRANCH', 'main')
RAW_PATH = '/%s/%s/' % (REPO, BRANCH)
API = 'https://api.github.com/repos/%s/contents/' % REPO
UA = 'sphvideo-mirror/2.0 (+static cache proxy)'
STALE_TTL = 12 * 3600.0
OFFLINE = os.environ.get('SPH_OFFLINE') == '1'
PROXY_PREFIX = ('data/',)
PROXY_EXACT = ('vip/data.enc',)
FALLBACK_PREFIX = ('assets/covers/',)

_lock = threading.Lock()
_cache = {}          # path -> [expire_ts, ts, bytes, src]
_cache_lock = threading.Lock()
START = time.time()
_warmer_state = {'last_cycle': 0, 'files': 0, 'hits': 0, 'misses': 0, 'errors': 0}
_bg_lock = threading.Lock()
_bg_inflight = set()


def ttl_for(path):
    if path == 'data/list.enc':
        return 45.0
    if path == 'data/manifest.json':
        return 30.0
    if path == 'vip/data.enc':
        return 60.0
    if path.startswith('data/links/'):
        return 120.0
    if path.startswith('data/scripts/'):
        return 1800.0
    return 120.0


class RawFetcher:
    """到 raw.githubusercontent.com 的 keep-alive 客户端（省 TLS 握手，弱网快很多）。"""

    def __init__(self):
        self.conn = None
        self.ctx = ssl.create_default_context()

    def _reset(self):
        try:
            if self.conn:
                self.conn.close()
        except Exception:
            pass
        self.conn = None

    def fetch(self, urlpath, tries=2, timeout=6):
        for _ in range(max(1, tries)):
            try:
                if self.conn is None:
                    self.conn = http.client.HTTPSConnection(
                        'raw.githubusercontent.com', timeout=timeout, context=self.ctx)
                self.conn.request('GET', urlpath,
                                  headers={'User-Agent': UA, 'Connection': 'keep-alive'})
                r = self.conn.getresponse()
                data = r.read()
                if r.status == 200:
                    return data
                if r.status != 200:
                    # 404 之类：不重试，避免无谓等待
                    return None
            except Exception:
                self._reset()
        return None


_raw_lock = threading.Lock()
_raw = None


def raw_client():
    global _raw
    if _raw is None:
        _raw = RawFetcher()
    return _raw


def _put(path, data, src):
    with _cache_lock:
        _cache[path] = [time.time() + ttl_for(path), time.time(), data, src]


def _get_fresh(path):
    with _cache_lock:
        c = _cache.get(path)
        if c and time.time() < c[0]:
            return c[2], c[3] + '+cache'
        return None, None


def _get_stale(path):
    with _cache_lock:
        c = _cache.get(path)
        if c and time.time() < c[1] + STALE_TTL:
            return c[2]
    return None


def _api_fetch(path):
    try:
        req = urllib.request.Request(API + urllib.parse.quote(path),
                                     headers={'User-Agent': UA,
                                              'Accept': 'application/vnd.github+json'})
        with urllib.request.urlopen(req, timeout=10) as r:
            j = json.loads(r.read().decode('utf-8'))
        if j.get('encoding') == 'base64' and j.get('content'):
            return base64.b64decode(j['content'])
    except Exception:
        pass
    return None


def upstream_get(path):
    """取最新内容：新鲜缓存 → 上游(raw keep-alive，2 次) → GitHub API → 旧缓存。"""
    d, src = _get_fresh(path)
    if d is not None:
        return d, src
    if OFFLINE:
        return None, 'offline'
    d = None
    with _raw_lock:
        d = raw_client().fetch(RAW_PATH + urllib.parse.quote(path), tries=2)
    if d is not None:
        _put(path, d, 'raw')
        return d, 'raw'
    d = _api_fetch(path)
    if d is not None:
        _put(path, d, 'api')
        return d, 'api'
    d = _get_stale(path)
    if d is not None:
        return d, 'stale'
    return None, 'miss'


def bg_refresh(path):
    """本地秒回后，异步向上游核对一次新版本（同路径不并发）。"""
    with _bg_lock:
        if path in _bg_inflight:
            return
        _bg_inflight.add(path)
    def run():
        try:
            upstream_get(path)
        finally:
            with _bg_lock:
                _bg_inflight.discard(path)
    threading.Thread(target=run, daemon=True).start()


def warmer():
    """后台预热：循环拉 manifest，把 data/* 和 vip/data.enc 全量塞进内存缓存。"""
    if OFFLINE:
        return
    time.sleep(1.5)
    while True:
        try:
            with _raw_lock:
                mraw = raw_client().fetch(RAW_PATH + 'data/manifest.json', tries=3)
            files = []
            if mraw:
                try:
                    files = json.loads(mraw.decode('utf-8')).get('files') or []
                except Exception:
                    files = []
                _put('data/manifest.json', mraw, 'raw-warm')
            if files:
                if 'data/list.enc' not in files:
                    files.insert(0, 'data/list.enc')
                now = time.time()
                fetched = 0
                for f in files:
                    with _cache_lock:
                        c = _cache.get(f)
                        if c and now < c[0]:
                            continue
                    with _raw_lock:
                        d = raw_client().fetch(RAW_PATH + urllib.parse.quote(f), tries=2)
                    if d is not None:
                        _put(f, d, 'raw-warm')
                        fetched += 1
                        time.sleep(0.04)
                    if fetched and fetched % 25 == 0:
                        time.sleep(0.2)
                _warmer_state['last_cycle'] = int(time.time())
                _warmer_state['files'] = len(files)
                _warmer_state['hits'] += fetched
        except Exception:
            _warmer_state['errors'] += 1
        time.sleep(6)


CTYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.ico': 'image/x-icon',
    '.enc': 'application/octet-stream',
    '.woff2': 'font/woff2',
}


def local_read(rel):
    """读本目录静态文件（带路径安全检查）。"""
    if not rel or '\\' in rel or '\x00' in rel:
        return None
    parts = [p for p in rel.split('/') if p not in ('', '.')]
    if any(p == '..' for p in parts) or any(p.startswith('.') for p in parts):
        return None
    if parts[-1].endswith('.py'):
        return None
    full = os.path.join(ROOT, *parts)
    if not os.path.isfile(full):
        return None
    try:
        with open(full, 'rb') as f:
            return f.read()
    except OSError:
        return None


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    server_version = 'sph-mirror'

    def log_message(self, fmt, *args):
        pass

    def _ctype(self, rel):
        ext = os.path.splitext(rel)[1].lower()
        return CTYPES.get(ext, 'application/octet-stream')

    def _send(self, code, body, ctype, cache='no-store', extra=None, head_only=False):
        if isinstance(body, str):
            body = body.encode('utf-8')
        hdrs = {
            'Content-Type': ctype,
            'Cache-Control': cache,
            'X-Content-Type-Options': 'nosniff',
        }
        ae = (self.headers.get('Accept-Encoding') or '').lower()
        zip_ok = ('gzip' in ae) and len(body) > 400 and not ctype.startswith('image/')
        if zip_ok:
            body = gzip.compress(body, 5)
            hdrs['Content-Encoding'] = 'gzip'
            hdrs['Vary'] = 'Accept-Encoding'
        if extra:
            hdrs.update(extra)
        self.send_response(code)
        for k, v in hdrs.items():
            self.send_header(k, v)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        if not head_only:
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def _diag(self):
        t0 = time.time()
        d, src = upstream_get('data/list.enc')
        ms = int((time.time() - t0) * 1000)
        with _cache_lock:
            n_cached = len(_cache)
            keys = list(_cache.keys())[:6]
        info = {
            'ok': True, 'service': 'sphvideo-mirror', 'repo': REPO, 'branch': BRANCH,
            'uptime_s': int(time.time() - START), 'time': int(time.time()),
            'upstream': {'list_enc_ok': d is not None, 'bytes': len(d) if d else 0,
                         'src': src, 'ms': ms},
            'cache_size': n_cached, 'sample': keys, 'warmer': _warmer_state,
        }
        self._send(200, json.dumps(info, ensure_ascii=False), 'application/json; charset=utf-8',
                   extra={'Access-Control-Allow-Origin': '*'})

    def _handle(self, head_only=False):
        path = urllib.parse.urlsplit(self.path).path
        rel = urllib.parse.unquote(path).lstrip('/')
        if rel == '' or rel == 'index.html':
            rel = 'index.html'
        if rel == '__diag':
            return self._diag()

        # 1) 实时数据：内存预热缓存 → 上游实时 → 本地静态副本
        if rel.startswith(PROXY_PREFIX) or rel in PROXY_EXACT:
            # 逐字稿内容基本不变：部署自带的本地副本秒回，避免容器重启后冷缓存回源；
            # 同时异步核对上游新版本（补稿后自动跟上）。
            if rel.startswith('data/scripts/'):
                d0 = local_read(rel)
                if d0 is not None:
                    bg_refresh(rel)
                    return self._send(200, d0, self._ctype(rel), cache='no-store',
                                      extra={'X-Sph-Src': 'local',
                                             'Access-Control-Allow-Origin': '*'},
                                      head_only=head_only)
            data, src = upstream_get(rel)
            if data is None:
                data = local_read(rel)
                if data is None:
                    return self._send(404, 'not found', 'text/plain; charset=utf-8')
                src = 'local-fallback'
            return self._send(200, data, self._ctype(rel), cache='no-store',
                              extra={'X-Sph-Src': src,
                                     'Access-Control-Allow-Origin': '*'},
                              head_only=head_only)

        # 2) 其余静态文件直接读本地
        data = local_read(rel)
        if data is not None:
            cc = 'no-cache' if rel.endswith('.html') else 'public, max-age=120'
            return self._send(200, data, self._ctype(rel), cache=cc, head_only=head_only)

        # 3) 新发布封面等尚未随部署带上的文件，回退到上游仓库
        if rel.startswith(FALLBACK_PREFIX):
            data, src = upstream_get(rel)
            if data is not None:
                return self._send(200, data, self._ctype(rel), cache='public, max-age=300',
                                  extra={'X-Sph-Src': src}, head_only=head_only)

        return self._send(404, 'not found', 'text/plain; charset=utf-8', head_only=head_only)

    def do_GET(self):
        try:
            self._handle(False)
        except Exception as e:  # noqa
            try:
                self._send(500, 'ERR ' + repr(e)[:160], 'text/plain; charset=utf-8')
            except Exception:
                pass

    def do_HEAD(self):
        try:
            self._handle(True)
        except Exception:
            try:
                self.send_response(500)
                self.send_header('Content-Length', '0')
                self.end_headers()
            except Exception:
                pass


def main():
    if os.environ.get('SPH_NO_WARMER') != '1':
        t = threading.Thread(target=warmer, daemon=True)
        t.start()
    srv = ThreadingHTTPServer(('0.0.0.0', PORT), Handler)
    print('sphvideo mirror v2 listening on 0.0.0.0:%d' % PORT, flush=True)
    srv.serve_forever()


if __name__ == '__main__':
    main()
