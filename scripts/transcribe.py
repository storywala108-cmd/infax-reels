# Hindi word timings for an own-voice reel, with my standard settings:
# faster-whisper "small", int8, VAD on, beam 1, language hi, word timestamps.
# A third argument "pieces" cuts the audio at its pauses first: on a long file the model skips whole sentences.
# Usage: python transcribe.py <16k mono wav> <out.json> [pieces]   -> [{"w": word, "s": start, "e": end}, ...]
import json
import os
import sys
import wave

import numpy as np
from faster_whisper import WhisperModel

audio, out = sys.argv[1], sys.argv[2]
model = WhisperModel("small", device="cpu", compute_type="int8", cpu_threads=os.cpu_count() or 4, num_workers=2)

# the WAV is read here, not by faster-whisper: its PyAV call broke with a new PyAV release (2026-12-27)
with wave.open(audio) as f:
    if (f.getframerate(), f.getnchannels(), f.getsampwidth()) != (16000, 1, 2):
        sys.exit("needs a 16 kHz mono 16-bit WAV")
    x = np.frombuffer(f.readframes(f.getnframes()), np.int16).astype(np.float32) / 32768


def listen(sound, shift=0.0, vad=True):
    segments, _ = model.transcribe(sound, language="hi", beam_size=1, vad_filter=vad, word_timestamps=True, condition_on_previous_text=False)
    return [
        {"w": w.word.strip(), "s": round(w.start + shift, 3), "e": round(w.end + shift, 3)}
        for seg in segments
        for w in (seg.words or [])
        if w.word.strip()
    ]


if len(sys.argv) > 3 and sys.argv[3] == "pieces":
    sr, hop = 16000, 320
    level = np.sqrt(np.convolve(x**2, np.ones(3200) / 3200, "same"))[::hop]  # loudness over 0.2 s, every 20 ms
    words, a = [], 0
    while a < len(level):
        b = len(level)
        if b - a > 9 * 50:  # the quietest moment between 4 and 9 s is the cut
            b = a + 200 + int(np.argmin(level[a + 200 : a + 450]))
        words += listen(x[a * hop : b * hop], a * hop / sr, vad=False)
        a = b
else:
    words = listen(x)
with open(out, "w", encoding="utf-8") as f:
    json.dump(words, f, ensure_ascii=False)
print(len(words), "words")
