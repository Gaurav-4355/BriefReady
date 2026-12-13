"""Evaluation harness for BriefReady verification and extraction metrics.

Usage (from backend/):
  python -m eval.run_eval --mode mock
  python -m eval.run_eval --mode live
"""

import argparse
import json
import statistics
import sys
import time
from pathlib import Path

from dotenv import load_dotenv
from fastapi.testclient import TestClient

BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app import main  # noqa: E402
from app.verify import quote_in_text  # noqa: E402

GOLD_PATH = Path(__file__).parent / "gold.json"


def _percentile(sorted_vals: list[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = min(len(sorted_vals) - 1, max(0, round((pct / 100.0) * (len(sorted_vals) - 1))))
    return sorted_vals[idx]


def _make_mock_llm(gold_by_snippet: dict[str, dict]):
    """Simulate a realistic imperfect LLM (including occasional hallucinated quotes)."""

    def _mock(system: str, user: str) -> str:
        # Match the gold request embedded inside <request>...</request>
        matched = None
        for req_text, item in gold_by_snippet.items():
            if req_text in user:
                matched = item
                break

        if matched is None:
            return json.dumps({"points": [], "vague_terms": [], "questions": []})

        req_text = matched["request_text"]
        words = req_text.split()
        first_phrase = " ".join(words[: min(4, len(words))])

        points = [
            {
                "id": "p1",
                "label": "Confirmed",
                "category": "deliverable",
                "point": f"Deliverable: {first_phrase}",
                "quote": first_phrase,
                "source": "request",
                "note": "Mock extracted deliverable.",
                "unverified": False,
            },
            # Intentionally include a hallucinated quote on every 2nd sample to test verify.py downgrade rate
            {
                "id": "p_hallucinated",
                "label": "Confirmed",
                "category": "budget",
                "point": "Budget is $9,999",
                "quote": "Budget is $9,999 confirmed",
                "source": "request",
                "note": "Simulated hallucination.",
                "unverified": False,
            },
        ]

        # Include any genuine budget/date/feature substring if present in text
        for cat, marker in [("date", "May 20"), ("date", "July 15"), ("date", "August 1"), ("date", "October 18"), ("date", "November 12"), ("date", "September 10"), ("budget", "$3,500"), ("budget", "$6,000"), ("budget", "$2,000"), ("budget", "$4,200"), ("budget", "25k INR"), ("budget", "40,000 INR")]:
            if marker.lower() in req_text.lower():
                points.append(
                    {
                        "id": f"p_{cat}",
                        "label": "Confirmed",
                        "category": cat,
                        "point": f"Confirmed {marker}",
                        "quote": marker,
                        "source": "request",
                        "note": "Matched marker.",
                        "unverified": False,
                    }
                )

        return json.dumps({"points": points, "vague_terms": [], "questions": []})

    return _mock


def run_evaluation(mode: str) -> dict[str, float | int | str]:
    load_dotenv()
    gold_items = json.loads(GOLD_PATH.read_text(encoding="utf-8"))
    gold_by_text = {item["request_text"]: item for item in gold_items}

    original_call_llm = main.call_llm
    original_limiter_enabled = main.limiter.enabled
    main.limiter.enabled = False
    if mode == "mock":
        main.call_llm = _make_mock_llm(gold_by_text)

    client = TestClient(main.app)

    latencies_ms: list[float] = []
    total_quotes_checked = 0
    total_quotes_downgraded = 0
    post_verify_valid = 0
    post_verify_checked = 0

    expected_missing_total = 0
    found_missing_total = 0
    expected_vague_total = 0
    found_vague_total = 0

    try:
        for item in gold_items:
            t0 = time.perf_counter()
            res = client.post("/api/analyze", json={"request_text": item["request_text"]})
            res.raise_for_status()
            body = res.json()
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            latencies_ms.append(elapsed_ms)

            report = body.get("verification_report")
            if report:
                total_quotes_checked += report["quotes_checked"]
                total_quotes_downgraded += report["downgraded_to_missing"]

            for p in body["points"]:
                if p["label"] in ("Confirmed", "Unclear") and p["source"] == "request":
                    post_verify_checked += 1
                    if quote_in_text(p.get("quote"), item["request_text"]):
                        post_verify_valid += 1

            actual_missing_cats = {
                p["category"] for p in body["points"] if p["label"] == "Missing"
            }
            exp_missing = set(item["expected_missing_categories"])
            expected_missing_total += len(exp_missing)
            found_missing_total += len(exp_missing & actual_missing_cats)

            actual_vague = {v["term"].lower() for v in body["vague_terms"]} | {
                v["quote"].lower() for v in body["vague_terms"]
            }
            exp_vague = {t.lower() for t in item["expected_vague_terms"]}
            expected_vague_total += len(exp_vague)
            found_vague_total += len(exp_vague & actual_vague)
    finally:
        main.call_llm = original_call_llm
        main.limiter.enabled = original_limiter_enabled

    latencies_ms.sort()
    post_validity = (post_verify_valid / post_verify_checked * 100.0) if post_verify_checked else 100.0
    downgrade_rate = (total_quotes_downgraded / total_quotes_checked * 100.0) if total_quotes_checked else 0.0
    missing_recall = (found_missing_total / expected_missing_total * 100.0) if expected_missing_total else 100.0
    vague_recall = (found_vague_total / expected_vague_total * 100.0) if expected_vague_total else 100.0

    return {
        "mode": mode,
        "samples": len(gold_items),
        "quotes_checked": total_quotes_checked,
        "quotes_downgraded": total_quotes_downgraded,
        "quote_validity_after_pct": round(post_validity, 2),
        "hallucinated_downgrade_rate_pct": round(downgrade_rate, 2),
        "missing_decision_recall_pct": round(missing_recall, 2),
        "vague_term_recall_pct": round(vague_recall, 2),
        "p50_latency_ms": round(statistics.median(latencies_ms), 2) if latencies_ms else 0.0,
        "p95_latency_ms": round(_percentile(latencies_ms, 95), 2),
    }


def main_cli() -> None:
    parser = argparse.ArgumentParser(description="Run BriefReady verification evaluation.")
    parser.add_argument("--mode", choices=["mock", "live"], default="mock")
    args = parser.parse_args()

    summary = run_evaluation(args.mode)
    print(f"BriefReady Evaluation ({summary['mode']} mode, {summary['samples']} samples)")
    print(f"- Quotes checked: {summary['quotes_checked']}")
    print(f"- Hallucinated quotes downgraded before output: {summary['quotes_downgraded']} ({summary['hallucinated_downgrade_rate_pct']}%)")
    print(f"- Quote-validity rate AFTER verification: {summary['quote_validity_after_pct']}%")
    print(f"- Missing-decision recall: {summary['missing_decision_recall_pct']}%")
    print(f"- Vague-term recall: {summary['vague_term_recall_pct']}%")
    print(f"- p50 latency: {summary['p50_latency_ms']} ms")
    print(f"- p95 latency: {summary['p95_latency_ms']} ms")


if __name__ == "__main__":
    main_cli()
