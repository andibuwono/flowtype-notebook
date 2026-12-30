"""Encrypted server-local storage for private words.

The file lives in the JupyterLab local data folder (``<data_dir>/flowtype``),
not in a notebook workspace. It is encrypted with AES-GCM using a random key
file stored beside it with mode 0600. API keys are never stored here.
"""
from __future__ import annotations

import base64
import json
import os
import threading
from pathlib import Path
from typing import Any

from jupyter_server.base.handlers import APIHandler
from jupyter_server.utils import url_path_join
from tornado import web

try:
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
except ImportError:  # pragma: no cover - reported by the handler at runtime
    AESGCM = None


class PrivateWordsVault:
    """Atomic encrypted JSON file holding one encrypted private-words value."""

    def __init__(self, directory: Path):
        self.directory = Path(directory)
        self.key_file = self.directory / "private-words.key"
        self.data_file = self.directory / "private-words.json"
        self.lock = threading.RLock()

    def _key(self) -> bytes:
        if AESGCM is None:
            raise RuntimeError("The cryptography package is required for local private-word storage.")
        self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        try:
            os.chmod(self.directory, 0o700)
        except OSError:
            pass
        if not self.key_file.exists():
            key = os.urandom(32)
            try:
                fd = os.open(self.key_file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            except FileExistsError:
                pass
            else:
                with os.fdopen(fd, "wb") as stream:
                    stream.write(key)
        key = self.key_file.read_bytes()
        if len(key) != 32:
            raise ValueError("Invalid FlowType private-words key.")
        return key

    def _read(self) -> str | None:
        if not self.data_file.exists():
            return None
        envelope = json.loads(self.data_file.read_text(encoding="utf-8"))
        if not isinstance(envelope, dict) or envelope.get("version") != 1:
            raise ValueError("Unsupported FlowType private-words format.")
        iv = base64.b64decode(envelope["iv"])
        data = base64.b64decode(envelope["data"])
        plain = AESGCM(self._key()).decrypt(iv, data, None).decode("utf-8")
        value: Any = json.loads(plain)
        return value.get("value") if isinstance(value, dict) and isinstance(value.get("value"), str) else None

    def _write(self, value: str | None) -> None:
        if value is None:
            try:
                self.data_file.unlink()
            except FileNotFoundError:
                pass
            return
        key = self._key()
        iv = os.urandom(12)
        data = AESGCM(key).encrypt(iv, json.dumps({"value": value}, separators=(",", ":")).encode("utf-8"), None)
        envelope = {
            "version": 1,
            "iv": base64.b64encode(iv).decode("ascii"),
            "data": base64.b64encode(data).decode("ascii"),
        }
        temporary = self.data_file.with_name(f".private-words.{os.getpid()}.{threading.get_ident()}.tmp")
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as stream:
                json.dump(envelope, stream, separators=(",", ":"))
        finally:
            try:
                os.chmod(temporary, 0o600)
            except OSError:
                pass
        os.replace(temporary, self.data_file)
        try:
            os.chmod(self.data_file, 0o600)
        except OSError:
            pass

    def load(self) -> str | None:
        with self.lock:
            return self._read()

    def save(self, value: str | None) -> None:
        with self.lock:
            self._write(value)


class PrivateWordsHandler(APIHandler):
    def initialize(self, vault: PrivateWordsVault):
        self.vault = vault

    @web.authenticated
    async def get(self):
        try:
            value = self.vault.load()
        except Exception as error:  # pragma: no cover - filesystem/encryption error
            self.log.error("FlowType private-words read failed: %s", type(error).__name__)
            raise web.HTTPError(500, "FlowType local private-word storage is unavailable.") from error
        self.set_header("Cache-Control", "no-store")
        self.finish(json.dumps({"value": value}))

    @web.authenticated
    async def post(self):
        try:
            body = json.loads(self.request.body or b"{}")
            if not isinstance(body, dict):
                raise ValueError("Invalid request.")
            value = body.get("value")
            if value is not None and (not isinstance(value, str) or len(value) > 262144):
                raise ValueError("Invalid private-words value.")
            self.vault.save(value)
        except ValueError as error:
            raise web.HTTPError(400, str(error)) from error
        except Exception as error:  # pragma: no cover - filesystem/encryption error
            self.log.error("FlowType private-words write failed: %s", type(error).__name__)
            raise web.HTTPError(500, "FlowType local private-word storage is unavailable.") from error
        self.set_status(204)
        self.finish()


def _load_jupyter_server_extension(server_app):
    base_url = server_app.web_app.settings["base_url"]
    directory = Path(server_app.data_dir) / "flowtype"
    vault = PrivateWordsVault(directory)
    server_app.web_app.add_handlers(
        ".*$",
        [(url_path_join(base_url, "flowtype", "private-words"), PrivateWordsHandler, {"vault": vault})],
    )
    server_app.log.info("FlowType Notebook private-words vault: %s", directory)


def _jupyter_server_extension_points():
    return [{"module": "flowtype_notebook.server"}]
