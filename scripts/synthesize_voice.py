import sys
import os
import hashlib
import asyncio
import re
import shutil

import edge_tts

if sys.platform == "win32":
    import io
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
    sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding="utf-8")

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AUDIO_CACHE_DIR = os.path.join(ROOT_DIR, "public", "audio_cache")
DIST_CACHE_DIR = os.path.join(ROOT_DIR, "dist", "audio_cache")
os.makedirs(AUDIO_CACHE_DIR, exist_ok=True)
os.makedirs(DIST_CACHE_DIR, exist_ok=True)


def is_devanagari(text: str) -> bool:
    return bool(re.search(r"[\u0900-\u097F]", text))


def is_hinglish_or_indian(text: str) -> bool:
    if is_devanagari(text):
        return True
    indian_keywords = (
        r"\b(namaste|kya|hai|hain|kaise|kaisi|kaisa|aap|tum|mera|meri|mere|mujhe|hum|theek|nahi|"
        r"shukriya|dhanyavaad|baat|suno|kaho|accha|achha|bohot|bahut|pranam|chetana|ji|rukiye|maan|lijiye)\b"
    )
    return bool(re.search(indian_keywords, text, re.IGNORECASE))


async def synthesize(text: str, voice_override: str = None) -> str:
    clean = re.sub(r"[*_#`~]", "", text).strip()
    clean = re.sub(r"\s+", " ", clean)
    if not clean:
        return ""

    # Strictly FEMALE Indian & Multilingual neural voices (matching emo-girl / Chetana final edition)
    if voice_override:
        candidate_voices = [voice_override]
    elif is_devanagari(clean):
        candidate_voices = ["hi-IN-SwaraNeural", "en-IN-NeerjaExpressiveNeural", "en-IN-NeerjaNeural"]
    elif is_hinglish_or_indian(clean):
        candidate_voices = ["en-IN-NeerjaExpressiveNeural", "en-IN-NeerjaNeural", "hi-IN-SwaraNeural"]
    else:
        candidate_voices = [
            "en-IN-NeerjaExpressiveNeural",
            "en-IN-NeerjaNeural",
            "en-US-EmmaMultilingualNeural",
            "hi-IN-SwaraNeural",
        ]

    key = hashlib.md5(f"chetana_female_v2:{clean}".encode("utf-8")).hexdigest()
    rel_url = f"/audio_cache/{key}.mp3"
    pub_path = os.path.join(AUDIO_CACHE_DIR, f"{key}.mp3")
    dist_path = os.path.join(DIST_CACHE_DIR, f"{key}.mp3")

    if os.path.exists(pub_path) and os.path.getsize(pub_path) > 200:
        if not os.path.exists(dist_path):
            try:
                shutil.copyfile(pub_path, dist_path)
            except Exception:
                pass
        return rel_url

    last_err = None
    for voice in candidate_voices:
        try:
            comm = edge_tts.Communicate(clean, voice)
            await comm.save(pub_path)
            if os.path.exists(pub_path) and os.path.getsize(pub_path) > 200:
                try:
                    shutil.copyfile(pub_path, dist_path)
                except Exception:
                    pass
                return rel_url
        except Exception as exc:
            last_err = exc
            continue

    if last_err:
        raise last_err
    return ""


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python synthesize_voice.py <text> [voice]")
        sys.exit(1)

    input_text = sys.argv[1]
    v_override = sys.argv[2] if len(sys.argv) > 2 else None

    try:
        result = asyncio.run(synthesize(input_text, v_override))
        print(result)
    except Exception as err:
        print(f"ERROR: {err}", file=sys.stderr)
        sys.exit(1)
