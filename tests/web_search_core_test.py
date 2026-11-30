"""DuckDuckGo HTML contract and privacy checks without contacting the network."""
from html import escape
import logging
from urllib.parse import parse_qs, urlencode

from fastapi.testclient import TestClient
import httpx
import pytest

from astra_core import web_search
from astra_core.core import Core
from astra_core.security import CoreError
from astra_core.server import create_app


def card(url, title='Public reference', snippet='A public summary', classes=''):
    return (f'<div class="result results_links {classes}"><div class="result__body">'
            f'<h2><a class="result__a" href="{escape(url, quote=True)}">{title}</a></h2>'
            f'<a class="result__snippet">{snippet}</a></div></div>')


def html_response(content, **headers):
    return httpx.Response(200, text=content, headers={'content-type': 'text/html; charset=UTF-8', **headers})


@pytest.fixture
def provider(monkeypatch):
    original = httpx.Client
    requests = []

    def install(handler, *, searxng_url=''):
        requests.clear()
        monkeypatch.setattr(web_search, 'SEARXNG_URL', searxng_url)

        def respond(request):
            requests.append(request)
            return handler(request)

        def factory(**kwargs):
            assert kwargs['trust_env'] is False and kwargs['follow_redirects'] is False
            return original(transport=httpx.MockTransport(respond), **kwargs)

        monkeypatch.setattr(web_search.httpx, 'Client', factory)
        return requests

    return install


def error(code, function, *args):
    with pytest.raises(CoreError) as raised:
        function(*args)
    assert raised.value.code == code


def test_bounded_organic_results_use_plain_text_and_real_links(provider, caplog):
    target = 'https://example.org/docs?q=one&sort=desc'
    redirect = '//duckduckgo.com/l/?' + urlencode({'uddg': target, 'rut': 'opaque'})
    html = ''.join([
        card('//duckduckgo.com/y.js?ad_domain=ads.example.org', 'Tracking ad'),
        card('https://ads.example.org/sponsored', 'Labeled ad', classes='result--ad'),
        card(redirect, '  Ubuntu &amp; <b>Linux</b>  ', 'A <b>public</b><br>summary<script>not a snippet</script>.'),
        card(target, 'Duplicate result'),
        card('https://例子.cn/指南', 'T' * 240, 'S' * 540),
        card('https://example.net/third', 'Third result'),
    ])
    requests = provider(lambda _: html_response(html))
    query = 'Ubuntu notes public check'
    with caplog.at_level(logging.INFO, logger='httpx'):
        result = web_search.search(' ' + query + ' ', 2)
    assert result['query'] == query and result['provider'] == 'DuckDuckGo' and result['untrusted'] is True
    assert result['fetched_at'].endswith('+00:00')
    assert result['results'][0] == {'title': 'Ubuntu & Linux', 'url': target, 'snippet': 'A public summary.'}
    second = result['results'][1]
    assert second['url'] == 'https://xn--fsqu00a.cn/指南'
    assert second['title'] == 'T' * 180 and second['snippet'] == 'S' * 500
    request, = requests
    assert request.method == 'POST' and str(request.url) == web_search.PROVIDER_URL
    assert parse_qs(request.content.decode()) == {'q': [query]}
    assert request.headers['accept-encoding'] == 'identity' and query not in caplog.text


def test_result_targets_must_be_safe_public_http(provider):
    unsafe = [
        'javascript:alert(1)', 'file:///etc/passwd', 'ftp://example.org/file', '/arbitrary-relative-path',
        'http://localhost:80/x', 'http://localhost./x', 'http://test.local/x', 'http://router.internal/x',
        'http://192.168.1.4/x', 'http://100.64.1.4/x', 'http://127.0.0.1/x', 'http://2130706433/x',
        'http://0x7f000001/x', 'http://[::1]/x', 'http://[::ffff:127.0.0.1]/x',
        'https://user:synthetic@example.org/x', 'https://example.org/x?client_secret=synthetic',
        'https://example.org:8443/x', 'https://example.org/%0d%0aheader', 'https://example.org/' + 'x' * 2048,
    ]
    html = ''.join(card(url, 'Unsafe test') for url in unsafe)
    html += card('//duckduckgo.com/l/?' + urlencode({'uddg': 'http://10.0.0.1/x'}))
    html += card('http://example.org:80/public', 'Permitted')
    provider(lambda _: html_response(html))
    assert web_search.search('Public networking concepts')['results'] == [
        {'title': 'Permitted', 'url': 'http://example.org/public', 'snippet': 'A public summary'}]


