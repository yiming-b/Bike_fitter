"""Local web server.

Two listeners, on purpose:
  * the app itself, on 127.0.0.1 only;
  * a tiny HTTPS one on the LAN that serves just the phone-camera page and the
    connection set-up messages, guarded by a one-time random token.
Video goes straight from phone to browser (WebRTC). It never passes through here.
"""
from __future__ import annotations

import asyncio
import mimetypes
import secrets
import ssl
from pathlib import Path

import segno
from aiohttp import web

from . import assets as store
from . import certs

WEB = Path(__file__).parent / "web"
CSP = (
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; "
    "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
)
ROLES = {"phone": "desk", "desk": "phone"}
MAX_QUEUE = 200


class Room:
    """Relays connection set-up messages between one phone and one computer."""

    def __init__(self) -> None:
        self.queues = {r: asyncio.Queue(MAX_QUEUE) for r in ROLES}
        self.waiting: dict[str, asyncio.Task] = {}


class Pages:
    """Counts the app's open windows, so that the Mac app knows when the last one closes."""

    def __init__(self) -> None:
        self.open, self.seen, self.stopping = 0, False, asyncio.Event()


PAGES: web.AppKey[Pages] = web.AppKey("pages", Pages)
ROOMS: web.AppKey[dict] = web.AppKey("rooms", dict)
PHONE_BASES: web.AppKey[list] = web.AppKey("phone_bases", list)


@web.middleware
async def headers(request: web.Request, handler):
    try:
        resp = await handler(request)
    except web.HTTPException as e:
        resp = e
    resp.headers["Content-Security-Policy"] = CSP
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Referrer-Policy"] = "no-referrer"
    resp.headers.setdefault("Cache-Control", "no-cache")
    if isinstance(resp, web.HTTPException):
        raise resp
    return resp


def local_only(allowed_hosts: set[str]):
    """Rejects other Host names, which blocks DNS-rebinding attacks."""
    @web.middleware
    async def check(request: web.Request, handler):
        if request.host.rsplit(":", 1)[0] not in allowed_hosts:
            raise web.HTTPForbidden(text="Open the app at http://localhost")
        return await handler(request)
    return check


def _room(request: web.Request) -> tuple[Room, str]:
    role = request.match_info["role"]
    room = request.app[ROOMS].get(request.match_info["token"])
    if role not in ROLES or room is None:
        raise web.HTTPNotFound(text="This link has expired. Scan a new code.")
    return room, role


async def send(request: web.Request) -> web.Response:
    room, role = _room(request)
    msg = await request.json()
    q = room.queues[ROLES[role]]
    if q.full():
        raise web.HTTPTooManyRequests()
    q.put_nowait(msg)
    return web.json_response({"ok": True})


async def receive(request: web.Request) -> web.Response:
    room, role = _room(request)
    q = room.queues[role]
    # A reloaded phone page leaves its old request waiting here, where it would
    # swallow the answer meant for the new page. The newest request wins.
    if role in room.waiting:
        room.waiting[role].cancel()
    getter = room.waiting[role] = asyncio.ensure_future(q.get())
    try:
        await asyncio.wait({getter}, timeout=20)
        replaced = room.waiting.get(role) is not getter
    finally:
        if room.waiting.get(role) is getter:
            del room.waiting[role]
        if not getter.done():
            getter.cancel()
    out = [getter.result()] if getter.done() and not getter.cancelled() else []
    if replaced and not out:
        return web.json_response([], status=409)
    while not q.empty():
        out.append(q.get_nowait())
    return web.json_response(out)


async def new_session(request: web.Request) -> web.Response:
    rooms = request.app[ROOMS]
    rooms.clear()  # one phone at a time; old links stop working
    token = secrets.token_urlsafe(16)
    rooms[token] = Room()
    links = []
    for base in request.app[PHONE_BASES]:
        url = f"{base}/phone#{token}"
        links.append({"url": url, "qr": segno.make(url, error="m").svg_data_uri(scale=6, border=3)})
    return web.json_response({"token": token, "links": links})


async def presence(request: web.Request) -> web.StreamResponse:
    """A connection that each window holds open for as long as it exists."""
    pages = request.app[PAGES]
    resp = web.StreamResponse(headers={"Content-Type": "text/event-stream"})
    await resp.prepare(request)
    pages.open, pages.seen = pages.open + 1, True
    try:
        while not pages.stopping.is_set():
            await resp.write(b": here\n\n")  # fails once the window is gone
            try:
                await asyncio.wait_for(pages.stopping.wait(), 1)
            except asyncio.TimeoutError:
                pass
    except ConnectionError:
        pass
    finally:
        pages.open -= 1
    return resp


async def _stop_pages(app: web.Application) -> None:
    app[PAGES].stopping.set()


def _page(name: str):
    async def handler(_: web.Request) -> web.FileResponse:
        return web.FileResponse(WEB / name)
    return handler


def _signalling(app: web.Application, rooms: dict) -> None:
    app[ROOMS] = rooms
    app.router.add_post("/signal/{token}/{role}", send)
    app.router.add_get("/signal/{token}/{role}", receive)


def make_apps(assets: Path, phone_bases: list[str], hosts: set[str] | None = None) -> tuple[web.Application, web.Application]:
    rooms: dict[str, Room] = {}
    desk = web.Application(middlewares=[headers, local_only(hosts or {"localhost", "127.0.0.1"})], client_max_size=256 * 1024)
    _signalling(desk, rooms)
    desk[PHONE_BASES] = phone_bases
    desk[PAGES] = Pages()
    desk.on_shutdown.append(_stop_pages)
    desk.router.add_get("/api/open", presence)
    desk.router.add_get("/", _page("index.html"))
    desk.router.add_get("/icon.svg", _page("icon.svg"))
    desk.router.add_get("/style.css", _page("style.css"))
    desk.router.add_post("/api/phone-session", new_session)
    desk.router.add_static("/js", WEB / "js")
    assets.mkdir(parents=True, exist_ok=True)
    desk.router.add_static("/assets", assets)

    phone = web.Application(middlewares=[headers], client_max_size=256 * 1024)
    _signalling(phone, rooms)
    phone.router.add_get("/phone", _page("phone.html"))
    phone.router.add_get("/icon.svg", _page("icon.svg"))
    phone.router.add_get("/phone.js", _page("phone.js"))
    phone.router.add_get("/level.js", _page("js/level.js"))
    return desk, phone


async def start(assets: Path, port: int, phone_port: int | None, lan_ip: str | None = None) -> list[web.AppRunner]:
    """Starts both listeners. phone_port=None keeps the app off the network."""
    for ext, kind in {".mjs": "text/javascript", ".js": "text/javascript", ".wasm": "application/wasm"}.items():
        mimetypes.add_type(kind, ext)  # Windows sometimes maps these wrongly
    ips = [] if phone_port is None else [lan_ip] if lan_ip else certs.lan_addresses()
    desk, phone = make_apps(assets, [f"https://{ip}:{phone_port}" for ip in ips])
    runners = [web.AppRunner(desk, access_log=None)]
    await runners[0].setup()
    await web.TCPSite(runners[0], "127.0.0.1", port).start()
    if ips:
        cert, key = certs.ensure_cert(store.HOME, ips)
        ctx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
        ctx.load_cert_chain(cert, key)
        runners.append(web.AppRunner(phone, access_log=None))
        await runners[1].setup()
        await web.TCPSite(runners[1], "0.0.0.0", phone_port, ssl_context=ctx).start()
    return runners
