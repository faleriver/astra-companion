"""Explicit, deterministic snapshot-only model view; UI retains Core original."""
import csv
import json


def snapshot_projection(content, is_error=False):
    if is_error:
        return content
    try:
        envelope = json.loads(content)
        if envelope.get("ok") is not True or envelope.get("error_code") or not envelope.get("request_id"):
            return content
        data = envelope["data"]
        cpu, memory, gpu = data["cpu"], data["memory"], data["gpu"]
        projected_gpu = {"exit_code": gpu["exit_code"]}
        if gpu["exit_code"] == 0 and not gpu.get("truncated") and not gpu.get("timed_out"):
            if "\n" in gpu["output"].strip():
                return content
            fields = next(csv.reader([gpu["output"].strip()]))
            if len(fields) != 6:
                return content
            projected_gpu.update(total_MiB=float(fields[2]), used_MiB=float(fields[3]),
                                 utilization_pct=float(fields[4]), temperature_C=float(fields[5]))
        else:
            projected_gpu.update(output=gpu.get("output"), timed_out=gpu.get("timed_out"), truncated=gpu.get("truncated"))
        projected = {"ok": True, "error_code": None, "request_id": envelope["request_id"],
            "projection": "snapshot/v1; full result in UI",
            "omitted_fields": ["processes", "disk", "cpu_counts", "gpu_identity"],
            "data": {"cpu_pct": cpu["percent"], "sample_s": cpu["sample_duration_seconds"],
                     "memory": {"used_pct": memory["percent"], "available_B": memory["available"], "total_B": memory["total"]},
                     "gpu": projected_gpu}}
        return json.dumps(projected, ensure_ascii=False, separators=(",", ":"))
    except (KeyError, ValueError, TypeError, StopIteration, csv.Error):
        # An unknown/error shape stays the original result and may explicitly
        # fail the input budget; it never becomes a fabricated success.
        return content
