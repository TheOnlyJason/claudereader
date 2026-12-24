#!/usr/bin/env python3
"""Opens the reader and lets it download novels from a link. Run: python3 start.py

The first run installs lightnovel-crawler into .venv next to this file.
Use --update to get a newer crawler, --no-browser to only start the server.
"""
import json
import os
import re
import signal
import subprocess
import sys
import threading
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
VENV = ROOT / '.venv'
PYTHON = VENV / 'bin' / 'python'
DATA = ROOT / 'downloads'
CRAWLER = 'lightnovel-crawler>=4.14,<5'
# The browser keeps one library per address, so the port has to stay the same.
PORT = int(os.environ.get('READER_PORT', 8377))
URL = f'http://localhost:{PORT}/'
HOSTS = {f'localhost:{PORT}', f'127.0.0.1:{PORT}'}
TYPES = {'.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2'}
FILES = {'/' + p.relative_to(ROOT).as_posix(): p
         for p in [ROOT / 'index.html', *ROOT.glob('*.css'), *ROOT.glob('*.js'), *ROOT.glob('fonts/*.woff2')]}
FILES['/'] = ROOT / 'index.html'


def install(update):
    ready = VENV / 'ready'
    if ready.exists() and not update:
        return
    print('Setting up the downloader. This takes a minute or two, only the first time…', flush=True)
    try:
        subprocess.run([sys.executable, '-m', 'venv', str(VENV)], check=True)
        subprocess.run([str(PYTHON), '-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', '--upgrade', CRAWLER], check=True)
    except subprocess.CalledProcessError:
        sys.exit('\nSetup failed; the reason is above. If it mentions ensurepip or venv, on Debian or Ubuntu run:\n'
                 '  sudo apt install python3-venv\nthen start again.')
    ready.touch()


NOTHING_NEW = 'reader: nothing new'   # printed by crawl.py


