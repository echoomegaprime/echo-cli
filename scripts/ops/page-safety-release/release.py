"""Put "page safety" on the live echoomegaprime.com release, after chat-uploads-release.

Usage: python3 release.py check | publish | rollback

- The page names its scripts with a version of their contents, so a browser never runs a cached older one after a release.
- The Lyra bridge credential moves from the public page into a file only this host reads, and /inject serves the signed-in
  primary owner only. Lyra's bridge and embed are not changed.
Back-up, verification and automatic rollback are those of ../chat-uploads-release/release.py.
"""
from __future__ import annotations

import importlib.util
import json
import os
import re
import sys
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('base', HERE.parent / 'chat-uploads-release' / 'release.py')
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)

TOKEN = base.PROD / 'inject-surface.token'
INJECT = {'url': os.environ.get('PRIME_INJECT', 'http://127.0.0.1:8960'), 'surface': 'echo-prime', 'tokenFile': str(TOKEN)}
base.HERE, base.BACKUPS, base.EDIT = HERE, base.PROD / 'page-safety-backups', {}
base.REPLACE = {'dist/prime/server.js': ('541ae1f2131e1fa7aeedc0038e704013b5660c9d', 'server.js'),
                'dist/prime/commands.js': ('9e17bb53f8e5c6061264655cf45bf396a07399f7', 'commands.js'),
                'ui/echo-prime/index.html': ('9965500a7895f04e3158dbad897f808ce468bdae', 'index.html'),
                'ui/echo-prime/sw.js': ('e8c32b3b508b3514a8601258b901cfe0ec6d0e42', 'sw.js')}
base.CREATE = {'dist/prime/inject.js': 'inject.js', 'ui/echo-prime/lyra-connect.js': 'lyra-connect.js'}


def credential() -> str:
    """The one on the live page now; it is written to TOKEN and never printed."""
    found = re.search(r'id="lyra-inject-config">(\{[^<]*\})<', (base.APP / 'ui/echo-prime/index.html').read_text(encoding='utf-8'))
    token = json.loads(found.group(1)).get('token', '') if found else ''
    if len(token) < 32:
        raise SystemExit('the live page carries no bridge credential; nothing written')
    return token


def new_config() -> bytes:
    token = credential()
    settings = json.loads(base.CONFIG.read_text(encoding='utf-8'))
    if 'inject' in settings:
        raise SystemExit('prime.prod.json already has an inject section; nothing written')
    call = urllib.request.Request(INJECT['url'] + '/api/surface/events', b'{"events":[]}', {
        'content-type': 'application/json', 'x-inject-surface': INJECT['surface'], 'x-inject-token': token})
    with urllib.request.urlopen(call, timeout=10) as answer:
        if json.load(answer).get('ok') is not True:
            raise SystemExit('the bridge did not accept the credential; nothing written')
    settings['inject'] = INJECT
    return (json.dumps(settings, indent=2) + '\n').encode('utf-8')


def verify(files: dict[str, bytes]) -> None:
    page = files.get(base.UI + 'index.html')
    plain_verify({name: data for name, data in files.items() if name != base.UI + 'index.html'})
    if page is None:
        return
    headers = {'Host': 'echoomegaprime.com'}
    with urllib.request.urlopen(urllib.request.Request(base.WEB + '/', headers=headers), timeout=10) as response:
        html, cookie = response.read().decode('utf-8'), response.headers['set-cookie'].split(';')[0]
    token = TOKEN.read_text().strip()
    if token in html or re.sub(r'\?v=[0-9a-f]{12}(?=")', '', html).encode('utf-8') != page:
        raise RuntimeError('the served page is not the new one')
    unversioned = [name for name, version in re.findall(r'<(?:script|link)\b[^>]*?\s(?:src|href)="([^":?#]+\.(?:js|css))(\?v=)?', html) if not version]
    if unversioned:
        raise RuntimeError(f'page files without a version: {unversioned}')
    # A stranger holding the old credential gets the stand-down answer, not the bridge.
    poll = urllib.request.Request(base.WEB + '/inject/api/surface/poll', headers={**headers, 'cookie': cookie, 'x-inject-surface': 'echo-prime', 'x-inject-token': token})
    with urllib.request.urlopen(poll, timeout=10) as response:
        if json.load(response) != {'revoked': True, 'actions': []}:
            raise RuntimeError('/inject still answers a visitor who is not signed in')


def publish() -> dict:
    token = credential()  # read before the file is opened: a refused second publish must not empty it
    with os.fdopen(os.open(TOKEN, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w') as file:
        file.write(token + '\n')
    return base.publish()


plain_verify, base.verify, base.new_config, base.probe = base.verify, verify, new_config, lambda: 'not used'

if __name__ == '__main__':
    actions = {'check': base.check, 'publish': publish, 'rollback': base.rollback}
    if len(sys.argv) != 2 or sys.argv[1] not in actions:
        raise SystemExit(__doc__)
    print(json.dumps(actions[sys.argv[1]](), indent=1))
