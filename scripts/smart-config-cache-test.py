#!/usr/bin/env python3
"""Behavior check for the private Pi recognition-config cache.

Run from the VisionTime source root with ``python3 scripts/smart-config-cache-test.py``.
It uses a fake API only; no VisionTime network request is made.
"""

from __future__ import annotations

import importlib.util
import os
import stat
import sys
import tempfile
import time
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[1]
MODULE_PATH = ROOT / "visiontime-branch-workstation" / "pi-branch-workstation" / "visiontime_smart_cache.py"


class FakeApi:
    def __init__(self, response: dict[str, Any]) -> None:
        self.response = response
        self.calls = 0
        self.fail = False

    def request(self, method: str, path: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
        self.calls += 1
        assert method == "GET"
        assert path == "/api/edge/recognition/config"
        if self.fail:
            raise RuntimeError("simulated network outage")
        return self.response


class FakeState:
    def __init__(self, response: dict[str, Any]) -> None:
        self.api = FakeApi(response)
        self.config: dict[str, Any] = {"cameras": [], "employees": []}
        self.last_config_at = 0.0

    def refresh_config(self) -> None:
        self.config = self.api.request("GET", "/api/edge/recognition/config")
        self.last_config_at = time.time()

    def health(self) -> dict[str, Any]:
        return {"ok": True}


def load_module() -> Any:
    spec = importlib.util.spec_from_file_location("visiontime_smart_cache_test", MODULE_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError("Could not load the Smart Cache module.")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def config(label: str) -> dict[str, Any]:
    return {
        "cameras": [{"id": "camera-1", "name": label}],
        "employees": [{"employeeId": "employee-1", "embedding": "[]"}],
    }


def main() -> None:
    with tempfile.TemporaryDirectory(prefix="visiontime-smart-cache-") as temporary:
        cache_path = Path(temporary) / "data" / "recognition-config-cache.json"
        os.environ["VISIONTIME_RECOGNITION_CONFIG_CACHE_PATH"] = str(cache_path)
        os.environ["VISIONTIME_CONFIG_CACHE_SECONDS"] = "900"
        os.environ["VISIONTIME_CONFIG_CACHE_MAX_STALE_SECONDS"] = "86400"
        os.environ["VISIONTIME_CONFIG_CACHE_RETRY_SECONDS"] = "60"
        module = load_module()

        # First worker fetches once and writes a private local cache.
        first = FakeState(config("remote"))
        module.install_smart_config_cache(first)
        first.refresh_config()
        assert first.api.calls == 1
        assert cache_path.exists()
        assert stat.S_IMODE(cache_path.stat().st_mode) == 0o600
        assert stat.S_IMODE(cache_path.parent.stat().st_mode) == 0o700

        # A restarted worker reads that fresh cache without a web request.
        second = FakeState(config("should-not-be-requested"))
        module.install_smart_config_cache(second)
        second.refresh_config()
        assert second.api.calls == 0
        assert second.config["cameras"][0]["name"] == "remote"
        assert second.health()["smartConfigCache"]["source"] == "local-cache"

        # Enrollment forces a real refresh instead of serving the old cache.
        second.api.response = config("forced-refresh")
        second.last_config_at = 0.0
        second.refresh_config()
        assert second.api.calls == 1
        assert second.config["cameras"][0]["name"] == "forced-refresh"

        # A short outage uses the protected cache rather than losing the
        # already-synced enrollment configuration.
        second.api.fail = True
        second.last_config_at = 0.0
        second.refresh_config()
        status = second.health()["smartConfigCache"]
        assert second.config["cameras"][0]["name"] == "forced-refresh"
        assert status["source"] == "stale-cache"
        assert status["lastError"] == "simulated network outage"

    print("Smart Cache behavior test passed.")


if __name__ == "__main__":
    main()
