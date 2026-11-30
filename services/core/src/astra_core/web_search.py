"""Bounded, read-only web search (local SearXNG primary + DuckDuckGo fallback)
and lightweight public webpage main-text extraction. All fetched data stays untrusted."""
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from html.parser import HTMLParser
import ipaddress
import json
import os
import re
import socket
import time
import unicodedata
from urllib.parse import parse_qs, unquote, urljoin, urlsplit, urlunsplit

import httpx

from .memory import safe_content
from .security import CoreError, clean


SEARXNG_URL = os.environ.get('ASTRA_SEARXNG_URL', 'http://127.0.0.1:18888/search')
SEARXNG_TIMEOUT = 6.5
PROVIDER_HOST = 'html.duckduckgo.com'
PROVIDER_URL = 'https://' + PROVIDER_HOST + '/html/'
MAX_BODY = 512 * 1024
FETCH_MAX_BODY = 256 * 1024
FETCH_TIMEOUT = 5.5
EXCERPT_TIMEOUT = 3.5
TIMEOUT = 8.0
DDG_LINK_HOSTS = {PROVIDER_HOST, 'duckduckgo.com', 'www.duckduckgo.com'}
LOCAL_SUFFIXES = {'localhost', 'local', 'localdomain', 'internal', 'lan', 'home', 'intranet', 'arpa', 'test', 'invalid', 'onion'}
LOCAL_QUERY = re.compile(
    r'file\s*://|(?<![\w:/.])(?:~/|/(?:home|root|tmp|run|mnt|media|proc|sys|dev)(?:/|\b)'
    r'|/var/lib(?:/|\b)|/etc/(?:g?shadow|sudoers)(?:/|\b))'
    r'|(?:本机|本地|我的)(?:的|电脑里的?)?(?:文件|文档)(?:的)?(?:正文|原文|内容)'
    r'|\b(?:local|my)\s+(?:file|document)\s+(?:contents?|body|text)\b|```|~~~', re.I)
QUERY_URL = re.compile(r'https?://[^\s<>"\'`，。；？！]+', re.I)
CREDENTIAL = re.compile(
    r'(?i)(?:[?&]|\b)(?:access[_-]?token|refresh[_-]?token|client[_-]?secret|secret|aws[_-]?secret[_-]?access[_-]?key)\s*[:=]\s*\S+'
    r'|\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\beyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{8,}\b'
    r'|https?://[^\s/@]+(?::[^\s/@]*)?@', re.I)
FAKE_IP_NET = ipaddress.ip_network('198.18.0.0/15')
CGNAT_NET = ipaddress.ip_network('100.64.0.0/10')
CJK_RE = re.compile(r'[\u3400-\u9fff]')


def _search_language(query: str) -> str:
    return 'zh-CN' if CJK_RE.search(query) else 'en'


def validated_query(value: str) -> str:
    if not isinstance(value, str) or len(value) > 280 or not value.strip():
        raise CoreError('INVALID_PARAMS')
    query = value.strip()
    decoded = unicodedata.normalize('NFKC', unquote(value))
    if any(unicodedata.category(char) in ('Cc', 'Cf', 'Zl', 'Zp') for char in decoded):
        raise CoreError('WEB_SEARCH_UNSAFE_QUERY')
    try:
        safe_content(decoded)
    except CoreError:
        raise CoreError('WEB_SEARCH_UNSAFE_QUERY') from None
    if LOCAL_QUERY.search(decoded) or CREDENTIAL.search(decoded):
        raise CoreError('WEB_SEARCH_UNSAFE_QUERY')
    for url in QUERY_URL.findall(decoded):
        if _public_url(url.rstrip('.,;!?)}')) is None:
            raise CoreError('WEB_SEARCH_UNSAFE_QUERY')
    return query


