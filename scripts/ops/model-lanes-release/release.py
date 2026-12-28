"""Put "model lanes" on the live echoomegaprime.com release, after page-safety-release.

Usage: python3 release.py check | publish | rollback

GPT and Gemini failed every turn on the Prime host: codex's own settings name a model that does not exist, and Google withdrew
the site's Gemini default. The site now names both models in its own configuration (codex's settings, shared with other tools,
are not touched), and a failed turn shows the CLI's reason. Back-up, verification and rollback are ../chat-uploads-release's.
"""
from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('base', HERE.parent / 'chat-uploads-release' / 'release.py')
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)

GPT, GEMINI = 'gpt-5.6-sol', 'gemini-4-hydrogen-medium'
ASK = 'Reply with the single word READY.'
base.HERE, base.BACKUPS, base.EDIT, base.CREATE = HERE, base.PROD / 'model-lanes-backups', {}, {}
base.REPLACE = {'dist/code/providers.js': ('f91bd70f288fb77c747827586b549451711166e7', 'providers.js'),
                'dist/prime/build.js': ('16106ba059e9a1dc30eeb65e5f3403c17c150879', 'build.js')}


def new_config() -> bytes:
    settings = json.loads(base.CONFIG.read_text(encoding='utf-8'))
    if 'cli' in settings['models'] or 'models' in settings['build']:
        raise SystemExit('prime.prod.json already names CLI models; nothing written')
    settings['models']['cli'] = {'gpt': {'model': GPT}, 'argon': {'model': GEMINI}}
    settings['build']['models'] = {'gpt': GPT}
    return (json.dumps(settings, indent=2) + '\n').encode('utf-8')


def probe() -> str:
    """Both models answer on this host's own sign-ins."""
    commands = {GPT: ['codex', 'exec', '--json', '--ephemeral', '--skip-git-repo-check', '-s', 'read-only', '-m', GPT],
                GEMINI: ['agy', '--output-format', 'json', '--mode', 'plan', '--model', GEMINI, '--print-timeout', '60s', '-p=' + ASK]}
    for model, command in commands.items():
        with tempfile.TemporaryDirectory(prefix='model-lanes-') as folder:
            done = subprocess.run(command, input=ASK, capture_output=True, text=True, timeout=90, cwd=folder)
        if done.returncode or 'READY' not in done.stdout:
            raise SystemExit(f'{model} did not answer (exit {done.returncode}); nothing written')
    return 'both answered'


base.new_config, base.probe = new_config, probe

if __name__ == '__main__':
    actions = {'check': base.check, 'publish': base.publish, 'rollback': base.rollback}
    if len(sys.argv) != 2 or sys.argv[1] not in actions:
        raise SystemExit(__doc__)
    print(json.dumps(actions[sys.argv[1]](), indent=1))
