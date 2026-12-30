import concurrent.futures
import threading
import time

from fastapi.testclient import TestClient
import numpy as np

from server.app import create_app
from server.protocol import FRAMES, HEADER, MAGIC, RATE, decode_packet, encode_packet

TOKEN = "test-token-with-at-least-thirty-two-characters"
AUTH = {"Authorization": f"Bearer {TOKEN}"}
ORIGIN = "chrome-extension://" + "a" * 32


class IdentitySeparator:
    name = "Test identity separator"

    def separate(self, audio):
        return audio


def wait_ready(client):
    for _ in range(200):
        if client.get("/health", headers=AUTH).json()["ready"]:
            return
        time.sleep(0.005)
    raise AssertionError("Model failed to initialize")


def packet(sequence=7):
    audio = np.zeros((2, FRAMES), dtype=np.float32)
    audio[0, :3] = [-1, 0.25, 0.75]
    return encode_packet(sequence, audio)


def test_authenticated_audio_roundtrip_and_origin_boundary():
    with TestClient(create_app(IdentitySeparator, TOKEN)) as client:
        wait_ready(client)
        assert client.get("/health").status_code == 401
        assert client.get("/health", headers={**AUTH, "Origin": "https://www.youtube.com"}).status_code == 403
        response = client.post("/separate", headers={**AUTH, "Origin": ORIGIN}, content=packet())
        assert response.status_code == 200
        assert response.headers["access-control-allow-origin"] == ORIGIN
        assert response.content == packet()
        sequence, audio = decode_packet(response.content)
        assert sequence == 7 and audio.shape == (2, FRAMES)


def test_rejects_malformed_or_oversized_audio_and_recovers():
    with TestClient(create_app(IdentitySeparator, TOKEN)) as client:
        wait_ready(client)
        bad = HEADER.pack(MAGIC, 1, 48000, FRAMES) + packet()[HEADER.size:]
        assert client.post("/separate", headers=AUTH, content=bad).status_code == 400
        assert client.post("/separate", headers=AUTH, content=packet() + b"x").status_code == 413
        assert client.post("/separate", headers=AUTH, content=b"short").status_code == 400
        assert client.post("/separate", headers=AUTH, content=packet()).status_code == 200


def test_concurrent_requests_cannot_overlap_gpu_inference():
    entered = threading.Event()
    release = threading.Event()

    class SlowSeparator(IdentitySeparator):
        def separate(self, audio):
            entered.set()
            release.wait(5)
            return audio

    with TestClient(create_app(SlowSeparator, TOKEN)) as client:
        wait_ready(client)
        with concurrent.futures.ThreadPoolExecutor() as pool:
            running = pool.submit(client.post, "/separate", headers=AUTH, content=packet())
            assert entered.wait(3)
            try:
                assert client.post("/separate", headers=AUTH, content=packet()).status_code == 429
            finally:
                release.set()
            assert running.result().status_code == 200


def test_lna_preflight_is_limited_to_extensions():
    with TestClient(create_app(IdentitySeparator, TOKEN)) as client:
        response = client.options("/separate", headers={"Origin": ORIGIN,
            "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type"})
        assert response.status_code == 200
        assert response.headers["access-control-allow-origin"] == ORIGIN
        assert client.options("/separate", headers={"Origin": "https://example.com",
            "Access-Control-Request-Method": "POST"}).status_code == 400