def _public_url(href: str) -> str | None:
    try:
        if not href or len(href) > 8192 or re.search(r'[\s\\\x00-\x1f\x7f]', href):
            return None
        url = urlsplit(urljoin(PROVIDER_URL, href))
        if url.hostname in DDG_LINK_HOSTS and url.path.rstrip('/') == '/l':
            if url.scheme != 'https' or url.username is not None or url.password is not None or url.port not in (None, 443):
                return None
            targets = parse_qs(url.query, max_num_fields=16).get('uddg', [])
            if len(targets) != 1:
                return None
            href = targets[0]
            url = urlsplit(href)
        elif not href.lower().startswith(('http://', 'https://', '//')):
            return None
        if (len(href) > 2048 or url.scheme not in ('http', 'https') or not url.hostname
                or url.username is not None or url.password is not None
                or url.port not in (None, 443 if url.scheme == 'https' else 80)
                or re.search(r'[\s\\\x00-\x1f\x7f]', href)
                or any(unicodedata.category(char) in ('Cc', 'Cf') for char in href)):
            return None
        decoded = unquote(href)
        if CREDENTIAL.search(decoded) or any(unicodedata.category(char) in ('Cc', 'Cf') for char in decoded):
            return None
        safe_content(decoded)
        host = url.hostname.rstrip('.').lower()
        if host in DDG_LINK_HOSTS and url.path.rstrip('/') in ('/y.js', '/ad', '/aclick', '/l', '/anomaly.js'):
            return None
        try:
            ip = ipaddress.ip_address(host)
        except ValueError:
            host = host.encode('idna').decode('ascii')
            labels = host.split('.')
            if (len(labels) < 2 or len(host) > 253 or labels[-1] in LOCAL_SUFFIXES
                    or not re.fullmatch(r'(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})', labels[-1])
                    or any(not re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', label) for label in labels)):
                return None
        else:
            if not ip.is_global or ip.is_multicast or ip.is_reserved:
                return None
            host = f'[{ip.compressed}]' if ip.version == 6 else str(ip)
        result = urlunsplit((url.scheme, host, url.path, url.query, url.fragment))
        return result if len(result) <= 2048 else None
    except (ValueError, UnicodeError, CoreError):
        return None


def _is_safe_resolved_ip(addr: str, *, allow_tun_fake_ip: bool) -> bool:
    try:
        ip = ipaddress.ip_address(addr)
    except ValueError:
        return False
    if ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_unspecified:
        return False
    if isinstance(ip, ipaddress.IPv4Address):
        if ip in FAKE_IP_NET:
            return allow_tun_fake_ip
        if ip in CGNAT_NET:
            return False
    elif isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        return _is_safe_resolved_ip(str(ip.ipv4_mapped), allow_tun_fake_ip=allow_tun_fake_ip)
    return ip.is_global and not ip.is_private and not ip.is_reserved


def _verify_public_dns(url: str) -> str:
    safe = _public_url(url)
    if not safe:
        raise CoreError('WEB_FETCH_UNSAFE_URL')
    parsed = urlsplit(safe)
    host = parsed.hostname or ''
    port = parsed.port or (443 if parsed.scheme == 'https' else 80)
    is_literal_ip = False
    try:
        ipaddress.ip_address(host)
        is_literal_ip = True
    except ValueError:
        pass
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError:
        raise CoreError('WEB_FETCH_UNAVAILABLE') from None
    if not infos:
        raise CoreError('WEB_FETCH_UNAVAILABLE')
    for info in infos:
        addr = info[4][0]
        if not _is_safe_resolved_ip(addr, allow_tun_fake_ip=not is_literal_ip):
            raise CoreError('WEB_FETCH_UNSAFE_URL')
    return safe


def _text(parts, limit):
    raw = ''.join(parts)
    text = clean(raw, len(raw))
    return ' '.join(''.join(char for char in text if unicodedata.category(char) != 'Cf').split())[:limit]


class _ResultsParser(HTMLParser):
    def __init__(self, limit):
        super().__init__(convert_charrefs=True)
        self.limit = limit
        self.results = []
        self.seen_urls = set()
        self.blocked = self.no_results = self.saw_card = False
        self.div_depth = 0
        self.card_depth = 0
        self.card = None
        self.capture = None
        self.hidden = None

    def handle_starttag(self, tag, attrs):
        if self.hidden:
            return
        if tag in ('script', 'style', 'template'):
            self.hidden = tag
            return
        attrs = {key: value or '' for key, value in attrs}
        classes = set(attrs.get('class', '').lower().split())
        marker = attrs.get('id', '').lower()
        if (marker in {'challenge-form', 'captcha-form'} or any(c.startswith('anomaly-modal') or c == 'captcha' for c in classes)
                or (tag == 'form' and any(s in attrs.get('action', '').lower() for s in ('anomaly.js', 'captcha')))):
            self.blocked = True
        if classes & {'no-results', 'no-results__message', 'no-results__msg', 'result--no-result'}:
            self.no_results = True
        if tag == 'div':
            self.div_depth += 1
            if self.card is None and 'result' in classes:
                self.saw_card = True
                self.card_depth = self.div_depth
                self.card = {'href': '', 'title': [], 'snippet': [], 'ad': False}
        if self.card is None:
            return
        if classes & {'result--ad', 'result__ad', 'result--sponsored', 'result__badge--ad'}:
            self.card['ad'] = True
        if tag == 'a' and 'result__a' in classes and not self.card['href']:
            self.card['href'] = attrs.get('href', '')
            self.capture = (tag, self.div_depth, 'title')
        elif 'result__snippet' in classes and not self.card['snippet']:
            self.capture = (tag, self.div_depth, 'snippet')
        elif tag == 'br' and self.capture:
            self.card[self.capture[2]].append(' ')

    def handle_data(self, data):
        if self.card is not None and self.capture and not self.hidden:
            self.card[self.capture[2]].append(data)

    def handle_endtag(self, tag):
        if self.hidden:
            if tag == self.hidden:
                self.hidden = None
            return
        if self.capture and self.capture[:2] == (tag, self.div_depth):
            self.capture = None
        if tag != 'div':
            return
        if self.card is not None and self.card_depth == self.div_depth:
            card, self.card = self.card, None
            self.capture = None
            if not card['ad'] and len(self.results) < self.limit:
                url = _public_url(card['href'])
                title = _text(card['title'], 180)
                if url and url not in self.seen_urls and title:
                    self.seen_urls.add(url)
                    self.results.append({'title': title, 'url': url, 'snippet': _text(card['snippet'], 500)})
        self.div_depth = max(0, self.div_depth - 1)


class _PageTextExtractor(HTMLParser):
    """Lightweight HTML-to-main-text extractor avoiding heavy third-party parsers."""

    SKIP_TAGS = {'script', 'style', 'noscript', 'svg', 'canvas', 'nav', 'header', 'footer',
                 'aside', 'form', 'button', 'select', 'option', 'iframe', 'template', 'dialog'}
    BLOCK_TAGS = {'p', 'div', 'article', 'main', 'section', 'h1', 'h2', 'h3', 'h4', 'h5',
                  'li', 'tr', 'td', 'th', 'blockquote', 'pre', 'dt', 'dd', 'br'}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.skip_stack = []
        self.in_title = False
        self.main_depth = 0
        self.title_parts = []
        self.main_parts = []
        self.body_parts = []

    def handle_starttag(self, tag, attrs):
        tag = tag.lower()
        if self.skip_stack:
            if tag in self.SKIP_TAGS:
                self.skip_stack.append(tag)
            return
        if tag in self.SKIP_TAGS:
            self.skip_stack.append(tag)
            return
        if tag == 'title':
            self.in_title = True
            return
        if tag in ('article', 'main'):
            self.main_depth += 1
        elif tag in self.BLOCK_TAGS:
            self.body_parts.append('\n')
            if self.main_depth > 0:
                self.main_parts.append('\n')

    def handle_endtag(self, tag):
        tag = tag.lower()
        if self.skip_stack:
            if tag == self.skip_stack[-1]:
                self.skip_stack.pop()
            return
        if tag == 'title':
            self.in_title = False
            return
        if tag in ('article', 'main') and self.main_depth > 0:
            self.main_depth -= 1
        if tag in self.BLOCK_TAGS:
            self.body_parts.append('\n')
            if self.main_depth > 0:
                self.main_parts.append('\n')

    def handle_data(self, data):
        if self.skip_stack:
            return
        if self.in_title:
            self.title_parts.append(data)
            return
        if not data or not data.strip():
            return
        self.body_parts.append(data)
        if self.main_depth > 0:
            self.main_parts.append(data)

    def extracted(self, max_chars: int) -> tuple[str, str]:
        title = _text(self.title_parts, 180)
        main_text = self._normalize(self.main_parts)
        text = main_text if len(main_text) >= 180 else self._normalize(self.body_parts)
        if len(text) > max_chars:
            cut = text[:max_chars]
            boundary = max(cut.rfind('。'), cut.rfind('. '), cut.rfind('\n'))
            if boundary > max_chars * 0.65:
                cut = cut[:boundary + 1]
            text = cut.rstrip() + '…'
        return title, text

    @staticmethod
    def _normalize(parts: list[str]) -> str:
        raw = ''.join(parts)
        cleaned = clean(raw, len(raw))
        cleaned = ''.join(ch for ch in cleaned if unicodedata.category(ch) != 'Cf')
        lines = []
        seen = set()
        for line in cleaned.splitlines():
            compact = ' '.join(line.split())
            if len(compact) < 4:
                continue
            key = compact.lower()
            if len(compact) < 80 and key in seen:
                continue
            seen.add(key)
            lines.append(compact)
        return '\n'.join(lines)


def _redirect_target(current, location):
    if not location or len(location) > 2048:
        raise CoreError('WEB_SEARCH_BLOCKED')
    try:
        target = urlsplit(urljoin(current, location))
        if (target.scheme == 'https' and target.hostname == PROVIDER_HOST and target.port in (None, 443)
                and target.username is None and target.password is None and target.path in ('/html', '/html/')):
            return 'https://' + PROVIDER_HOST + target.path
    except ValueError:
        pass
    raise CoreError('WEB_SEARCH_BLOCKED')


def _response_body(client, query):
    target = PROVIDER_URL
    deadline = time.monotonic() + TIMEOUT
    for _ in range(3):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise CoreError('WEB_SEARCH_TIMEOUT')
        timeout = httpx.Timeout(remaining, connect=min(3.0, remaining), read=min(3.0, remaining))
        with client.stream('POST', target, data={'q': query}, timeout=timeout) as response:
            if response.status_code in (301, 302, 303, 307, 308):
                target = _redirect_target(target, response.headers.get('location', ''))
                continue
            if response.status_code in (202, 403, 429, 451):
                raise CoreError('WEB_SEARCH_BLOCKED')
            if response.status_code != 200:
                raise CoreError('WEB_SEARCH_UNAVAILABLE')
            if (response.headers.get('content-type', '').split(';')[0].strip().lower() != 'text/html'
                    or response.headers.get('content-encoding', 'identity').strip().lower() != 'identity'):
                raise CoreError('WEB_SEARCH_INVALID_RESPONSE')
            try:
                length = int(response.headers.get('content-length', '0'))
                if length < 0:
                    raise CoreError('WEB_SEARCH_INVALID_RESPONSE')
                if length > MAX_BODY:
                    raise CoreError('WEB_SEARCH_RESPONSE_LIMIT')
            except ValueError:
                raise CoreError('WEB_SEARCH_INVALID_RESPONSE') from None
            body = bytearray()
            for chunk in response.iter_bytes():
                if time.monotonic() >= deadline:
                    raise CoreError('WEB_SEARCH_TIMEOUT')
                if len(body) + len(chunk) > MAX_BODY:
                    raise CoreError('WEB_SEARCH_RESPONSE_LIMIT')
                body.extend(chunk)
            return body.decode('utf-8', 'replace')
    raise CoreError('WEB_SEARCH_BLOCKED')


def _searxng_loopback_url(url: str) -> str | None:
    if not url:
        return None
    try:
        parsed = urlsplit(url)
        if parsed.scheme == 'http' and parsed.hostname in ('127.0.0.1', 'localhost', '::1'):
            return url
    except ValueError:
        pass
    return None


def _search_searxng(query: str, max_results: int) -> dict | None:
    endpoint = _searxng_loopback_url(SEARXNG_URL)
    if not endpoint:
        return None
    deadline = time.monotonic() + SEARXNG_TIMEOUT
    try:
        with httpx.Client(trust_env=False, follow_redirects=False, headers={
            'Accept': 'application/json',
            'User-Agent': 'AstraCompanion/0.2 (personal local search)',
        }) as client:
            timeout = httpx.Timeout(SEARXNG_TIMEOUT, connect=1.5, read=SEARXNG_TIMEOUT)
            with client.stream('POST', endpoint, data={
                'q': query,
                'format': 'json',
                'categories': 'general',
                'language': _search_language(query),
            }, timeout=timeout) as response:
                if response.status_code != 200:
                    return None
                ctype = response.headers.get('content-type', '').split(';')[0].strip().lower()
                if ctype != 'application/json':
                    return None
                body = bytearray()
                for chunk in response.iter_bytes():
                    if time.monotonic() >= deadline or len(body) + len(chunk) > MAX_BODY:
                        return None
                    body.extend(chunk)
                payload = json.loads(body.decode('utf-8', 'replace'))
    except (httpx.HTTPError, ValueError, TypeError):
        return None
    raw_results = payload.get('results') if isinstance(payload, dict) else None
    if not isinstance(raw_results, list):
        return None
    results = []
    seen = set()
    for row in raw_results:
        if not isinstance(row, dict):
            continue
        url = _public_url(str(row.get('url') or ''))
        title = _text([str(row.get('title') or '')], 180)
        snippet = _text([str(row.get('content') or row.get('snippet') or '')], 500)
        if url and url not in seen and title:
            seen.add(url)
            results.append({'title': title, 'url': url, 'snippet': snippet})
            if len(results) >= max_results:
                break
    if not results:
        return None
    return {'provider': 'SearXNG', 'query': query, 'results': results,
            'fetched_at': datetime.now(timezone.utc).isoformat(), 'untrusted': True}


def _search_duckduckgo(query: str, max_results: int) -> dict:
    try:
        # Keep the query out of URLs so even default HTTPX request logging
        # cannot record it. Use no system proxy and never fetch result pages.
        with httpx.Client(trust_env=False, follow_redirects=False, headers={
            'Accept': 'text/html', 'Accept-Encoding': 'identity',
            'User-Agent': 'AstraCompanion/0.1 (personal local search)',
        }) as client:
            html = _response_body(client, query)
    except httpx.TimeoutException:
        raise CoreError('WEB_SEARCH_TIMEOUT') from None
    except httpx.HTTPError:
        raise CoreError('WEB_SEARCH_UNAVAILABLE') from None
    parser = _ResultsParser(max_results)
    parser.feed(html)
    parser.close()
    if parser.blocked:
        raise CoreError('WEB_SEARCH_BLOCKED')
    if not parser.results:
        raise CoreError('WEB_SEARCH_NO_RESULTS' if parser.no_results or parser.saw_card else 'WEB_SEARCH_INVALID_RESPONSE')
    return {'provider': 'DuckDuckGo', 'query': query, 'results': parser.results,
            'fetched_at': datetime.now(timezone.utc).isoformat(), 'untrusted': True}


def fetch_page(url: str, max_chars: int = 2200, *, timeout_seconds: float | None = None) -> dict:
    """Fetch bounded main text from a verified public webpage URL."""
    if not isinstance(url, str) or not url.strip():
        raise CoreError('INVALID_PARAMS')
    max_chars = max(200, min(3200, int(max_chars)))
    target = _verify_public_dns(url.strip())
    budget = FETCH_TIMEOUT if timeout_seconds is None else max(0.5, min(FETCH_TIMEOUT, float(timeout_seconds)))
    deadline = time.monotonic() + budget
    try:
        with httpx.Client(trust_env=False, follow_redirects=False, headers={
            'Accept': 'text/html,application/xhtml+xml,text/plain;q=0.8',
            'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
            'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        }) as client:
            for _ in range(4):
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise CoreError('WEB_FETCH_TIMEOUT')
                timeout = httpx.Timeout(remaining, connect=min(2.8, remaining), read=min(3.2, remaining))
                with client.stream('GET', target, timeout=timeout) as response:
                    if response.status_code in (301, 302, 303, 307, 308):
                        location = response.headers.get('location', '')
                        if not location:
                            raise CoreError('WEB_FETCH_UNAVAILABLE')
                        target = _verify_public_dns(urljoin(target, location))
                        continue
                    if response.status_code in (401, 403, 429, 451):
                        raise CoreError('WEB_FETCH_BLOCKED')
                    if response.status_code != 200:
                        raise CoreError('WEB_FETCH_UNAVAILABLE')
                    ctype = response.headers.get('content-type', '').split(';')[0].strip().lower()
                    if ctype not in ('text/html', 'application/xhtml+xml', 'text/plain'):
                        raise CoreError('WEB_FETCH_UNSUPPORTED_TYPE')
                    chunks = []
                    total = 0
                    for text_chunk in response.iter_text():
                        if time.monotonic() >= deadline:
                            break
                        remaining_chars = FETCH_MAX_BODY - total
                        if remaining_chars <= 0:
                            break
                        if len(text_chunk) > remaining_chars:
                            chunks.append(text_chunk[:remaining_chars])
                            break
                        chunks.append(text_chunk)
                        total += len(text_chunk)
                    raw_text = ''.join(chunks)
                    if ctype == 'text/plain':
                        title = ''
                        content = _PageTextExtractor._normalize([raw_text])[:max_chars]
                    else:
                        extractor = _PageTextExtractor()
                        extractor.feed(raw_text)
                        extractor.close()
                        title, content = extractor.extracted(max_chars)
                    if not content:
                        raise CoreError('WEB_FETCH_EMPTY')
                    return {
                        'url': target,
                        'title': title,
                        'content': content,
                        'fetched_at': datetime.now(timezone.utc).isoformat(),
                        'untrusted': True,
                    }
    except CoreError:
        raise
    except httpx.TimeoutException:
        raise CoreError('WEB_FETCH_TIMEOUT') from None
    except httpx.HTTPError:
        raise CoreError('WEB_FETCH_UNAVAILABLE') from None
    raise CoreError('WEB_FETCH_UNAVAILABLE')


def _enrich_excerpts(results: list[dict], fetch_top: int) -> None:
    count = min(max(0, fetch_top), len(results), 3)
    if count <= 0:
        return
    def _try_fetch(idx: int, url: str):
        try:
            page = fetch_page(url, max_chars=900, timeout_seconds=EXCERPT_TIMEOUT)
            content = page.get('content', '')
            return idx, content if len(content) >= 80 else ''
        except CoreError:
            return idx, ''

    with ThreadPoolExecutor(max_workers=count) as pool:
        futures = [pool.submit(_try_fetch, i, results[i]['url']) for i in range(count)]
        for future in as_completed(futures, timeout=EXCERPT_TIMEOUT + 0.8):
            try:
                idx, excerpt = future.result()
                if excerpt:
                    results[idx]['excerpt'] = excerpt
            except Exception:
                pass


def search(query: str, max_results: int = 5, fetch_top: int = 0) -> dict:
    query = validated_query(query)
    data = _search_searxng(query, max_results)
    if data is None:
        data = _search_duckduckgo(query, max_results)
    if fetch_top > 0 and data.get('results'):
        try:
            _enrich_excerpts(data['results'], fetch_top)
        except Exception:
            pass
    return data
