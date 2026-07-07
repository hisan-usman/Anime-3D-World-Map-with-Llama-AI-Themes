"""AnimeMap theme API — turns a text vibe into a full map palette.

Providers (tried in order):
  1. Claude (claude-opus-4-8, structured outputs)  — needs ANTHROPIC_API_KEY
  2. Hugging Face Inference Providers (Llama etc.) — needs HF_TOKEN

Run:  uvicorn main:app --port 8000   (from the backend/ directory)
Env:  reads backend/.env (ANTHROPIC_API_KEY, HF_TOKEN, HF_MODEL).
"""

import json
import os
import re
import time
from pathlib import Path

import anthropic
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from huggingface_hub import InferenceClient
from pydantic import BaseModel, Field, ValidationError

load_dotenv(Path(__file__).parent / ".env")

CLAUDE_MODEL = "claude-opus-4-8"
# First entry is configurable; the rest are fallbacks in case a model is gated
# for this token or temporarily unavailable on the inference providers.
HF_MODELS = [
    m
    for m in [
        os.environ.get("HF_MODEL"),
        "meta-llama/Llama-4-Maverick-17B-128E-Instruct",
        "meta-llama/Llama-3.3-70B-Instruct",
        "Qwen/Qwen2.5-72B-Instruct",
    ]
    if m
]

CACHE_FILE = Path(__file__).parent / "theme_cache.json"
RATE_LIMIT = 10  # requests per window per IP
RATE_WINDOW = 60  # seconds

HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
RGBA = re.compile(r"^rgba\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*(0|1|0?\.\d+)\s*\)$")


class ThemeRequest(BaseModel):
    prompt: str = Field(min_length=2, max_length=200)


class GeneratedPalette(BaseModel):
    """Mirrors the frontend Palette interface (src/palettes.ts), plus display metadata."""

    displayName: str = Field(description="Short evocative theme name, max 3 words")
    emoji: str = Field(description="A single emoji capturing the theme's mood")
    background: str
    residential: str
    grass: str
    wood: str
    sand: str
    park: str
    water: str
    waterway: str
    shoreline: str
    buildingBase: str
    buildingTop: str
    roadMinor: str
    roadMinorCasing: str
    roadMid: str
    roadMidCasing: str
    roadMajor: str
    roadMajorCasing: str
    motorway: str
    motorwayCasing: str
    path: str
    rail: str
    boundary: str
    text: str
    textHalo: str
    waterText: str
    waterTextHalo: str
    skyColor: str
    horizonColor: str
    fogColor: str
    hillshadeShadow: str
    hillshadeHighlight: str
    petal: str = Field(description="rgba(r, g, b, a) color for the floating petals")


SYSTEM_PROMPT = """\
You are the art director for AnimeMap, a Ghibli-inspired, anime-styled 3D web map \
rendered with MapLibre GL. The user gives you a vibe (a place, a season, a film mood, \
a time of day) and you answer with a complete, cohesive map color palette.

Craft rules — every palette must satisfy all of these:
- Painterly anime aesthetic: soft, slightly desaturated colors. Never pure #ffffff or #000000.
- background is the land "paper" color; residential is a barely-visible tint of it.
- grass, park, and wood are vegetation (wood darkest, park most saturated); sand sits \
between background and grass in warmth.
- water is the emotional anchor of the map; waterway is a lighter sibling; shoreline is \
a clearly stronger outline color of water (the hand-drawn coast line).
- Roads must read against background at a glance: roadMinor subtle, roadMid warmer, \
roadMajor stronger, motorway the boldest accent. Every *Casing must be distinctly darker \
than its fill — casings are the ink outlines that make the map feel drawn.
- buildingBase stays near the background tone (low-rise blocks); buildingTop is a tinted \
accent that tall towers grade into.
- text must be highly legible on background AND on vegetation; textHalo must be close to \
background. waterText must be legible on water; waterTextHalo close to water.
- skyColor is the upper sky, horizonColor the glow where sky meets land, fogColor close \
to background (it tints distant terrain).
- hillshadeShadow is a darker earth tone; hillshadeHighlight is lighter than background.
- petal is an rgba() color for floating ambient petals that suits the mood (pink for \
spring, gold for autumn, pale blue for snow...).
- Dark/night vibes: dark ground, glowing warm major roads, light text. Day vibes: light \
ground, dark text.

Every color field is 6-digit lowercase hex (#rrggbb), except petal which is rgba().\
"""

HF_JSON_INSTRUCTION = (
    "Respond with ONLY a single JSON object — no markdown, no code fences, no prose. "
    "It must contain exactly these string keys: "
    + ", ".join(GeneratedPalette.model_fields.keys())
)

app = FastAPI(title="AnimeMap Theme API", version="0.2.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        # Capacitor native app origins (iOS / Android WebView)
        "capacitor://localhost",
        "https://localhost",
        "http://localhost",
    ],
    allow_methods=["*"],
    allow_headers=["*"],
)