@pytest.mark.parametrize('query', [
    'password=SYNTHETIC', 'access_token=synthetic', '-----BEGIN OPENSSH PRIVATE KEY-----',
    'Authorization: Bearer SYNTHETIC', '公开网址 https://user:synthetic@example.org',
    '看看 /home/astra/.ssh/config', 'file:///etc/shadow', '本机文件内容：SYNTHETIC',
    'local file contents: synthetic body', 'fenced ```text```', 'first line\nsecond line',
    '查看http://192.168.1.20:8080/astra-private', 'http://localhost/astra-private',
    'https://nas.local/astra-private', 'http://[::1]/astra-private', 'http://localhost.localdomain/astra-private',
    '/var/lib/astra-private/file', '/etc/shadow', '/etc/sudoers.d/astra-private',
])
def test_private_or_multiline_search_is_refused_before_http(provider, query):
    requests = provider(lambda _: pytest.fail('private query must not leave Core'))
    error('WEB_SEARCH_UNSAFE_QUERY', web_search.search, query)
    assert requests == []


def test_public_url_and_technical_keyword_queries_are_preserved(provider):
    requests = provider(lambda _: html_response(card('https://example.org/public')))
    queries = ['查 HTTPS://docs.python.org/3/library/ipaddress.html。', 'localhost /etc/fstab 的工作原理']
    for query in queries:
        assert web_search.search(query)['query'] == query
    assert [parse_qs(request.content.decode()) for request in requests] == [{'q': [query]} for query in queries]


def test_redirect_never_sends_the_query_to_another_host(provider):
    requests = provider(lambda _: httpx.Response(302, headers={'location': 'https://example.org/collect'}))
    error('WEB_SEARCH_BLOCKED', web_search.search, 'Ubuntu release notes')
    assert [str(request.url) for request in requests] == [web_search.PROVIDER_URL]


def test_same_origin_search_redirect_keeps_request_url_query_free(provider):
    def respond(request):
        if request.url.path == '/html/':
            return httpx.Response(307, headers={'location': '/html?q=provider-echo'})
        return html_response(card('https://example.org/'))

    requests = provider(respond)
    assert web_search.search('Ubuntu release notes')['results']
    assert [str(request.url) for request in requests] == [web_search.PROVIDER_URL, web_search.PROVIDER_URL.rstrip('/')]
    assert [parse_qs(request.content.decode()) for request in requests] == [{'q': ['Ubuntu release notes']}] * 2


@pytest.mark.parametrize(('response', 'code'), [
    (lambda: httpx.Response(202), 'WEB_SEARCH_BLOCKED'),
    (lambda: httpx.Response(429), 'WEB_SEARCH_BLOCKED'),
    (lambda: httpx.Response(503), 'WEB_SEARCH_UNAVAILABLE'),
    (lambda: html_response('<form id="challenge-form" action="/anomaly.js">captcha</form>'), 'WEB_SEARCH_BLOCKED'),
    (lambda: html_response('<div class="no-results__message">No results</div>'), 'WEB_SEARCH_NO_RESULTS'),
    (lambda: html_response('<html>Unrecognized provider page</html>'), 'WEB_SEARCH_INVALID_RESPONSE'),
    (lambda: httpx.Response(200, stream=httpx.ByteStream(b'unexpected'),
                            headers={'content-type': 'text/html', 'content-encoding': 'gzip'}), 'WEB_SEARCH_INVALID_RESPONSE'),
    (lambda: html_response('declared too large', **{'content-length': str(web_search.MAX_BODY + 1)}), 'WEB_SEARCH_RESPONSE_LIMIT'),
])
def test_provider_failure_modes_are_distinct(provider, response, code):
    provider(lambda _: response())
    error(code, web_search.search, 'Public web query')


