"""Authenticated, bounded local inference API. Nothing is written from audio input."""
import argparse
import asyncio
from contextlib import asynccontextmanager
from collections import OrderedDict
import logging
import os
from pathlib import Path
import secrets
import re
import time

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, Response

from .protocol import MAX_BODY, INCREMENTAL_MAGIC, STREAM_FRAMES, decode_packet, encode_packet
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT / ".local"
os.environ.setdefault("TORCH_HOME", str(LOCAL / "models"))
log = logging.getLogger("karaoke")


def load_token():
    LOCAL.mkdir(exist_ok=True)
    path = LOCAL / "token.txt"
    if path.exists():
        token = path.read_text().strip()
        if len(token) < 32:
            raise RuntimeError("Invalid pairing token. Remove .local/token.txt and restart.")
        return token
    token = secrets.token_urlsafe(32)
    path.write_text(token, encoding="utf-8")
    return token


def create_app(separator_factory=None, token=None, device="cuda"):
    state = {"separator": None, "error": None, "busy": False, "last_ms": 0.0}
    streams = OrderedDict()
    pairing_token = token or load_token()

    @asynccontextmanager
    async def lifespan(app):
        def load():
            try:
                if separator_factory:
                    state["separator"] = separator_factory()
                else:
                    from .separator import DemucsSeparator
                    state["separator"] = DemucsSeparator(device)
            except Exception:
                log.exception("Model failed to load")
                state["error"] = "Model failed to load. Check the server terminal and rerun setup."
        task = asyncio.create_task(asyncio.to_thread(load))
        yield
        await task

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    # Only extension origins are accepted. The token remains in isolated extension
    # storage, never in the page's MAIN world. No credentials/cookies are used.
    app.add_middleware(
        CORSMiddleware, allow_origin_regex=r"chrome-extension://[a-p]{32}",
        allow_methods=["GET", "POST"], allow_headers=["Authorization", "Content-Type", "X-Karaoke-Stream"],
        expose_headers=["X-Inference-Ms"],
    )

    @app.get("/demo", response_class=HTMLResponse)
    async def demo():
        return (Path(__file__).with_name("demo.html")).read_text(encoding="utf-8")

    def authorize(request):
        origin = request.headers.get("origin", "")
        if origin and not re.fullmatch(r"chrome-extension://[a-p]{32}", origin):
            raise HTTPException(403, "Only Chrome extensions may use this service")
        supplied = request.headers.get("authorization", "")
        if not secrets.compare_digest(supplied, f"Bearer {pairing_token}"):
            raise HTTPException(401, "Pair the extension using .local/token.txt")

    @app.get("/health")
    async def health(request: Request):
        authorize(request)
        separator = state["separator"]
        return {
            "ready": separator is not None, "error": state["error"],
            "model": "htdemucs", "device": separator.name if separator else "Loading model…",
            "busy": state["busy"], "last_ms": round(state["last_ms"], 1),
            "sample_rate": 44100, "chunk_seconds": 4, "hop_seconds": 3,
            "stream_protocol": 3, "stream_hop_ms": 40,
            "stream_inference_ms": round(max(getattr(separator, "stream_ms", [0])[1:] or [0]), 1) if separator else 0,
        }

    @app.post("/separate")
    async def separate(request: Request):
        authorize(request)
        if state["separator"] is None:
            raise HTTPException(503, state["error"] or "Model is loading")
        if state["busy"]:
            raise HTTPException(429, "The GPU is busy; use one karaoke tab at a time")
        # Reserve the slot before awaiting the body to bound memory across clients.
        state["busy"] = True
        inference = None
        started = time.perf_counter()
        try:
            body = bytearray()
            async with asyncio.timeout(10):
                async for block in request.stream():
                    if len(body) + len(block) > MAX_BODY:
                        raise HTTPException(413, "Audio window is too large")
                    body.extend(block)
            try:
                sequence, audio = decode_packet(bytes(body))
            except ValueError as exc:
                raise HTTPException(400, str(exc)) from exc
            incremental = body[:4] == INCREMENTAL_MAGIC
            if incremental:
                stream_id = request.headers.get("x-karaoke-stream", "")
                if not re.fullmatch(r"[a-z0-9-]{36}", stream_id):
                    raise HTTPException(400, "Missing stream session")
                if sequence == 0:
                    streams[stream_id] = {"sequence": -1, "audio": np.zeros((2, STREAM_FRAMES), dtype=np.float32)}
                    streams.move_to_end(stream_id)
                    while len(streams) > 4:
                        streams.popitem(last=False)
                session = streams.get(stream_id)
                if session is None or session["sequence"] != sequence - 1:
                    raise HTTPException(409, "Audio stream reset required")
                count = audio.shape[1]
                session["audio"] = np.concatenate((session["audio"][:, count:], audio), axis=1)
                session["sequence"] = sequence
                audio = session["audio"]
            method = state["separator"].separate_stream if audio.shape[1] == STREAM_FRAMES else state["separator"].separate
            inference = asyncio.create_task(asyncio.to_thread(method, audio))
            result = await asyncio.shield(inference)
            output = encode_packet(sequence, result)
            state["last_ms"] = (time.perf_counter() - started) * 1000
            return Response(output, media_type="application/octet-stream",
                            headers={"X-Inference-Ms": str(round(state["last_ms"], 1)), "Cache-Control": "no-store"})
        except TimeoutError as exc:
            raise HTTPException(408, "Audio upload timed out") from exc
        finally:
            # A disconnected client must not release the GPU while its thread runs.
            if inference is not None and not inference.done():
                inference.add_done_callback(lambda _: state.update(busy=False))
            else:
                state["busy"] = False

    return app


def main():
    parser = argparse.ArgumentParser(description="Local Karaoke GPU service")
    parser.add_argument("--device", choices=["cuda", "cpu"], default="cuda")
    args = parser.parse_args()
    token = load_token()
    print("\nLocal Karaoke · http://127.0.0.1:8765")
    print("Pairing token (paste into the extension):\n" + token + "\n", flush=True)
    import uvicorn
    uvicorn.run(create_app(token=token, device=args.device), host="127.0.0.1", port=8765,
                access_log=False, log_level="info")


if __name__ == "__main__":
    main()
