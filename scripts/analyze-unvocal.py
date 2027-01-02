"""Measure the original local fixture after real Chrome tab capture and AI.

Fixed-gain backing SNR and a two-source projection are controlled diagnostics,
not music benchmark SDR or a claim about commercial songs or singing.
"""
import json
import wave
from pathlib import Path
import numpy as np
from scipy.signal import resample_poly, correlate

ROOT = Path(__file__).resolve().parents[1]
FOLDER = ROOT / '.local/unvocal/test'


def read(name):
    with wave.open(str(ROOT / 'tests/fixtures' / name)) as reader:
        rate = reader.getframerate()
        samples = np.frombuffer(reader.readframes(reader.getnframes()), dtype='<i2').reshape(-1, 2).astype(np.float64) / 32768
    samples *= (.12 if name == 'instrumental.wav' else .08) / np.sqrt(np.mean(samples ** 2))
    return resample_poly(samples, 44100, rate, axis=0)


music, voice = (np.tile(read(name), (2, 1)) for name in ('instrumental.wav', 'speech.wav'))
mixture = music + voice
raw = np.fromfile(FOLDER / 'input.f32', dtype='<f4').reshape(-1, 2).astype(np.float64)
processed = np.fromfile(FOLDER / 'output.f32', dtype='<f4').reshape(-1, 2).astype(np.float64)
recording = json.loads((FOLDER / 'capture.json').read_text())
capture = recording['processed']
calibration = recording['calibration']
calibration_input = np.fromfile(FOLDER / 'calibration-input.f32', dtype='<f4').reshape(-1, 2)
calibration_output = np.fromfile(FOLDER / 'calibration-output.f32', dtype='<f4').reshape(-1, 2)
calibration_lag = int(np.argmax(correlate(calibration_output[:, 0], calibration_input[:, 0], mode='full', method='fft'))) - len(calibration_input) + 1
measured_delay = calibration_lag + calibration['output']['firstFrame'] - calibration['input']['firstFrame']
# Match raw tab audio against the known fixture independently of model output.
# The player seeks to the start before recording to avoid a loop boundary.
offset = int(np.argmax(correlate(mixture[:, 0], raw[:, 0], mode='valid', method='fft')))
reference = mixture[offset:offset + len(raw)]
input_gain = float(np.sum(raw * reference) / np.sum(reference ** 2))
input_corr = float(np.corrcoef(raw.ravel(), reference.ravel())[0, 1])
output_offset = offset + capture['output']['firstFrame'] - capture['input']['firstFrame'] - measured_delay
n = min(len(processed), len(music) - output_offset)
if output_offset < 0 or n < 44100:
    raise RuntimeError('Not enough aligned fixture audio')
backing, vocals = music[output_offset:output_offset + n], voice[output_offset:output_offset + n]
processed = processed[:n]
snr = lambda estimate, target: float(10 * np.log10(np.mean(target ** 2) / np.mean((estimate - target) ** 2)))
coefficients = np.linalg.lstsq(np.column_stack((backing.ravel(), vocals.ravel())), processed.ravel(), rcond=None)[0]
result = {
    'fixture': 'One original generated speech/instrumental mixture, no external songs.',
    'sample_rate': 44100, 'seconds': n / 44100,
    'raw_reference_correlation': input_corr, 'raw_gain': input_gain,
    'independently_measured_graph_delay_ms': measured_delay * 1000 / 44100,
    'model_buffer_ms': capture['delay'] * 1000 / 44100,
    'mixture_backing_snr_db': snr(backing + vocals, backing),
    'processed_backing_snr_db': snr(processed, backing),
    'music_projection_gain': float(coefficients[0]),
    'voice_projection_gain': float(coefficients[1]),
    'voice_projection_reduction_db': float(-20 * np.log10(max(abs(coefficients[1]), 1e-10))),
    'limitations': 'Controlled speech over instrumental, not singing/genre testing. Sound filters are active at their default 10 Hz / 21 kHz settings. Graph delay is calibrated independently with vocal removal at 0%; no gain fitting or output-dependent lag search is applied to the processed output score. Loopback capture, speaker and device latency are not included in this graph measurement.',
}
(FOLDER / 'quality.json').write_text(json.dumps(result, indent=2) + '\n')
print(json.dumps(result, indent=2))
assert input_corr > .99 and .95 < input_gain < 1.05, 'Captured input differs unexpectedly from the fixture'
assert result['processed_backing_snr_db'] > result['mixture_backing_snr_db'] + 5, 'AI did not improve the known backing by 5 dB'
assert result['voice_projection_reduction_db'] > 10, 'No substantial voice reduction in the captured output'
