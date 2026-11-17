"""Single-image OpenAI Images Edit transport with no automatic replay."""
from __future__ import annotations

import base64
import binascii
from dataclasses import dataclass
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import http.client
import json
import math
import os
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

ENDPOINT = "https://api.openai.com/v1/images/edits"
KNOWN_MODELS = {"gpt-image-2.6-sunburst", "gpt-image-2.6-flare"}
MAX_IMAGE_BYTES = 15 * 1024 * 1024 - 64  # JSON API data URL is limited to 20 MiB.
MAX_RESPONSE_BYTES = 64 * 1024 * 1024


@dataclass(frozen=True)
class Reference:
    role: str
    path: str
    sha256: str
    mime: str
    content: bytes


@dataclass(frozen=True)
class ImageRequest:
    request_id: str
    prompt: str
    references: tuple[Reference, ...]
    model: str
    size: str
    quality: str
    complexity: str
    timeout_seconds: int


@dataclass(frozen=True)
class ImageResult:
    content: bytes
    usage: dict | None
    request_id: str | None


class ProviderFailure(Exception):
    def __init__(self, code: str, *, request_id: str | None = None,
                 retry_after: float | None = None, uncertain: bool = False,
                 usage: dict | None = None):
        super().__init__(code)
        self.code = code
        self.request_id = request_id
        self.retry_after = retry_after
        self.uncertain = uncertain
        self.usage = usage


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _retry_after(raw: str | None) -> float:
    if not raw:
        return 0
    try:
        seconds = float(raw)
    except ValueError:
        try:
            parsed = parsedate_to_datetime(raw)
            seconds = (parsed - datetime.now(timezone.utc)).total_seconds()
        except (TypeError, ValueError, OverflowError):
            return 0
    return max(0, seconds) if math.isfinite(seconds) else 0


def _assert_options(model: str, size: str, quality: str, complexity: str) -> None:
    if model not in KNOWN_MODELS:
        raise ValueError("model must be an explicitly supported GPT-Image-2.6 model")
    try:
        width, height = map(int, size.split("x"))
    except (AttributeError, ValueError) as error:
        raise ValueError("size must be WIDTHxHEIGHT") from error
    if (min(width, height) < 16 or max(width, height) > 3840
            or width % 16 or height % 16 or max(width, height) > 3 * min(width, height)
            or not 655_360 <= width * height <= 8_294_400):
        raise ValueError("size is outside documented GPT-Image-2.6 bounds")
    if quality not in {"low", "medium", "high", "xhigh", "max"}:
        raise ValueError("quality must be explicit")
    if complexity not in {"low", "medium", "high"}:
        raise ValueError("complexity must be explicit")


class OpenAIImageProvider:
    def __init__(self, *, api_key: str | None = None, opener=None):
        self.api_key = api_key or os.environ.get("OPENAI_API_KEY")
        if not self.api_key or any(c.isspace() for c in self.api_key):
            raise ValueError("missing or invalid OPENAI_API_KEY")
        self._open = opener or build_opener(NoRedirect()).open

    def generate(self, image: ImageRequest) -> ImageResult:
        _assert_options(image.model, image.size, image.quality, image.complexity)
        payload = {
            "model": image.model,
            "size": image.size,
            "quality": image.quality,
            "complexity": image.complexity,
            "background": "transparent",
            "output_format": "png",
            "n": 1,
            "stream": False,
            "prompt": image.prompt,
            "images": [
                {"image_url": f"data:{ref.mime};base64,{base64.b64encode(ref.content).decode('ascii')}"}
                for ref in image.references
            ],
        }
        request = Request(ENDPOINT, method="POST", data=json.dumps(payload).encode("utf-8"), headers={
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            "X-Client-Request-Id": image.request_id,
        })
        request_id = None
        try:
            with self._open(request, timeout=image.timeout_seconds) as response:
                request_id = response.headers.get("x-request-id")
                raw = response.read(MAX_RESPONSE_BYTES + 1)
        except HTTPError as error:
            with error:
                request_id = error.headers.get("x-request-id")
                if error.code == 429:
                    retry_after = _retry_after(error.headers.get("Retry-After"))
                    try:
                        info = json.loads(error.read(65536))
                        quota = info["error"]["code"] in {"insufficient_quota", "billing_hard_limit_reached"}
                    except (ValueError, TypeError, KeyError, OSError, http.client.HTTPException):
                        quota = False
                    if quota:
                        raise ProviderFailure("billing_quota_429", request_id=request_id) from None
                    raise ProviderFailure("rate_limit_429", request_id=request_id, retry_after=retry_after) from None
                known = error.code in {400, 401, 403, 404, 413, 415, 422}
                raise ProviderFailure(f"http_{error.code}", request_id=request_id, uncertain=not known) from None
        except (URLError, TimeoutError, OSError, http.client.HTTPException):
            raise ProviderFailure("transport_interrupted", request_id=request_id, uncertain=True) from None
        if len(raw) > MAX_RESPONSE_BYTES:
            raise ProviderFailure("response_too_large", request_id=request_id, uncertain=True)
        usage = None
        try:
            result = json.loads(raw)
            usage = result.get("usage")
            images = result["data"]
            if not isinstance(images, list) or len(images) != 1:
                raise ValueError("expected a single image")
            content = base64.b64decode(images[0]["b64_json"], validate=True)
            if not content:
                raise ValueError("empty image")
        except (AttributeError, KeyError, TypeError, ValueError, binascii.Error):
            raise ProviderFailure("invalid_image_response", request_id=request_id, uncertain=True,
                                  usage=usage if isinstance(usage, dict) else None) from None
        return ImageResult(content, usage if isinstance(usage, dict) else None, request_id)
