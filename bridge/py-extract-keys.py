#!/usr/bin/env python3
"""Load a .wvd device, parse a Widevine license from stdin (base64),
and print CONTENT keys as `kid:key` lines to stdout."""

import sys
import base64
from pywidevine.cdm import Cdm
from pywidevine.device import Device


def main():
    if len(sys.argv) < 2:
        print("Usage: py-extract-keys.py <device.wvd>", file=sys.stderr)
        sys.exit(1)

    wvd_path = sys.argv[1]
    try:
        device = Device.load(wvd_path)
    except Exception as e:
        print(f"Failed to load device {wvd_path}: {e}", file=sys.stderr)
        sys.exit(2)

    cdm = Cdm.from_device(device)
    session_id = cdm.open()

    try:
        license_b64 = sys.stdin.read().strip()
        if not license_b64:
            print("Empty license input on stdin", file=sys.stderr)
            sys.exit(3)

        try:
            license_bytes = base64.b64decode(license_b64)
        except Exception as e:
            print(f"Failed to base64-decode license: {e}", file=sys.stderr)
            sys.exit(4)

        cdm.parse_license(session_id, license_bytes)

        printed = 0
        for key in cdm.get_keys(session_id):
            if key.type == "CONTENT":
                print(f"{key.kid.hex}:{key.key.hex()}")
                printed += 1

        if printed == 0:
            print("No CONTENT keys found in license", file=sys.stderr)
            sys.exit(5)
    finally:
        try:
            cdm.close(session_id)
        except Exception:
            pass


if __name__ == "__main__":
    main()