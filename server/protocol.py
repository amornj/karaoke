"""A bounded, lossless transport envelope around stereo PCM16 (little endian)."""
import struct

import numpy as np

HEADER = struct.Struct("<4sIII")
MAGIC = b"KAR1"
RATE = 44100
SECONDS = 4
FRAMES = RATE * SECONDS
STREAM_FRAMES = RATE
STREAM_HOP = 1764  # 40 ms
STREAM_OVERLAP = 441  # 10 ms crossfade
STREAM_LOOKAHEAD = 441  # 10 ms future context
STREAM_OUTPUT = STREAM_HOP + STREAM_OVERLAP
STREAM_MAGIC = b"KAR2"
INCREMENTAL_MAGIC = b"KAR3"
STREAM_INITIAL = STREAM_OUTPUT + STREAM_LOOKAHEAD
MAX_BODY = HEADER.size + FRAMES * 4


def decode_packet(body: bytes):
    if len(body) < HEADER.size:
        raise ValueError("Missing audio header")
    magic, sequence, rate, frames = HEADER.unpack_from(body)
    expected = {MAGIC: FRAMES, STREAM_MAGIC: STREAM_FRAMES,
                INCREMENTAL_MAGIC: STREAM_INITIAL if sequence == 0 else STREAM_HOP}.get(magic)
    if rate != RATE or frames != expected:
        raise ValueError("Invalid audio protocol, sample rate or window length")
    if len(body) != HEADER.size + frames * 4:
        raise ValueError("Audio length does not match header")
    audio = np.frombuffer(body, dtype="<i2", offset=HEADER.size)
    return sequence, audio.reshape(-1, 2).T.astype(np.float32) / 32768.0


def encode_packet(sequence: int, audio: np.ndarray) -> bytes:
    if audio.ndim != 2 or audio.shape[0] != 2 or audio.shape[1] not in (FRAMES, STREAM_FRAMES, STREAM_OUTPUT) or not np.isfinite(audio).all():
        raise ValueError("Invalid model output")
    # Hard limit rather than normalizing each window, which would pump the volume.
    pcm = np.rint(np.clip(audio.T, -1, 32767 / 32768) * 32768).astype("<i2")
    frames = audio.shape[1]
    magic = MAGIC if frames == FRAMES else STREAM_MAGIC
    return HEADER.pack(magic, sequence, RATE, frames) + pcm.tobytes()