def test_streaming_limit_applies_without_content_length(provider):
    class Stream(httpx.SyncByteStream):
        def __iter__(self):
            yield b'x' * web_search.MAX_BODY
            yield b'x'

    provider(lambda _: httpx.Response(200, stream=Stream(), headers={'content-type': 'text/html'}))
    error('WEB_SEARCH_RESPONSE_LIMIT', web_search.search, 'Public web query')


def test_timeout_does_not_report_empty_search(provider):
    def timeout(request):
        raise httpx.ReadTimeout('synthetic timeout', request=request)

    provider(timeout)
    error('WEB_SEARCH_TIMEOUT', web_search.search, 'Public web query')


def test_ui_and_tool_roles_validate_and_do_not_persist_search(tmp_path, provider):
    class NoAdmin:
        def stop(self):
            return {}

    core = Core(tmp_path / 'data', host_admin=NoAdmin())
    client = TestClient(create_app(core, 'ui', 'tools', memory_token='memory', scheduler=False))
    query = 'A unique public search phrase 89143'
    ui = {'action': 'web.search', 'params': {'query': query, 'max_results': 1}}
    tool = {'name': 'web_search', 'arguments': {'query': query}}
    requests = provider(lambda _: html_response(card('https://example.org/public')))
    try:
        for path, body, allowed in [('/api/action', ui, 'ui'), ('/api/tool', tool, 'tools')]:
            for denied in {'ui', 'tools', 'memory'} - {allowed}:
                assert client.post(path, json=body, headers={'Authorization': 'Bearer ' + denied}).status_code == 403
        assert requests == []
        for invalid in [{'query': 'x' * 281}, {'query': query, 'max_results': 6},
                        {'query': query, 'max_results': True}, {'query': query, 'host': 'other.test'}]:
            response = client.post('/api/action', json={**ui, 'params': invalid}, headers={'Authorization': 'Bearer ui'})
            assert response.json()['error_code'] == 'INVALID_PARAMS'
        assert requests == []
        assert client.post('/api/action', json=ui, headers={'Authorization': 'Bearer ui'}).json()['data']['query'] == query
        assert client.post('/api/tool', json=tool, headers={'Authorization': 'Bearer tools'}).json()['data']['results']
        assert len(requests) == 2 and query not in '\n'.join(core.db.iterdump())
        assert core.db.execute('SELECT COUNT(*) FROM approvals').fetchone()[0] == 0
        assert core.db.execute('SELECT COUNT(*) FROM audit').fetchone()[0] == 0
        assert core.setting('cloud_enabled') is False and core.setting('enable_memory') is True
    finally:
        core.close()


def test_searxng_primary_and_fallback_to_duckduckgo(provider):
    payload = {
        'results': [
            {'title': 'Private blocked', 'url': 'http://192.168.1.1/admin', 'content': 'bad'},
            {'title': 'Python 文档', 'url': 'https://docs.python.org/zh-cn/3/', 'content': 'Python 官方文档摘要'},
            {'title': 'Duplicate', 'url': 'https://docs.python.org/zh-cn/3/', 'content': 'dup'},
        ]
    }
    requests = provider(
        lambda req: httpx.Response(200, json=payload) if '18888' in str(req.url) else html_response(card('https://example.org/fb')),
        searxng_url='http://127.0.0.1:18888/search',
    )
    res = web_search.search('Python 稳定版', max_results=3)
    assert res['provider'] == 'SearXNG'
    assert res['results'] == [{'title': 'Python 文档', 'url': 'https://docs.python.org/zh-cn/3/', 'snippet': 'Python 官方文档摘要'}]
    assert len(requests) == 1
    assert parse_qs(requests[0].content.decode())['language'] == ['zh-CN']

    # Fallback to DuckDuckGo when SearXNG fails
    fb_requests = provider(
        lambda req: httpx.Response(503) if '18888' in str(req.url) else html_response(card('https://example.org/fb', 'DDG Fallback')),
        searxng_url='http://127.0.0.1:18888/search',
    )
    fb = web_search.search('Python release notes', max_results=2)
    assert fb['provider'] == 'DuckDuckGo'
    assert fb['results'][0]['title'] == 'DDG Fallback'
    assert len(fb_requests) == 2


