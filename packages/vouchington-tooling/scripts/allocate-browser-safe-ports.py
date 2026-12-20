#!/usr/bin/env python3
# CI runs this stdlib-only script with its sibling Fetch port list and no install.
# Enforced by allocate-browser-safe-ports-no-install.test.mts.
from __future__ import annotations

import argparse
import errno
import json
import random
import socket
import subprocess
import sys
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
FETCH_FORBIDDEN_PORTS_PATH = SCRIPT_DIR / "fetch-forbidden-ports.json"


def load_forbidden_ports(path: Path) -> frozenset[int]:
    return frozenset(json.loads(path.read_text()))


def positive_int(value: str) -> int:
    parsed = int(value)
    if parsed <= 0:
        raise argparse.ArgumentTypeError("must be greater than zero")
    return parsed


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Allocate localhost ports that Chromium will load."
    )
    parser.add_argument("count", type=positive_int)
    parser.add_argument("--max-bind-attempts", type=int, default=1000)
    parser.add_argument("--forbidden-ports", type=Path, default=FETCH_FORBIDDEN_PORTS_PATH)
    return parser.parse_args()


MIN_UNPRIVILEGED_PORT = 1024
IPV6_UNAVAILABLE_ERRNOS = frozenset(
    {errno.EAFNOSUPPORT, errno.EADDRNOTAVAIL, errno.EPROTONOSUPPORT}
)


def read_ephemeral_range() -> tuple[int, int] | None:
    """Return the OS ephemeral (dynamic) port range, read from the running system."""
    try:
        if sys.platform.startswith("linux"):
            first, last = Path("/proc/sys/net/ipv4/ip_local_port_range").read_text().split()
        elif sys.platform == "darwin":
            output = subprocess.run(
                ["sysctl", "-n", "net.inet.ip.portrange.first", "net.inet.ip.portrange.last"],
                check=True,
                capture_output=True,
                text=True,
            ).stdout
            first, last = output.split()
        else:
            return None
        # macOS permits a descending range (first > last); normalize it.
        return min(int(first), int(last)), max(int(first), int(last))
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def candidate_pool(forbidden_path: Path = FETCH_FORBIDDEN_PORTS_PATH) -> list[int]:
    """Ports outside the OS ephemeral range, so a later `bind(port 0)` cannot receive them."""
    forbidden = load_forbidden_ports(forbidden_path)
    ephemeral = read_ephemeral_range()
    if ephemeral is None:
        print(
            "::warning::could not read the OS ephemeral port range; allocated ports may "
            "overlap it and be handed to a later bind to port 0",
            file=sys.stderr,
        )
    return [
        port
        for port in range(MIN_UNPRIVILEGED_PORT, 65536)
        if port not in forbidden
        and (ephemeral is None or not ephemeral[0] <= port <= ephemeral[1])
    ]


IPV6_WARNING_PRINTED = False


def open_loopback_pair(port: int) -> list[socket.socket] | None:
    """Bind the port on IPv4 and on ::1; None when either is in use.

    When ::1 is unavailable (no IPv6 stack, for example IPv6-less CI) the IPv4 check
    alone is used and a warning is printed once: that environment has no ::1 listener
    that could shadow the port.
    """
    global IPV6_WARNING_PRINTED
    held: list[socket.socket] = []
    for family, host in ((socket.AF_INET, ""), (socket.AF_INET6, "::1")):
        candidate = None
        try:
            candidate = socket.socket(family, socket.SOCK_STREAM)
            candidate.bind((host, port))
        except OSError as error:
            if candidate is not None:
                candidate.close()
            if family == socket.AF_INET6 and error.errno in IPV6_UNAVAILABLE_ERRNOS:
                if not IPV6_WARNING_PRINTED:
                    IPV6_WARNING_PRINTED = True
                    print(
                        "::warning::IPv6 loopback (::1) is unavailable; ports are "
                        "checked on IPv4 only",
                        file=sys.stderr,
                    )
                continue
            for other in held:
                other.close()
            return None
        held.append(candidate)
    return held


def allocate_ports(
    count: int, max_bind_attempts: int, forbidden_path: Path = FETCH_FORBIDDEN_PORTS_PATH
) -> list[int]:
    held: list[socket.socket] = []
    ports: list[int] = []
    try:
        candidates = candidate_pool(forbidden_path)
        random.shuffle(candidates)
        candidates = candidates[:max_bind_attempts]

        for candidate_port in candidates:
            if len(ports) == count:
                break
            pair = open_loopback_pair(candidate_port)
            if pair is None:
                continue
            held.extend(pair)
            ports.append(candidate_port)

        if len(ports) != count:
            raise RuntimeError(
                f"failed to allocate {count} ports after {len(candidates)} bind attempts "
                "from non-ephemeral ports"
            )
        return ports
    finally:
        for candidate in held:
            candidate.close()


def main() -> int:
    args = parse_args()
    try:
        ports = allocate_ports(args.count, args.max_bind_attempts, args.forbidden_ports)
    except Exception as error:
        print(f"::error::{error}", file=sys.stderr)
        return 1

    print(" ".join(str(port) for port in ports))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
