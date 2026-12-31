#!/usr/bin/env python
"""Ask Grafana to reload a provisioning type after k8s-sidecar changed files.

k8s-sidecar sends REQ_USERNAME/REQ_PASSWORD with every HTTP request it makes,
including downloads of `*.url` keys from watched ConfigMaps/Secrets. Passing
the Grafana admin credentials that way would send them to any URL placed in
such a resource. The chart therefore does not set REQ_URL/REQ_USERNAME/
REQ_PASSWORD and runs this script via the sidecar's SCRIPT hook instead. Only
this script sees the credentials, and it only sends them to RELOAD_URL.

Environment:
  RELOAD_URL            Grafana reload endpoint (required)
  RELOAD_METHOD         HTTP method, default POST
  RELOAD_SKIP_INIT      "true" to skip the reload during the sidecar's initial sync
  GRAFANA_API_USERNAME  Basic auth user for RELOAD_URL
  GRAFANA_API_PASSWORD  Basic auth password for RELOAD_URL
  SIDECAR_USER_SCRIPT   script configured by the user, run before the reload
  HEALTH_PORT           k8s-sidecar health port, used for RELOAD_SKIP_INIT
  REQ_RETRY_TOTAL, REQ_RETRY_CONNECT, REQ_RETRY_READ, REQ_RETRY_BACKOFF_FACTOR,
  REQ_TIMEOUT, REQ_SKIP_TLS_VERIFY
                        same meaning and defaults as in k8s-sidecar
"""

import os
import subprocess
import sys
import time
import urllib.error
import urllib.request

import requests
from requests.adapters import HTTPAdapter
from requests.packages.urllib3.util.retry import Retry

RELOAD_URL = os.environ.get("RELOAD_URL", "")
RELOAD_METHOD = os.environ.get("RELOAD_METHOD", "POST").upper()
SKIP_INIT = os.environ.get("RELOAD_SKIP_INIT", "false").lower() == "true"
USERNAME = os.environ.get("GRAFANA_API_USERNAME", "")
PASSWORD = os.environ.get("GRAFANA_API_PASSWORD", "")
USER_SCRIPT = os.environ.get("SIDECAR_USER_SCRIPT", "")
HEALTH_PORT = os.environ.get("HEALTH_PORT", "8080")


def _env_number(name, default, cast):
    try:
        return max(cast(os.environ.get(name) or default), 0)
    except ValueError:
        return default


RETRY_TOTAL = _env_number("REQ_RETRY_TOTAL", 5, int)
RETRY_CONNECT = _env_number("REQ_RETRY_CONNECT", 10, int)
RETRY_READ = _env_number("REQ_RETRY_READ", 5, int)
BACKOFF_FACTOR = _env_number("REQ_RETRY_BACKOFF_FACTOR", 1.1, float)
TIMEOUT = _env_number("REQ_TIMEOUT", 10, float) or 10
SKIP_TLS_VERIFY = os.environ.get("REQ_SKIP_TLS_VERIFY", "false").lower() == "true"
RETRY_STATUS = {500, 502, 503, 504}


def _log_stream():
    # k8s-sidecar captures the script output and only prints it with LOG_LEVEL=DEBUG.
    # Write to the stdout of the sidecar process instead, so the reload shows up in the container logs.
    for pid in (os.getppid(), 1):
        try:
            return open(f"/proc/{pid}/fd/1", "a", buffering=1)
        except OSError:
            pass
    return sys.stderr


LOG = _log_stream()


def log(level, msg):
    print(f"{time.strftime('%Y-%m-%dT%H:%M:%S%z')} {level} sidecar-reload: {msg}", file=LOG, flush=True)


def run_user_script(path):
    # Same semantics as k8s-sidecar's SCRIPT handling.
    command = [path] if os.access(path, os.X_OK) else ["sh", path]
    try:
        subprocess.run(command, check=True)
        return True
    except (OSError, subprocess.CalledProcessError) as e:
        log("ERROR", f"script {path} failed: {e}")
        return False


def sidecar_ready():
    # k8s-sidecar answers 503 "NOT READY" on /healthz until its initial list of all resources is done.
    try:
        with urllib.request.urlopen(f"http://localhost:{HEALTH_PORT}/healthz", timeout=5) as response:
            return response.status == 200
    except urllib.error.HTTPError as error:
        with error:
            return "NOT READY" not in error.read().decode(errors="replace")
    except OSError:
        # No health server to ask, do not skip.
        return True


def reload():
    retries = Retry(
        total=RETRY_TOTAL,
        connect=RETRY_CONNECT,
        read=RETRY_READ,
        backoff_factor=BACKOFF_FACTOR,
        allowed_methods=["GET", "POST"],
        status_forcelist=RETRY_STATUS,
    )
    with requests.Session() as session:
        for scheme in ("http://", "https://"):
            session.mount(scheme, HTTPAdapter(max_retries=retries))
        try:
            with session.request(
                RELOAD_METHOD,
                RELOAD_URL,
                data=b"" if RELOAD_METHOD == "POST" else None,
                auth=(USERNAME, PASSWORD) if USERNAME and PASSWORD else None,
                timeout=TIMEOUT,
                verify=False if SKIP_TLS_VERIFY else None,
                allow_redirects=False,
            ) as response:
                if 200 <= response.status_code < 300:
                    log("INFO", f"{RELOAD_METHOD} {RELOAD_URL}: {response.status_code} {response.reason}")
                    return True
                reason = f"{response.status_code} {' '.join(response.text.split())}".strip()
        except requests.RequestException as error:
            reason = f"{type(error).__name__}: {' '.join(str(error).split())}"
    log("ERROR", f"{RELOAD_METHOD} {RELOAD_URL} failed: {reason}")
    return False


def main():
    ok = True
    if USER_SCRIPT:
        ok = run_user_script(USER_SCRIPT)
    if not RELOAD_URL:
        log("ERROR", "RELOAD_URL is not set")
        return 1
    if SKIP_INIT and not sidecar_ready():
        log("INFO", "skipping reload during initial sync")
    elif not reload():
        ok = False
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
