"""Private local configuration cache for a VisionTime Raspberry Pi worker.

This module is intentionally separate from ``recognition_service.py`` so a
branch installer can add or remove it safely. It caches only the protected
recognition configuration already delivered to the Pi (employee embeddings and
assigned camera configuration); it never stores raw enrollment photos and it
never exposes the cached payload through the local HTTP service.

The cache exists only in the Pi's recognition directory, with 0700/0600 modes.
It is not an HTTP/CDN cache and does not change attendance-event delivery:
accepted attendance events still post immediately and keep using the existing
local retry queue when the site is unavailable.
"""

from __future__ import annotations

import json
import os
import stat
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Optional


SMART_CACHE_VERSION = "1.0.0"
CONFIG_PATH = "/api/edge/recognition/config"
DIRECTORY = Path(__file__).resolve().parent


def _seconds(name: str, fallback: float, minimum: float) -> float:
    try:
        value = float(os.getenv(name, str(fallback)))
    except ValueError:
        value = fallback
    return max(minimum, value)


def _cache_path() -> Path:
    configured = os.getenv(
        "VISIONTIME_RECOGNITION_CONFIG_CACHE_PATH",
        str(DIRECTORY / "data" / "recognition-config-cache.json"),
    )
    candidate = Path(configured).expanduser()
    return candidate if candidate.is_absolute() else DIRECTORY / candidate


def _valid_config(value: Any) -> bool:
    return bool(
        isinstance(value, dict)
        and isinstance(value.get("cameras"), list)
        and isinstance(value.get("employees"), list)
    )


@dataclass
class ConfigRecord:
    saved_at: float
    config: dict[str, Any]


class LocalConfigCache:
    """Reads, writes, and refreshes one protected recognition config record."""

    def __init__(self) -> None:
        self.path = _cache_path()
        self.refresh_seconds = _seconds("VISIONTIME_CONFIG_CACHE_SECONDS", 900.0, 300.0)
        self.max_stale_seconds = _seconds(
            "VISIONTIME_CONFIG_CACHE_MAX_STALE_SECONDS", 86_400.0, 300.0
        )
        self.retry_seconds = _seconds("VISIONTIME_CONFIG_CACHE_RETRY_SECONDS", 60.0, 15.0)
        self.lock = threading.RLock()
        self.record = self._read()
        self.last_attempt_at = self.record.saved_at if self.record else 0.0
        self.last_source = "disk-cache" if self.record else "empty"
        self.last_error = ""
        self.has_loaded_config = False
        self.force_remote = False
        self.served_record: Optional[ConfigRecord] = None

    def _read(self) -> Optional[ConfigRecord]:
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            saved_at = float(raw.get("savedAt"))
            config = raw.get("config")
            if not saved_at > 0 or not _valid_config(config):
                raise ValueError("cache payload is incomplete")
            return ConfigRecord(saved_at=saved_at, config=config)
        except (OSError, TypeError, ValueError, json.JSONDecodeError) as error:
            if self.path.exists():
                print(f"[smart-cache] Ignoring invalid local config cache: {error}")
            return None

    def _write(self, record: ConfigRecord) -> None:
        directory = self.path.parent
        directory.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(directory, 0o700)
        except OSError:
            pass
        temporary = self.path.with_name(f".{self.path.name}.{os.getpid()}.tmp")
        try:
            temporary.write_text(
                json.dumps({"savedAt": record.saved_at, "config": record.config}, separators=(",", ":")),
                encoding="utf-8",
            )
            os.chmod(temporary, 0o600)
            temporary.replace(self.path)
            os.chmod(self.path, 0o600)
        finally:
            if temporary.exists():
                temporary.unlink(missing_ok=True)

    def _can_use_stale(self, now: float) -> bool:
        return bool(self.record and now - self.record.saved_at <= self.max_stale_seconds)

    def begin_refresh(self, force_remote: bool) -> None:
        with self.lock:
            self.force_remote = force_remote
            self.served_record = None

    def finish_refresh(self) -> tuple[Optional[ConfigRecord], str]:
        with self.lock:
            record = self.served_record
            source = self.last_source
            self.force_remote = False
            self.served_record = None
            return record, source

    def get_config(self, remote_request: Callable[..., dict[str, Any]]) -> dict[str, Any]:
        with self.lock:
            now = time.time()
            record = self.record
            fresh = bool(record and now - record.saved_at < self.refresh_seconds)
            if record and fresh and not self.force_remote:
                self.last_source = "local-cache"
                self.last_error = ""
                self.served_record = record
                return record.config

            # A failed attempt is not retried on every recognition loop. Until
            # the short retry window passes, keep the already-validated config.
            if record and not self.force_remote and now - self.last_attempt_at < self.retry_seconds:
                self.last_source = "stale-cache"
                self.served_record = record
                return record.config

            self.last_attempt_at = now
            try:
                config = remote_request("GET", CONFIG_PATH)
                if not _valid_config(config):
                    raise RuntimeError("VisionTime recognition configuration is invalid")
                record = ConfigRecord(saved_at=time.time(), config=config)
                self._write(record)
                self.record = record
                self.last_attempt_at = record.saved_at
                self.last_source = "remote"
                self.last_error = ""
                self.served_record = record
                print(
                    f"[smart-cache] Configuration refreshed locally; "
                    f"{len(config['cameras'])} camera(s), {len(config['employees'])} employee(s)."
                )
                return config
            except Exception as error:
                if self._can_use_stale(now):
                    self.last_source = "stale-cache"
                    self.last_error = str(error)
                    self.served_record = self.record
                    age = int(now - self.record.saved_at)
                    print(f"[smart-cache] Config refresh failed; using protected local cache ({age}s old).")
                    return self.record.config
                raise

    def health(self) -> dict[str, Any]:
        with self.lock:
            now = time.time()
            return {
                "enabled": True,
                "version": SMART_CACHE_VERSION,
                "source": self.last_source,
                "cacheAgeSeconds": int(now - self.record.saved_at) if self.record else None,
                "lastError": self.last_error or None,
            }


