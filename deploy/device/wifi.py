"""Puts a device on the home Wi-Fi without a screen or keyboard.

When it has no network, the device opens a Wi-Fi of its own called Pitch In Setup. A phone joins that, gets an address
from the device (NetworkManager hands them out), and any page it opens leads here: pick your Wi-Fi, type its password.
A device that knows a network waits five minutes first, because after a power cut a router starts slower than a Pi.
"""
import html, http.server, os, subprocess, threading, time
from urllib.parse import parse_qs

HOME = os.environ.get('PITCHIN_HOME', '/opt/pitchin')
PORT = int(os.environ.get('WIFI_PORT', '80'))
OURS, ADDRESS, NAME = 'pitchin-setup', '10.42.0.1', 'Pitch In Setup'
KNOWN_WAIT = int(os.environ.get('KNOWN_WAIT', '300'))
NEW_WAIT = int(os.environ.get('NEW_WAIT', '45'))
OPEN_FOR = 600  # then a known network gets another try


def run(*args):
    done = subprocess.run(args, capture_output=True, text=True)
    return done.returncode == 0, done.stdout


def rows(*args):
    """nmcli -t separates with : and writes a real one as \\:"""
    found = []
    for line in run('nmcli', '-t', *args)[1].splitlines():
        cells, cell, chars = [], '', iter(line)
        for c in chars:
            if c == '\\':
                cell += next(chars, '')
            elif c == ':':
                cells.append(cell)
                cell = ''
            else:
                cell += c
        found.append(cells + [cell])
    return found


def connected():
    return any(kind in ('ethernet', 'wifi') and state == 'connected' and name != OURS
               for kind, state, name in rows('-f', 'TYPE,STATE,CONNECTION', 'device'))


def has_wifi():
    return any(kind == 'wifi' for [kind] in rows('-f', 'TYPE', 'device'))


def knows_one():
    return any(kind == '802-11-wireless' and name != OURS for name, kind in rows('-f', 'NAME,TYPE', 'connection', 'show'))


def nearby():
    """The names of the networks in reach, strongest first."""
    seen = {}
    for ssid, signal in rows('-f', 'SSID,SIGNAL', 'device', 'wifi', 'list', '--rescan', 'yes'):
        if ssid and ssid != NAME:
            seen[ssid] = max(seen.get(ssid, 0), int(signal or 0))
    return sorted(seen, key=seen.get, reverse=True)


def join(ssid, password):
    run('nmcli', 'connection', 'delete', 'pitchin-new')
    ok, _ = run('nmcli', '--wait', '45', 'device', 'wifi', 'connect', ssid,
                *(['password', password] if password else []), 'name', 'pitchin-new', 'hidden', 'yes')
    if ok:
        run('nmcli', 'connection', 'modify', 'pitchin-new', 'connection.id', 'Wi-Fi ' + ssid)
    else:
        run('nmcli', 'connection', 'delete', 'pitchin-new')
    return ok


PAGE = '''<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pitch In setup</title><style>
body{margin:0;background:#dceeed;color:#0e3140;font:17px/1.5 system-ui,sans-serif}
main{max-width:420px;margin:32px auto;padding:24px;background:#fff;border-radius:18px;box-sizing:border-box}
h1{margin:0 0 8px;font-size:26px}label{display:block;margin:16px 0;font-weight:600}
input,select{display:block;width:100%%;box-sizing:border-box;margin-top:6px;padding:12px;min-height:48px;font:inherit;border:2px solid #7f979d;border-radius:12px;background:#fff;color:inherit}
button{width:100%%;min-height:52px;border:0;border-radius:14px;background:#bf4430;color:#fff;font:inherit;font-weight:700}
.err{color:#8c1d3f;font-weight:600}@media(max-width:460px){main{margin:16px}}</style><main>%s</main></html>'''


class Setup:
    """What the page and the loop below tell each other."""
    def __init__(self, networks, problem=''):
        self.networks, self.problem = networks, problem
        self.choice, self.chosen, self.last_seen = None, threading.Event(), 0

    def form(self, problem):
        options = ''.join(f'<option>{html.escape(n)}</option>' for n in self.networks)
        error = f'<p class="err" role="alert">{html.escape(problem)}</p>' if problem else ''
        return PAGE % f'''<h1>Connect to your Wi-Fi</h1><p>Then everyone at home can open Pitch In.</p>{error}
<form method="post" action="/join"><label>Your Wi-Fi<select name="ssid">{options}<option value="">Another one</option></select></label>
<label>Its name, if it is not in the list<input name="other" maxlength="32" autocomplete="off" autocapitalize="none"></label>
<label>Wi-Fi password<input name="password" type="password" maxlength="63" autocomplete="off"></label>
<button>Connect</button></form>'''


