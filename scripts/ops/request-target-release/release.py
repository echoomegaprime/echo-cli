"""Put the malformed-request fix on the live echoomegaprime.com release, after model-lanes-release.

Usage: python3 release.py check | publish | rollback

A request for // ended the server process for everyone, from any visitor. It now answers 400.
"""
from __future__ import annotations

import http.client
import importlib.util
import json
import sys
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('base', HERE.parent / 'chat-uploads-release' / 'release.py')
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
base.HERE, base.BACKUPS, base.EDIT, base.CREATE = HERE, base.PROD / 'request-target-backups', {}, {}
base.REPLACE = {'dist/prime/server.js': ('d2366bbe8d81621643b415b58b49639757bcf65a', 'server.js')}
base.new_config, base.probe = base.CONFIG.read_bytes, lambda: 'not used'
plain_verify = base.verify


def verify(files: dict[str, bytes]) -> None:
    plain_verify(files)
    if files:
        connection = http.client.HTTPConnection(urlsplit(base.WEB).netloc, timeout=10)
        connection.request('GET', '//', headers={'Host': 'echoomegaprime.com'})
        if connection.getresponse().status != 400:
            raise RuntimeError('a malformed request is not answered with 400')
        plain_verify(files)


base.verify = verify

if __name__ == '__main__':
    actions = {'check': base.check, 'publish': base.publish, 'rollback': base.rollback}
    if len(sys.argv) != 2 or sys.argv[1] not in actions:
        raise SystemExit(__doc__)
    print(json.dumps(actions[sys.argv[1]](), indent=1))
