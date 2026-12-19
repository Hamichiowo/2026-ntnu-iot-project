"""Internal, no-public-port upload guard. Never stores user originals beyond one request."""
import base64
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import socket
import struct
import subprocess
import sys
import tempfile
import threading

HOST = os.environ.get('CLAMD_HOST', 'candidate-av')
PORT = int(os.environ.get('CLAMD_PORT', '3310'))
MAX_BYTES = 8 * 1024 * 1024
slot = threading.BoundedSemaphore(1)

class UnsafeImage(Exception):
    pass

def command(command_bytes, payload=None):
    with socket.create_connection((HOST, PORT), timeout=5) as sock:
        sock.settimeout(15)
        sock.sendall(command_bytes + b'\0')
        if payload is not None:
            for offset in range(0, len(payload), 65536):
                chunk = payload[offset:offset + 65536]
                sock.sendall(struct.pack('!I', len(chunk)) + chunk)
            sock.sendall(struct.pack('!I', 0))
        result = bytearray()
        while b'\0' not in result:
            block = sock.recv(1024)
            if not block:
                break
            result.extend(block)
            if len(result) > 4096:
                raise RuntimeError('scanner protocol error')
        return bytes(result).rstrip(b'\0\r\n').decode('utf-8', errors='strict')

def scanner_version():
    version = command(b'zVERSION')
    parts = version.split('/')
    if len(parts) != 3 or not parts[0].startswith('ClamAV '):
        raise RuntimeError('scanner version unavailable')
    built = datetime.strptime(parts[2], '%a %b %d %H:%M:%S %Y').replace(tzinfo=timezone.utc)
    age = (datetime.now(timezone.utc) - built).total_seconds()
    if age < -86400 or age > 7 * 86400:
        raise RuntimeError('scanner definitions stale')
    return version

def scan(data):
    answer = command(b'zINSTREAM', data)
    if answer.endswith(' FOUND'):
        raise UnsafeImage('unsafe image')
    if answer != 'stream: OK':
        raise RuntimeError('scanner did not confirm clean')

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass  # Do not log filenames, photo bodies, or user data.

    def respond(self, status, body):
        encoded = json.dumps(body).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(encoded)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(encoded)

    def do_GET(self):
        if self.path != '/health':
            return self.respond(404, {'error': 'not found'})
        try:
            version = scanner_version()
            return self.respond(200, {'ready': True, 'scanner': version})
        except Exception:
            return self.respond(503, {'ready': False})

    def do_POST(self):
        if self.path != '/sanitize':
            return self.respond(404, {'error': 'not found'})
        if self.headers.get('Transfer-Encoding'):
            return self.respond(400, {'error': 'invalid transfer encoding'})
        try:
            length = int(self.headers.get('Content-Length', '0'))
        except ValueError:
            return self.respond(400, {'error': 'invalid length'})
        if not 0 < length <= MAX_BYTES:
            return self.respond(413, {'error': 'image size limit'})
        if not slot.acquire(blocking=False):
            return self.respond(429, {'error': 'scanner busy'})
        try:
            self.connection.settimeout(10)
            version = scanner_version()
            raw = self.rfile.read(length)
            if len(raw) != length:
                return self.respond(400, {'error': 'incomplete upload'})
            scan(raw)
            with tempfile.TemporaryDirectory(prefix='candidate-') as folder:
                original, clean = Path(folder) / 'input', Path(folder) / 'output.jpg'
                original.write_bytes(raw)
                original.chmod(0o600)
                completed = subprocess.run(
                    [sys.executable, '/service/normalize.py', str(original), str(clean)],
                    timeout=15, capture_output=True, check=False,
                )
                if completed.returncode != 0:
                    return self.respond(422, {'error': 'invalid or unsupported image'})
                metadata = json.loads(completed.stdout)
                image = clean.read_bytes()
                scan(image)
                return self.respond(200, {**metadata, 'scanner': version, 'image': base64.b64encode(image).decode()})
        except UnsafeImage:
            return self.respond(422, {'error': 'unsafe image'})
        except subprocess.TimeoutExpired:
            return self.respond(422, {'error': 'image processing limit'})
        except (OSError, RuntimeError, ValueError):
            return self.respond(503, {'error': 'scanner unavailable'})
        finally:
            slot.release()

if __name__ == '__main__':
    ThreadingHTTPServer(('0.0.0.0', 8091), Handler).serve_forever()
