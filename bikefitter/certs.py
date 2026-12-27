"""Self-signed certificate so a phone browser will allow camera access over Wi-Fi."""
from __future__ import annotations

import ctypes
import datetime as dt
import ipaddress
import os
import re
import socket
import subprocess
import sys
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID


# Adapters no phone can reach: VPNs, virtual machines and the like.
VIRTUAL = re.compile(r"virtual|vpn|pangp|globalprotect|anyconnect|hyper-v|vmware|wsl|\btap\b|tunnel|wintun|wireguard|tailscale|zerotier|bluetooth", re.I)
WIFI, ETHERNET = 71, 6


def windows_adapters() -> list[tuple[str, int, bool, list[str]]]:
    """(name, type, has a gateway, IPv4 addresses) for each adapter that is up."""
    P, U32, U64 = ctypes.c_void_p, ctypes.c_uint32, ctypes.c_uint64

    class Unicast(ctypes.Structure):
        _fields_ = [("length", U32), ("flags", U32), ("next", P), ("addr", P), ("addr_len", ctypes.c_int)]

    class Adapter(ctypes.Structure):
        _fields_ = [("length", U32), ("index", U32), ("next", P), ("name", P), ("unicast", P), ("anycast", P), ("multicast", P),
                    ("dns", P), ("suffix", P), ("description", ctypes.c_wchar_p), ("friendly", ctypes.c_wchar_p),
                    ("mac", ctypes.c_ubyte * 8), ("mac_len", U32), ("flags", U32), ("mtu", U32), ("type", U32), ("status", U32),
                    ("index6", U32), ("zones", U32 * 16), ("prefix", P), ("tx", U64), ("rx", U64), ("wins", P), ("gateway", P)]

    size, buf = ctypes.c_ulong(32768), None
    for _ in range(4):
        buf = ctypes.create_string_buffer(size.value)
        code = ctypes.windll.iphlpapi.GetAdaptersAddresses(2, 0x80, None, buf, ctypes.byref(size))  # IPv4, with gateways
        if code != 111:  # buffer too small
            break
    if code:
        return []
    out, at = [], ctypes.addressof(buf)
    while at:
        a = Adapter.from_address(at)
        ips, u = [], a.unicast
        while u:
            x = Unicast.from_address(u)
            ips.append(socket.inet_ntoa(ctypes.string_at(x.addr + 4, 4)))
            u = x.next
        if a.status == 1:
            out.append((f"{a.description} {a.friendly}", a.type, bool(a.gateway), ips))
        at = a.next
    return out


def mac_adapters(ports: str, ifconfig: str) -> list[tuple[str, int, bool, list[str]]]:
    """The same list, from the output of two macOS commands. Only "en" devices are real adapters."""
    names = {dev: name for name, dev in re.findall(r"Hardware Port: (.+)\nDevice: (\S+)", ports)}
    out = []
    for block in re.split(r"\n(?=\S)", ifconfig):
        m = re.match(r"(en\d+):", block)
        if m and "status: inactive" not in block:
            name = names.get(m[1], m[1])
            out.append((name, WIFI if "Wi-Fi" in name else ETHERNET, True, re.findall(r"^\s+inet (\S+)", block, re.M)))
    return out


def adapters() -> list[tuple[str, int, bool, list[str]]]:
    if sys.platform == "win32":
        return windows_adapters()
    if sys.platform == "darwin":
        return mac_adapters(*(subprocess.run(c, capture_output=True, text=True, timeout=5).stdout
                              for c in (["/usr/sbin/networksetup", "-listallhardwareports"], ["/sbin/ifconfig"])))
    return []


def reachable(adapters: list[tuple[str, int, bool, list[str]]]) -> list[str]:
    """Addresses a phone could use: real Wi-Fi first, then real Ethernet."""
    real = [a for a in adapters if a[1] in (WIFI, ETHERNET) and a[2] and not VIRTUAL.search(a[0])]
    # Windows' own mobile hotspot is a virtual Wi-Fi adapter that phones do use.
    real += [a for a in adapters if "Wi-Fi Direct" in a[0]]
    return [ip for a in sorted(real, key=lambda a: a[1] != WIFI) for ip in a[3]]


def lan_addresses() -> list[str]:
    """This computer's addresses that a phone could reach, the best first."""
    try:
        good = [ip for ip in reachable(adapters()) if not ipaddress.ip_address(ip).is_link_local]
    except (OSError, ValueError, subprocess.SubprocessError):
        good = []
    if good:
        return list(dict.fromkeys(good))
    found: list[str] = []
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))  # sends nothing; just picks a route
        found.append(s.getsockname()[0])
    except OSError:
        pass
    finally:
        s.close()
    try:
        found += [a[4][0] for a in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)]
    except OSError:
        pass
    ok = [a for a in dict.fromkeys(found) if not ipaddress.ip_address(a).is_loopback and not ipaddress.ip_address(a).is_link_local]
    return ok


def ensure_cert(folder: Path, addresses: list[str]) -> tuple[Path, Path]:
    cert_path, key_path = folder / "cert.pem", folder / "key.pem"
    now = dt.datetime.now(dt.timezone.utc)
    if cert_path.exists() and key_path.exists():
        cert = x509.load_pem_x509_certificate(cert_path.read_bytes())
        names = cert.extensions.get_extension_for_class(x509.SubjectAlternativeName).value
        have = {str(i) for i in names.get_values_for_type(x509.IPAddress)}
        if set(addresses) <= have and cert.not_valid_after_utc > now + dt.timedelta(days=7):
            return cert_path, key_path
    folder.mkdir(parents=True, exist_ok=True)
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Bike Fitter (local)")])
    sans = [x509.DNSName("localhost")] + [x509.IPAddress(ipaddress.ip_address(a)) for a in ["127.0.0.1", *addresses]]
    cert = (
        x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - dt.timedelta(days=1)).not_valid_after(now + dt.timedelta(days=365))
        .add_extension(x509.SubjectAlternativeName(sans), critical=False)
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .sign(key, hashes.SHA256())
    )
    fd = os.open(key_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    return cert_path, key_path