def install_smart_config_cache(state: Any) -> None:
    """Install exactly once on the existing recognition state object."""

    if getattr(state, "_visiontime_smart_config_cache_installed", False):
        return

    cache = LocalConfigCache()
    original_request = state.api.request
    original_refresh = state.refresh_config
    original_health = state.health

    def cached_request(
        method: str, path: str, payload: Optional[dict[str, Any]] = None
    ) -> dict[str, Any]:
        if method.upper() == "GET" and path == CONFIG_PATH:
            return cache.get_config(original_request)
        return original_request(method, path, payload)

    def refresh_config_with_cache() -> None:
        # A zero value after initial startup is deliberately used by /enroll to
        # demand newly-created enrollment data. Do not serve an old cache then.
        force_remote = cache.has_loaded_config and state.last_config_at <= 0.0
        cache.begin_refresh(force_remote)
        try:
            original_refresh()
        except Exception:
            cache.finish_refresh()
            raise
        record, source = cache.finish_refresh()
        cache.has_loaded_config = True
        if record is None:
            return
        if source == "stale-cache":
            # Keep the existing worker retry behavior, but prevent an outage
            # from creating a tight request loop.
            state.last_config_at = time.time() - cache.refresh_seconds + cache.retry_seconds
        else:
            # Retain the true cache timestamp so a config restored from disk is
            # refreshed at its normal 15-minute age, not 15 minutes after boot.
            state.last_config_at = record.saved_at

    def health_with_cache() -> dict[str, Any]:
        response = original_health()
        response["smartConfigCache"] = cache.health()
        return response

    state.api.request = cached_request
    state.refresh_config = refresh_config_with_cache
    state.health = health_with_cache
    state._visiontime_smart_config_cache_installed = True
    state._visiontime_smart_config_cache = cache
    print(
        f"[smart-cache] Private Pi configuration cache ready (v{SMART_CACHE_VERSION}); "
        f"remote refresh every {int(cache.refresh_seconds)}s."
    )
