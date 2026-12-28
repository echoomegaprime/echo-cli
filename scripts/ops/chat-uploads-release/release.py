"""Put "files and photos in chat" (PR #226) on the live echoomegaprime.com release, 232cb4b plus its hand-applied fixes.

Usage: python3 release.py check | publish | rollback

check     reads only: every live file is the one this was built for, and the on-prem model can read a picture.
publish   check, back up, write, restart echo-prime-web, verify; puts everything back by itself when a step fails.
rollback  restore the newest backup and restart.
Files that were fixed by hand on the host (server.js, both workspace.js) are edited in place, never replaced.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
PROD = Path(os.environ.get('PRIME_PROD', '/home/forge/prime-prod'))
APP, CONFIG, BACKUPS = PROD / 'app', PROD / 'prime.prod.json', PROD / 'chat-uploads-backups'
WEB = os.environ.get('PRIME_WEB', 'http://127.0.0.1:8776')
RESTART = json.loads(os.environ.get('PRIME_RESTART', '["sudo", "-n", "systemctl", "restart", "echo-prime-web"]'))
VISION = {'url': os.environ.get('PRIME_VISION', 'http://127.0.0.1:18743'), 'model': 'nexus-prime',
          'keyFile': os.environ.get('PRIME_VISION_KEY', '/home/forge/nexus-prime/inference.key')}
UI = 'ui/echo-prime/'
# live path -> (git blob id it must have now, payload file)
REPLACE = {'dist/prime/hub.js': ('e2a0488aa5810c40d22667b3ba21be36b936a15c', 'hub.js'),
 'dist/prime/uploads.js': ('123ce5f2037a7e915337c6c5dd396d809618c310', 'uploads.js'),
 'ui/echo-prime/app.js': ('cce6dae59065c9025788cd423228ce75e088bf08', 'ui-app.js'),
 'ui/echo-prime/composer.css': ('1b45b180a8d8c0bf6dd05440345c6230437f4b02', 'ui-composer.css'),
 'ui/echo-prime/composer.js': ('0e3165d21d17dcaaf8fdb92fd9df332b2269073f', 'ui-composer.js'),
 'ui/echo-prime/library.js': ('2281d107c41daf8ab5aa7de19de4a3762bf33902', 'ui-library.js'),
 'ui/echo-prime/media-router.js': ('e22bd744d8583833c6de763e539b6c96feada99b', 'ui-media-router.js')}
CREATE = {'dist/prime/vision.js': 'vision.js', 'dist/deadline.js': 'deadline.js'}
# live path -> (git blob id it must have now, [(old text, new text)])
EDIT = {'dist/prime/server.js': ('016a649cfe4541526929acba8745c1a3682492de',
                          [('                        send(201, await uploadStore.handleUpload(req, uid));\n',
                            '                        const meta = await uploadStore.handleUpload(req, uid);\n'
                            "                        if (req.headers['x-upload-purpose'] === 'chat')\n"
                            '                            uploadStore.prepareForChat(uid, meta);\n'
                            '                        send(201, meta);\n')]),
 'dist/prime/workspace.js': ('f09c383f07c8f1bec34d00779476c841b49202d8',
                             [("import { randomUUID, timingSafeEqual } from 'node:crypto';\n",
                               "import { randomUUID, timingSafeEqual } from 'node:crypto';\nimport { IMAGE_TURN_BUDGET_MS } from './vision.js';\nimport { deadlineSignal } from '../deadline.js';\n"),
                              ('const libraryIds = [], blocks = [];', 'const libraryIds = [], blocks = [], budget = deadlineSignal(IMAGE_TURN_BUDGET_MS, signal);'),
                              ('await this.uploads.extractForChat(session.user.uid, item);', 'await this.uploads.extractForChat(session.user.uid, item, { signal: budget });')]),
 'ui/echo-prime/workspace.js': ('779571fa09ba6761a473e38d5d856e106be08776',
                                [(' async function send(text){\n',
                                  ' // Attached files belong to one message: once it was sent they are let go, so the next message does not carry them again.\n'
                                  ' // A turn that failed or was cancelled keeps them for the retry, and a file attached meanwhile waits for the next message.\n'
                                  ' async function send(text){\n'
                                  '  const carried=[...state.attachments],outcome=await sendTurn(text);\n'
                                  '  if(outcome?.sent===true&&carried.length){for(const id of carried)state.attachments.delete(id);updateContext();}\n'
                                  '  return outcome;\n'
                                  ' }\n'
                                  ' async function sendTurn(text){\n'),
                                 ("  if(!state.chat)await newChat();if(!state.chat)return {handled:true,sent:false,detail:'Conversation was not created.'};\n",
                                  '  if(!state.chat){\n'
                                  '   // Starting the conversation clears the page, files included; these were attached for the message being sent.\n'
                                  '   const waiting=[...state.attachments],account=state.accountEpoch;\n'
                                  '   await newChat();\n'
                                  '   if(state.chat&&account===state.accountEpoch&&waiting.length){for(const id of waiting)state.attachments.add(id);updateContext();}\n'
                                  '  }\n'
                                  "  if(!state.chat)return {handled:true,sent:false,detail:'Conversation was not created.'};\n"),
                                 ("else if(!meta||type==='application/pdf')unknown=true;}",
                                  "else if(type.startsWith('image/'))known+=Math.min(3500,Math.floor(7200/ids.length));else if(!meta||type==='application/pdf')unknown=true;}")])}


def blob(data: bytes) -> str:
    return hashlib.sha1(b'blob %d\0' % len(data) + data).hexdigest()


def planned() -> dict[str, bytes]:
    out: dict[str, bytes] = {}
    for name, (expected, source) in REPLACE.items():
        if blob((APP / name).read_bytes()) != expected:
            raise SystemExit(f'{name} changed on the host since this release was built; nothing written')
        out[name] = (HERE / 'payload' / source).read_bytes()
    for name, source in CREATE.items():
        out[name] = (HERE / 'payload' / source).read_bytes()
        # An earlier publish that was rolled back leaves these two behind, unused.
        if (APP / name).exists() and (APP / name).read_bytes() != out[name]:
            raise SystemExit(f'{name} already exists on the host with other contents; nothing written')
    for name, (expected, edits) in EDIT.items():
        data = (APP / name).read_bytes()
        if blob(data) != expected:
            raise SystemExit(f'{name} changed on the host since this release was built; nothing written')
        text = data.decode('utf-8')
        for old, new in edits:
            if text.count(old) != 1:
                raise SystemExit(f'{name}: expected text found {text.count(old)} times; nothing written')
            text = text.replace(old, new)
        out[name] = text.encode('utf-8')
    return out


def new_config() -> bytes:
    settings = json.loads(CONFIG.read_text(encoding='utf-8'))
    if set(settings.get('uploads', {})) - {'root', 'maxBytes', 'types'} or 'uploads' not in settings:
        raise SystemExit('prime.prod.json uploads section is not the expected one; nothing written')
    settings['uploads']['vision'] = VISION
    return (json.dumps(settings, indent=2) + '\n').encode('utf-8')


def probe() -> str:
    picture = base64.b64encode((HERE / 'payload' / 'probe.png').read_bytes()).decode()
    body = {'model': VISION['model'], 'stream': False, 'temperature': 0.1, 'max_tokens': 200,
            'chat_template_kwargs': {'enable_thinking': False},
            'messages': [{'role': 'user', 'content': [
                {'type': 'text', 'text': 'Copy the text in this picture, then name the colour of the circle.'},
                {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,' + picture}}]}]}
    request = urllib.request.Request(VISION['url'] + '/v1/chat/completions', json.dumps(body).encode(), {
        'content-type': 'application/json', 'authorization': 'Bearer ' + Path(VISION['keyFile']).read_text().strip()})
    with urllib.request.urlopen(request, timeout=120) as response:
        answer = json.load(response)['choices'][0]['message']['content']
    if '4471' not in answer or 'red' not in answer.lower():
        raise SystemExit(f'the model did not read the test picture (RIG 4471, red circle): {answer[:300]!r}')
    return answer.strip()[:300]


def write(target: Path, data: bytes) -> None:
    temporary = target.with_name(target.name + '.new')
    temporary.write_bytes(data)
    if target.exists():
        shutil.copymode(target, temporary)
    temporary.replace(target)


def verify(files: dict[str, bytes]) -> None:
    headers = {'Host': 'echoomegaprime.com'}
    last = 'no answer'
    for _ in range(30):
        time.sleep(1)
        try:
            with urllib.request.urlopen(urllib.request.Request(WEB + '/', headers=headers), timeout=5) as response:
                cookie = response.headers['set-cookie'].split(';')[0]
            session = urllib.request.Request(WEB + '/api/session', headers={**headers, 'cookie': cookie, 'x-prime-request': '1'})
            with urllib.request.urlopen(session, timeout=10) as response:
                if json.load(response).get('workspaceConfigured') is not True:
                    raise RuntimeError('Workspace is not connected')
            for name, data in files.items():
                if name.startswith(UI):
                    with urllib.request.urlopen(urllib.request.Request(WEB + '/' + name[len(UI):], headers=headers), timeout=5) as response:
                        if response.read() != data:
                            raise RuntimeError(f'{name} is not the served one')
            return
        except Exception as error:  # the service is still starting, or is broken: the last reason is reported
            last = f'{type(error).__name__}: {error}'
    raise RuntimeError('echo-prime-web did not come back healthy: ' + last)


def restore(backup: Path) -> None:
    for name in json.loads((backup / 'manifest.json').read_text())['files']:
        write(APP / name, (backup / name).read_bytes())
    write(CONFIG, (backup / CONFIG.name).read_bytes())
    # vision.js and deadline.js stay: nothing loads them once the other files are back.
    subprocess.run(RESTART, check=True)
    verify({})


def restartable() -> None:
    """A restart that systemd refuses is an outage that no rollback of the app files can undo."""
    if RESTART[-2:-1] != ['restart']:
        return
    shown = subprocess.run(['systemctl', 'show', RESTART[-1], '-p', 'EnvironmentFiles', '--value'], check=True, capture_output=True, text=True).stdout
    for line in shown.splitlines():
        name, _, flags = line.partition(' (ignore_errors=')
        if name and flags.startswith('no') and not os.access(name, os.R_OK):
            raise SystemExit(f'{RESTART[-1]} cannot be restarted: its environment file {name} is missing; nothing written')


def check() -> dict:
    restartable()
    files = planned()
    new_config()
    return {'files': sorted(files), 'model_read': probe()}


def publish() -> dict:
    restartable()
    files, config = planned(), new_config()
    read = probe()
    backup = BACKUPS / time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())
    existing = [name for name in files if name not in CREATE]
    for name in existing:
        (backup / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(APP / name, backup / name)
    shutil.copy2(CONFIG, backup / CONFIG.name)
    (backup / 'manifest.json').write_text(json.dumps({'files': existing}))
    try:
        for name, data in files.items():
            write(APP / name, data)
        for name in files:
            if name.startswith('dist/'):
                subprocess.run(['node', '--check', str(APP / name)], check=True, capture_output=True)
        write(CONFIG, config)
        subprocess.run(RESTART, check=True)
        verify(files)
    except BaseException as error:
        restore(backup)
        raise SystemExit(f'publish failed and the previous release is back and healthy: {error}') from error
    return {'published': sorted(files), 'backup': str(backup), 'model_read': read}


def rollback() -> dict:
    backup = sorted(path for path in BACKUPS.iterdir() if (path / 'manifest.json').exists())[-1]
    restore(backup)
    return {'restored': str(backup)}


if __name__ == '__main__':
    actions = {'check': check, 'publish': publish, 'rollback': rollback}
    if len(sys.argv) != 2 or sys.argv[1] not in actions:
        raise SystemExit(__doc__)
    print(json.dumps(actions[sys.argv[1]](), indent=1))
