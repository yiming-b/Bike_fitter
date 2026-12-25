import asyncio
import ssl

import pytest
from aiohttp.test_utils import TestClient, TestServer

from bikefitter import assets, certs, server


def run(coro):
    return asyncio.run(coro)


async def clients(tmp_path):
    desk, phone = server.make_apps(tmp_path, ["https://192.168.1.5:8443"])
    a, b = TestClient(TestServer(desk)), TestClient(TestServer(phone))
    await a.start_server()
    await b.start_server()
    return a, b


def test_messages_pass_between_phone_and_computer(tmp_path):
    async def go():
        a, b = await clients(tmp_path)
        s = await (await a.post("/api/phone-session")).json()
        assert s["links"][0]["url"] == f"https://192.168.1.5:8443/phone#{s['token']}"
        assert s["links"][0]["qr"].startswith("data:image/svg+xml")
        t = s["token"]
        assert (await b.post(f"/signal/{t}/phone", json={"offer": 1})).status == 200
        assert await (await a.get(f"/signal/{t}/desk")).json() == [{"offer": 1}]
        waiting = asyncio.create_task(b.get(f"/signal/{t}/phone"))
        await asyncio.sleep(0.05)
        await a.post(f"/signal/{t}/desk", json={"answer": 2})
        assert await (await waiting).json() == [{"answer": 2}]
        # A new session closes the old link.
        await a.post("/api/phone-session")
        assert (await b.get(f"/signal/{t}/phone")).status == 404
        await a.close(); await b.close()
    run(go())


def test_network_side_exposes_only_the_phone_page(tmp_path):
    async def go():
        a, b = await clients(tmp_path)
        assert (await b.get("/phone")).status == 200
        for path in ["/", "/js/app.js", "/assets/", "/api/phone-session", "/style.css"]:
            assert (await b.get(path)).status == 404, path
        assert (await b.post("/api/phone-session")).status == 404
        assert (await b.post("/signal/guess/phone", json={})).status == 404
        await a.close(); await b.close()
    run(go())


def test_page_cannot_contact_other_sites_and_host_is_checked(tmp_path):
    async def go():
        a, b = await clients(tmp_path)
        r = await a.get("/")
        assert r.status == 200 and "connect-src 'self';" in r.headers["Content-Security-Policy"]
        assert (await a.get("/", headers={"Host": "evil.example"})).status == 403
        await a.close(); await b.close()
    run(go())


def test_certificate_is_reused_until_the_address_changes(tmp_path):
    c, k = certs.ensure_cert(tmp_path, ["192.168.1.5"])
    ssl.create_default_context(ssl.Purpose.CLIENT_AUTH).load_cert_chain(c, k)
    first = c.read_bytes()
    assert certs.ensure_cert(tmp_path, ["192.168.1.5"])[0].read_bytes() == first
    assert certs.ensure_cert(tmp_path, ["10.0.0.9"])[0].read_bytes() != first


def test_downloads_are_checked(tmp_path, monkeypatch):
    class Fake:
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def read(self): return b"tampered"
    monkeypatch.setattr(assets.urllib.request, "urlopen", lambda *a, **k: Fake())
    with pytest.raises(RuntimeError, match="Checksum"):
        assets.ensure(tmp_path, log=lambda *_: None)
    assert "library" in assets.missing(tmp_path)


def test_both_sites_serve_the_logo(tmp_path):
    async def go():
        for c in await clients(tmp_path):
            r = await c.get("/icon.svg")
            assert r.status == 200 and r.content_type == "image/svg+xml"
            await c.close()
    run(go())


def test_only_addresses_a_phone_can_reach_are_offered():
    adapters = [("PANGP Virtual Ethernet Adapter Secure Ethernet 2", 6, True, ["172.20.1.2"]), ("Hyper-V Virtual Ethernet Adapter vEthernet (WSL)", 6, False, ["172.23.128.1"]),
                ("VirtualBox Host-Only Ethernet Adapter", 6, False, ["192.168.56.1"]), ("Realtek PCIe GbE Ethernet", 6, True, ["10.0.0.4"]), ("Intel(R) Wi-Fi 7 BE200 Wi-Fi", 71, True, ["192.168.1.9"]),
                ("Microsoft Wi-Fi Direct Virtual Adapter #2", 71, False, ["192.168.137.1"])]
    assert certs.reachable(adapters) == ["192.168.1.9", "192.168.137.1", "10.0.0.4"]
