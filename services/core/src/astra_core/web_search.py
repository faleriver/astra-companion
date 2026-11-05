"""Bounded, read-only DuckDuckGo HTML search. Results remain untrusted data."""
from datetime import datetime, timezone
from html.parser import HTMLParser
import ipaddress
import re
import time
import unicodedata
from urllib.parse import parse_qs, unquote, urljoin, urlsplit, urlunsplit

import httpx

from .memory import safe_content
from .security import CoreError, clean


PROVIDER_HOST = 'html.duckduckgo.com'
PROVIDER_URL = 'https://' + PROVIDER_HOST + '/html/'
MAX_BODY = 512 * 1024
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


def search(query: str, max_results: int = 5) -> dict:
    query = validated_query(query)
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
