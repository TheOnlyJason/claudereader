"""The online downloader, run by .github/workflows/download.yml.

Takes the waiting download from Supabase, crawls it and uploads the EPUB. GitHub vouches for
this job with a short-lived token, so no Supabase password is stored on GitHub. The repository's
logs are public: never print links, titles or crawler output here.
"""
import json
import os
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

from start import Job

API = os.environ['READER_API']


def request(url, data=None, headers=None, method=None):
    req = urllib.request.Request(url, data=data, headers=headers or {}, method=method)
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()


def call(action, **body):
    for attempt in range(5):
        try:
            token = json.loads(request(os.environ['ACTIONS_ID_TOKEN_REQUEST_URL'] + '&audience=reader',
                                       headers={'Authorization': 'Bearer ' + os.environ['ACTIONS_ID_TOKEN_REQUEST_TOKEN']}))['value']
            return json.loads(request(API, json.dumps({'action': action, **body}).encode(),
                                      {'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'}))
        except (OSError, ValueError) as e:
            if attempt == 4 or (isinstance(e, urllib.error.HTTPError) and e.code < 500):
                raise
            time.sleep(2 ** attempt)


def main():
    task = call('claim')['job']
    if not task:
        return print('Nothing to download.')
    print('Downloading…', flush=True)
    update = lambda **fields: call('update', id=task['id'], fields=fields)['active']
    try:
        exchange = Path(tempfile.mkdtemp()) / 'titles.json'
        exchange.write_text(json.dumps(task['have']), encoding='utf-8')
        job = Job(task['url'], python=sys.executable, extra={'READER_EXCHANGE': str(exchange)})
        while job.state == 'running':
            if not update(message=job.message, done=job.done, total=job.total):
                job.cancel()
                return print('Cancelled.')
            for _ in range(10):
                if job.state == 'running':
                    time.sleep(0.5)
        if job.state == 'done':
            update(message='Saving…', done=0, total=0)
            request(call('upload', id=task['id'])['url'], job.file.read_bytes(), {'Content-Type': 'application/epub+zip'}, 'PUT')
            update(state='done', notes=job.notes, titles=json.loads(exchange.read_text(encoding='utf-8')))
        elif job.state == 'none':
            update(state='none')
        else:
            message = job.message
            if 'last-download.log' in message:
                message = 'The download failed. The site may be blocking online downloaders.'
            update(state='failed', message=message)
        print('Finished:', job.state)
    except Exception as e:
        update(state='failed', message='The downloader ran into a problem. Try again in a few minutes.')
        sys.exit(f'Failed: {type(e).__name__}')


if __name__ == '__main__':
    main()