class Job:
    """One download at a time; it carries on if the page is closed."""

    def __init__(self, url, python=PYTHON, extra=None):
        self.url, self.state, self.message = url, 'running', 'Looking at the page…'
        self.done = self.total = 0
        self.notes, self.file, self.cancelled = [], None, False
        env = {**os.environ, 'LNCRAWL_DATA_PATH': str(DATA), 'NO_COLOR': '1', 'TERM': 'dumb',
               'COLUMNS': '1000', 'PYTHONUTF8': '1', 'PYTHONUNBUFFERED': '1', **(extra or {})}
        self.proc = subprocess.Popen([str(python), str(ROOT / 'crawl.py'), url], env=env, cwd=str(ROOT), start_new_session=True,
                                     stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        threading.Thread(target=self.follow, daemon=True).start()

    def follow(self):
        log, error, nothing_new = [], '', False
        # Universal newlines also split on \r, which is how the progress bars redraw.
        for line in open(self.proc.stdout.fileno(), encoding='utf-8', errors='replace', closefd=False):
            line = line.strip()
            if not line:
                continue
            bar = re.match(r'(Chapters|Images):.*?(\d+)/(\d+) \[', line)
            if bar:
                self.message, self.done, self.total = 'Downloading ' + bar[1].lower(), int(bar[2]), int(bar[3])
                continue
            log.append(line)
            if re.match(r'epub \(.*\): ', line):
                self.file = Path(line.split('): ', 1)[1])
            elif re.search(r'\d+ (chapter|image)\(s\) failed', line):
                self.notes.append(line)
            elif 'Generic crawler (no source' in line:
                found = re.search(r'— (.*?)\. Treat', line)
                self.notes.append('This site isn’t officially supported, so check that nothing is missing'
                                  + (f' ({found[1]})' if found else ''))
            elif line.startswith('reader: empty '):
                count, first = json.loads(line[len('reader: empty '):])
                self.notes.append(f'{count} of the chapters had no text on the site, starting with “{first}”. They are probably paid '
                                  'or not public yet. Use “Check for new chapters” later to pick them up.')
            elif line == NOTHING_NEW:
                nothing_new = True
            elif re.search(r'No chapters to download|found no chapter', line):
                error = 'No chapter list found. Use the link to the novel’s main page, the one that lists its chapters.'
            elif not error and re.match(r'(\w+\.)*\w*(Error|Exception)\b.*: .+', line):
                error = line
        self.proc.wait()
        DATA.mkdir(exist_ok=True)
        (DATA / 'last-download.log').write_text('\n'.join(log), encoding='utf-8')
        if self.cancelled:
            self.state = 'cancelled'
        elif nothing_new:
            self.state = 'none'
        elif self.file and self.file.is_file():
            self.state = 'done'
        else:
            self.message = error[:300] or 'The download failed. Details are in downloads/last-download.log.'
            self.state = 'failed'

    def cancel(self):
        self.cancelled = True
        if self.proc.poll() is None:
            os.killpg(self.proc.pid, signal.SIGTERM)

    def view(self):
        return {k: getattr(self, k) for k in ('url', 'state', 'message', 'done', 'total', 'notes')}


job = None
lock = threading.Lock()


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def reply(self, code, body=b'', kind='application/json'):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        self.send_response(code)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        self.wfile.write(body)

    def allowed(self):
        # Other websites open in the browser must not be able to drive the downloader.
        origin = self.headers.get('Origin')
        if self.headers.get('Host') in HOSTS and (not origin or urlsplit(origin).netloc in HOSTS):
            return True
        self.close_connection = True
        self.reply(403, {'error': 'not allowed'})
        return False

    def do_GET(self):
        if not self.allowed():
            return
        path = urlsplit(self.path).path
        if path == '/api/job':
            self.reply(200, {'reader': 1, 'job': job and job.view()})
        elif path == '/api/file' and job and job.state == 'done':
            self.reply(200, job.file.read_bytes(), 'application/epub+zip')
        elif path in FILES:
            self.reply(200, FILES[path].read_bytes(), TYPES[FILES[path].suffix] + '; charset=utf-8')
        else:
            self.reply(404, {'error': 'not found'})

    def do_POST(self):
        global job
        if not self.allowed():
            return
        body = self.rfile.read(min(int(self.headers.get('Content-Length') or 0), 10000))
        # A form on another site can't send this type, so it can't start a download.
        if self.path != '/api/job' or self.headers.get('Content-Type') != 'application/json':
            return self.reply(400, {'error': 'bad request'})
        try:
            url = json.loads(body)['url']
            valid = urlsplit(url).scheme in ('http', 'https') and bool(urlsplit(url).hostname)
        except (ValueError, KeyError, TypeError, AttributeError):
            valid = False
        if not valid:
            return self.reply(400, {'error': 'That isn’t a web link.'})
        with lock:
            if job and job.state == 'running':
                return self.reply(409, {'error': 'Another download is still running.'})
            job = Job(url)
        self.reply(200, {'job': job.view()})

    def do_DELETE(self):
        global job
        if not self.allowed():
            return
        with lock:
            if job:
                job.cancel()
            job = None
        self.reply(200, {})

    def log_message(self, *args):
        pass


def already_running():
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        return json.load(opener.open(URL + 'api/job', timeout=2)).get('reader') == 1
    except (OSError, ValueError, AttributeError):
        return False


def main():
    if sys.version_info < (3, 9):
        sys.exit('Python 3.9 or newer is needed.')
    show = '--no-browser' not in sys.argv
    if already_running():
        print(f'The reader is already running at {URL}')
        return show and webbrowser.open(URL)
    install('--update' in sys.argv)
    try:
        server = ThreadingHTTPServer(('127.0.0.1', PORT), Handler)
    except OSError as e:
        sys.exit(f'Could not start on port {PORT}: {e}')
    server.daemon_threads = True
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    print(f'Reader is open at {URL}\nLeave this running while you read. Press Ctrl+C to stop.', flush=True)
    if show:
        threading.Thread(target=webbrowser.open, args=(URL,), daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print()
    finally:
        if job:
            job.cancel()


if __name__ == '__main__':
    main()
