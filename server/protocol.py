"""A bounded, lossless transport envelope around stereo PCM16 (little endian)."""
import struct

import numpy as np

HEADER = struct.Struct("<4sIII")
MAGIC = b"KAR1"
RATE = 44100
SECONDS = 4
FRAMES = RATE * SECONDS
MAX_BODY = HEADER.size + FRAMES * 4


def decode_packet(body: bytes):
    if len(body) < HEADER.size:
        raise ValueError("Missing audio header")
    magic, sequence, rate, frames = HEADER.unpack_from(body)
    if magic != MAGIC or rate != RATE or frames != FRAMES:
        raise ValueError("Expected KAR1, 44100 Hz, four seconds of stereo PCM16")
    if len(body) != HEADER.size + frames * 4:
        raise ValueError("Audio length does not match header")
    audio = np.frombuffer(body, dtype="<i2", offset=HEADER.size)
    return sequence, audio.reshape(-1, 2).T.astype(np.float32) / 32768.0


def encode_packet(sequence: int, audio: np.ndarray) -> bytes:
    if audio.shape != (2, FRAMES) or not np.isfinite(audio).all():
        raise ValueError("Invalid model output")
    # Hard limit rather than normalizing each window, which would pump the volume.
    pcm = np.rint(np.clip(audio.T, -1, 32767 / 32768) * 32768).astype("<i2")
    return HEADER.pack(MAGIC, sequence, RATE, FRAMES) + pcm.tobytes()
