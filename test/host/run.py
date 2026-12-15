"""Run firmware logic with simulated peripherals: python test/host/run.py."""
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

here = Path(__file__).resolve().parent
compiler = shutil.which("g++")
if not compiler:
    raise SystemExit("Install g++ and add it to PATH to run the host tests.")
scenarios = ["startup", "restart", "rfid_offline", "rfid_health", "rfid_invalid",
             "transactions", "unpaired", "indicator_patterns", "indicator_status",
             "tare_button", "cal_button", "command_aliases",
             "cal_wizard", "cal_wizard_uncalibrated", "cal_wizard_abort", "cal_wizard_guards",
             "busy_timeout", "timeout_recovery", "commands", "kg_noise",
             "saturation", "storage_failure", "wraparound", "indicators", "indicators_wrap",
             "buzzer_failure", "glitch", "drift",
             "cart_list", "match_field", "remove_by_weight", "remove_no_match", "remove_confirm",
             "match_tolerance", "wait_tag_scan", "wait_tag_other_uid", "wait_tag_timeout",
             "wait_tag_weight_change", "wait_tag_guards",
             "loose_load", "readd_after_confirm", "empty_sweep",
             "net_unconfigured", "net_config", "net_connect", "net_offline_queue", "net_cmd", "net_wifi_fallback", "net_refused"]
with tempfile.TemporaryDirectory(prefix="rfid-tests-") as temporary:
    build = Path(temporary)
    for name in ["Arduino.h", "SPI.h", "MFRC522.h", "HX711.h", "Preferences.h", "WiFi.h", "mqtt_client.h"]:
        (build / name).write_text('#include "mocks.hpp"\n')
    binary = build / "firmware-tests.exe"
    subprocess.run([compiler, "-std=c++11", "-Wall", "-Wextra", "-Werror",
                    "-I", str(build), "-I", str(here),
                    str(here / "test_main.cpp"), "-o", str(binary)], check=True)
    for scenario in scenarios:
        result = subprocess.run([str(binary), scenario], capture_output=True, text=True)
        if result.returncode:
            raise SystemExit(f"FAIL {scenario}\n{result.stdout}\n{result.stderr}")
        for line in result.stdout.splitlines():
            if line.startswith("{"):
                payload = json.loads(line)
                assert payload["simulated"] is False
                assert "delivered" not in payload
                assert payload["transport"] == "mqtt"
                assert payload["boot_id"] == "1A2B3C4D"
        print(f"PASS {scenario}")
print(f"All {len(scenarios)} host scenarios passed (no physical hardware tested).")
