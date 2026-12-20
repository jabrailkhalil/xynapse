"""Start a temporary, local-only llama.cpp server and stop it after collection."""
import argparse
import hashlib
import http.client
import json
import os
from pathlib import Path
import socket
import subprocess
import time

HERE = Path(__file__).resolve().parent


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("llama", type=Path)
    parser.add_argument("model", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=False)
    server, model = args.llama.resolve(strict=True), args.model.resolve(strict=True)
    env = {k: os.environ[k] for k in ("PATH", "SystemRoot", "WINDIR", "ComSpec", "PATHEXT",
           "LD_LIBRARY_PATH", "CUDA_PATH") if k in os.environ}
    env["TMP"] = env["TEMP"] = env["TMPDIR"] = str(args.out.resolve())
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    options = ["--no-ui", "-c", "8192", "-ngl", "99", "-np", "1", "-t", "4"]
    meta = {"server": digest(server), "model": digest(model), "options": options,
            "node": subprocess.check_output(["node", "--version"], env=env, text=True).strip()}
    (args.out / "meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8", newline="\n")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    with (args.out / "llama.log").open("xb") as log:
        proc = subprocess.Popen([str(server), "-m", str(model), "--host", "127.0.0.1",
                                 "--port", str(port), *options], env=env,
                                stdout=log, stderr=subprocess.STDOUT, creationflags=flags)
        try:
            for _ in range(120):
                if proc.poll() is not None:
                    raise RuntimeError("Server exited")
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
                try:
                    conn.request("GET", "/health")
                    if conn.getresponse().status == 200:
                        break
                except (OSError, http.client.HTTPException):
                    pass
                finally:
                    conn.close()
                time.sleep(0.5)
            else:
                raise TimeoutError("Server not ready")
            subprocess.run(["node", str(HERE / "local.mjs"), str(port), str(args.out)],
                           env=env, check=True, creationflags=flags)
        finally:
            if proc.poll() is None:
                proc.terminate()
            proc.wait(timeout=20)


if __name__ == "__main__":
    main()