def handler(setup):
    class Page(http.server.BaseHTTPRequestHandler):
        timeout = 20

        def answer(self, page, code=200):
            body = page.encode()
            self.send_response(code)
            for name, value in (('content-type', 'text/html; charset=utf-8'), ('content-length', str(len(body))),
                                ('cache-control', 'no-store')):
                self.send_header(name, value)
            self.end_headers()
            self.wfile.write(body)

        def elsewhere(self):
            """Phones check for internet by opening a page they know. Sending them here makes the setup page pop up."""
            host = (self.headers.get('host') or '').split(':')[0]
            if host in (ADDRESS, '127.0.0.1'):
                return False
            self.send_response(302)
            self.send_header('location', f'http://{ADDRESS}/')
            self.send_header('content-length', '0')
            self.end_headers()
            return True

        def do_GET(self):
            setup.last_seen = time.monotonic()
            if not self.elsewhere():
                self.answer(setup.form(setup.problem))

        def do_POST(self):
            setup.last_seen = time.monotonic()
            size = int(self.headers.get('content-length') or 0)
            if self.elsewhere() or not 0 <= size <= 2000:
                return
            sent = parse_qs(self.rfile.read(size).decode('utf-8', 'replace'))
            get = lambda name: sent.get(name, [''])[0]
            ssid, password = get('ssid') or get('other').strip(), get('password')
            if not ssid or len(ssid.encode()) > 32 or ssid.startswith('-'):
                return self.answer(setup.form('Choose your Wi-Fi, or type its name.'))
            if password and len(password) < 8:
                return self.answer(setup.form('A Wi-Fi password has at least 8 characters.'))
            name = html.escape(os.uname().nodename.split('.')[0])
            self.answer(PAGE % f'''<h1>Connecting to {html.escape(ssid)}</h1><p>Put this phone back on your own Wi-Fi. In a minute or two, open
<b>http://{name}.local</b></p><p>If it does not open, look for the Wi-Fi called {NAME} again. The password may have had a typo.</p>''')
            setup.choice = (ssid, password)
            setup.chosen.set()

        def log_message(self, *_):
            pass  # never write what people type to the log

    return Page


def open_setup():
    """Opens our own Wi-Fi until the device is on a network, or for a while when it knows one that may come back."""
    print('No network. Opening the setup Wi-Fi.', flush=True)
    run('sh', HOME + '/run', 'stop')  # frees the web address. Nobody can reach the app without a network anyway
    known, problem = knows_one(), ''
    networks = nearby()
    password = open(HOME + '/wifi-password').read().strip()
    run('nmcli', 'connection', 'delete', OURS)
    run('nmcli', 'connection', 'add', 'type', 'wifi', 'ifname', '*', 'con-name', OURS, 'autoconnect', 'no', 'ssid', NAME,
        '802-11-wireless.mode', 'ap', '802-11-wireless.band', 'bg', 'ipv4.method', 'shared', 'ipv4.addresses', ADDRESS + '/24',
        'ipv6.method', 'disabled', 'wifi-sec.key-mgmt', 'wpa-psk', 'wifi-sec.psk', password)
    try:
        while True:
            run('nmcli', 'connection', 'up', OURS)
            setup = Setup(networks, problem)
            server = http.server.ThreadingHTTPServer(('', PORT), handler(setup))
            threading.Thread(target=server.serve_forever, daemon=True).start()
            opened = time.monotonic()
            while not setup.chosen.wait(5):
                idle = time.monotonic() - max(opened, setup.last_seen)
                if connected() or (known and idle > OPEN_FOR):
                    break
            time.sleep(2 if setup.choice else 0)  # so the phone gets the last page
            server.shutdown()
            server.server_close()
            run('nmcli', 'connection', 'down', OURS)
            if not setup.choice:
                return
            if join(*setup.choice):
                print('Connected.', flush=True)
                return
            problem = f'Could not connect to {setup.choice[0]}. Check the password and try again.'
            networks = nearby() or networks
    finally:
        run('nmcli', 'connection', 'delete', OURS)
        run('sh', HOME + '/run', 'start')


def main():
    since = time.monotonic()
    while True:
        if connected():
            since = time.monotonic()
        elif time.monotonic() - since > (KNOWN_WAIT if knows_one() else NEW_WAIT) and has_wifi():
            open_setup()
            since = time.monotonic()
        time.sleep(5)


if __name__ == '__main__':
    main()
