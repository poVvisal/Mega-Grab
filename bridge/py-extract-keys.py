#!/usr/bin/env python3
"""
Parse a Widevine license response and print KID:KEY lines to stdout.

Usage:
    python3 py-extract-keys.py /path/to/device.wvd < license.bin

Requires:
    pip install pywidevine
"""
import sys


def main() -> int:
    if len(sys.argv) < 2:
        sys.stderr.write(
            "Usage: py-extract-keys.py <device.wvd> < license.bin\n"
        )
        return 1

    wvd_path = sys.argv[1]
    license_bytes = sys.stdin.buffer.read()

    if not license_bytes:
        sys.stderr.write("No license bytes received on stdin\n")
        return 1

    from pywidevine.cdm import Cdm
    from pywidevine.device import Device

    device = Device.load(wvd_path)
    cdm = Cdm.from_device(device)
    session_id = cdm.open()

    try:
        cdm.parse_license(session_id, license_bytes)
        for key in cdm.get_keys(session_id):
            sys.stdout.write(
                f"{key.kid.hex()}:{key.key.hex()}\n"
            )
    finally:
        cdm.close(session_id)

    return 0


if __name__ == "__main__":
    sys.exit(main())