_anthropic_client: anthropic.Anthropic | None = None
_cache: dict[str, dict] = {}
_hits: dict[str, list[float]] = {}


def load_cache() -> None:
    if CACHE_FILE.exists():
        try:
            _cache.update(json.loads(CACHE_FILE.read_text()))
        except (json.JSONDecodeError, OSError):
            pass


def save_cache() -> None:
    try:
        CACHE_FILE.write_text(json.dumps(_cache, indent=1))
    except OSError:
        pass


load_cache()


def normalize(prompt: str) -> str:
    return " ".join(prompt.lower().split())


def check_rate_limit(ip: str) -> None:
    now = time.monotonic()
    window = [t for t in _hits.get(ip, []) if now - t < RATE_WINDOW]
    if len(window) >= RATE_LIMIT:
        raise HTTPException(429, "Slow down — try again in a minute ✿")
    window.append(now)
    _hits[ip] = window


def validate_colors(palette: GeneratedPalette) -> None:
    for field, value in palette.model_dump().items():
        if field in ("displayName", "emoji"):
            continue
        if field == "petal":
            if not (RGBA.match(value) or HEX.match(value)):
                raise HTTPException(502, f"Model returned invalid petal color: {value}")
        elif not HEX.match(value):
            raise HTTPException(502, f"Model returned invalid color for {field}: {value}")


# --- provider: Claude ---


def generate_with_claude(prompt: str) -> GeneratedPalette:
    global _anthropic_client
    if _anthropic_client is None:
        _anthropic_client = anthropic.Anthropic()
    response = _anthropic_client.messages.parse(
        model=CLAUDE_MODEL,
        max_tokens=4000,
        thinking={"type": "adaptive"},
        system=SYSTEM_PROMPT,
        messages=[{"role": "user", "content": f'Vibe: "{prompt}"'}],
        output_format=GeneratedPalette,
    )
    if response.stop_reason == "refusal":
        raise HTTPException(400, "That vibe was declined — try describing a scene or mood")
    if response.parsed_output is None:
        raise HTTPException(502, "Model returned an unparseable palette")
    return response.parsed_output


# --- provider: Hugging Face (open-source fallback) ---


def extract_json(text: str) -> dict:
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end <= start:
        raise ValueError("no JSON object in response")
    return json.loads(text[start : end + 1])


def generate_with_hf(prompt: str, token: str) -> tuple[GeneratedPalette, str]:
    client = InferenceClient(api_key=token)
    last_error: Exception | None = None
    for model in HF_MODELS:
        for _ in range(2):  # one retry per model for malformed JSON
            try:
                response = client.chat_completion(
                    model=model,
                    max_tokens=3000,
                    messages=[
                        {"role": "system", "content": SYSTEM_PROMPT},
                        {
                            "role": "user",
                            "content": f'Vibe: "{prompt}"\n\n{HF_JSON_INSTRUCTION}',
                        },
                    ],
                )
                text = response.choices[0].message.content or ""
                palette = GeneratedPalette.model_validate(extract_json(text))
                return palette, model
            except (ValueError, ValidationError, json.JSONDecodeError) as e:
                last_error = e  # malformed output — retry same model once
            except Exception as e:  # gated model, provider error → next model
                last_error = e
                break
    raise HTTPException(502, f"All open-source models failed ({type(last_error).__name__})")


# --- endpoints ---


@app.get("/api/health")
def health() -> dict:
    return {
        "ok": True,
        "cached_themes": len(_cache),
        "anthropic_configured": bool(os.environ.get("ANTHROPIC_API_KEY")),
        "hf_configured": bool(os.environ.get("HF_TOKEN")),
    }


@app.post("/api/theme")
def generate_theme(body: ThemeRequest, request: Request) -> dict:
    key = normalize(body.prompt)
    if key in _cache:
        return {"palette": _cache[key], "cached": True, "provider": "cache"}

    check_rate_limit(request.client.host if request.client else "unknown")
    prompt = body.prompt.strip()
    hf_token = os.environ.get("HF_TOKEN")
    provider = None
    palette = None

    # 1) Claude, if configured
    try:
        palette = generate_with_claude(prompt)
        provider = CLAUDE_MODEL
    except HTTPException:
        raise  # refusal / unparseable — real errors, don't mask with a fallback
    except (anthropic.AuthenticationError, TypeError):
        pass  # not configured → try open-source fallback
    except anthropic.RateLimitError:
        if not hf_token:
            raise HTTPException(429, "The AI is busy — try again shortly")
    except (anthropic.APIStatusError, anthropic.APIConnectionError):
        if not hf_token:
            raise HTTPException(502, "Could not reach the Claude API")

    # 2) Hugging Face open-source models
    if palette is None:
        if not hf_token:
            raise HTTPException(
                503, "Theme API is not configured (set ANTHROPIC_API_KEY or HF_TOKEN)"
            )
        palette, provider = generate_with_hf(prompt, hf_token)

    validate_colors(palette)
    _cache[key] = palette.model_dump()
    save_cache()
    return {"palette": _cache[key], "cached": False, "provider": provider}