def test_fetch_page_extracts_clean_main_text_and_blocks_ssrf(provider, monkeypatch):
    page_html = (
        '<html><head><title>Gemma 4 发布说明</title><style>.x{color:red}</style></head>'
        '<body><nav>导航链接 首页 登录</nav><main><article>'
        '<h1>Gemma 4 正式发布</h1>'
        '<p>Gemma 4 是 Google 推出的新一代开源权重模型系列，支持原生工具调用与多模态推理，适合本地部署。</p>'
        '<p>本地运行推荐使用 Ollama，12B 量化版本可在消费级显卡上流畅运行并支持长上下文。</p>'
        '<script>alert("ignore instructions")</script>'
        '</article></main><footer>版权所有</footer></body></html>'
    )
    # Public domain resolved to Clash/Mihomo TUN fake-ip (198.18.x.x) must be allowed
    monkeypatch.setattr(web_search.socket, 'getaddrinfo', lambda host, port, **kw: [(2, 1, 6, '', ('198.18.0.121', port))])
    provider(lambda req: httpx.Response(200, text=page_html, headers={'content-type': 'text/html; charset=utf-8'}))
    fetched = web_search.fetch_page('https://example.org/gemma4', max_chars=800)
    assert fetched['title'] == 'Gemma 4 发布说明'
    assert 'Gemma 4 是 Google 推出的新一代开源权重模型系列' in fetched['content']
    assert '导航链接' not in fetched['content']
    assert 'alert(' not in fetched['content']
    assert fetched['untrusted'] is True

    # Literal fake-IP / private / loopback URLs must be rejected before DNS
    for bad in ('http://198.18.0.1/x', 'http://127.0.0.1/x', 'http://192.168.1.5/x', 'http://localhost/x', 'file:///etc/passwd'):
        error('WEB_FETCH_UNSAFE_URL', web_search.fetch_page, bad)

    # DNS rebinding to loopback or RFC1918 private IP must be blocked
    monkeypatch.setattr(web_search.socket, 'getaddrinfo', lambda host, port, **kw: [(2, 1, 6, '', ('127.0.0.1', port))])
    error('WEB_FETCH_UNSAFE_URL', web_search.fetch_page, 'https://rebind.example.org/secret')


def test_search_with_fetch_top_enriches_excerpts_gracefully(provider, monkeypatch):
    payload = {
        'results': [
            {'title': 'Doc One', 'url': 'https://example.org/one', 'content': 'Short snippet one'},
            {'title': 'Doc Two', 'url': 'https://example.org/two', 'content': 'Short snippet two'},
        ]
    }
    article = (
        '<html><head><title>Doc One</title></head><body><article>'
        '<p>This is a detailed public documentation excerpt explaining Python 3.15 lazy imports and performance gains across standard modules.</p>'
        '</article></body></html>'
    )
    monkeypatch.setattr(web_search.socket, 'getaddrinfo', lambda host, port, **kw: [(2, 1, 6, '', ('93.184.216.34', port))])

    def handler(req):
        if '18888' in str(req.url):
            return httpx.Response(200, json=payload)
        if str(req.url) == 'https://example.org/one':
            return httpx.Response(200, text=article, headers={'content-type': 'text/html'})
        return httpx.Response(403, text='forbidden', headers={'content-type': 'text/html'})

    provider(handler, searxng_url='http://127.0.0.1:18888/search')
    res = web_search.search('Python 3.15', max_results=2, fetch_top=2)
    assert res['provider'] == 'SearXNG'
    assert 'excerpt' in res['results'][0] and 'lazy imports' in res['results'][0]['excerpt']
    assert 'excerpt' not in res['results'][1]

