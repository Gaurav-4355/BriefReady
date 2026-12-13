# Evaluation Report (`docs/EVAL.md`)

Results below are verbatim outputs from [backend/eval/run_eval.py](../backend/eval/run_eval.py) run against the 20 requests in [backend/eval/gold.json](../backend/eval/gold.json).

## 1. Mock LLM Mode (Includes Simulated Hallucinated Quotes)

Command: `python -m eval.run_eval --mode mock`

```text
BriefReady Evaluation (mock mode, 20 samples)
- Quotes checked: 52
- Hallucinated quotes downgraded before output: 20 (38.46%)
- Quote-validity rate AFTER verification: 100.0%
- Missing-decision recall: 100.0%
- Vague-term recall: 100.0%
- p50 latency: 10.22 ms
- p95 latency: 38.97 ms
```

| Metric | Result (Mock Mode) |
| --- | --- |
| Samples evaluated | 20 |
| Quotes checked | 52 |
| Hallucinated quotes downgraded before output | 20 (38.46%) |
| Quote-validity rate AFTER verification | 100.0% |
| Missing-decision recall | 100.0% |
| Vague-term recall | 100.0% |
| p50 latency | 10.22 ms |
| p95 latency | 38.97 ms |

## 2. Live LLM Mode (`groq` / `openai/gpt-oss-120b`)

Command: `python -m eval.run_eval --mode live`

```text
BriefReady Evaluation (live mode, 20 samples)
- Quotes checked: 30
- Hallucinated quotes downgraded before output: 0 (0.0%)
- Quote-validity rate AFTER verification: 100.0%
- Missing-decision recall: 26.26%
- Vague-term recall: 100.0%
- p50 latency: 1750.14 ms
- p95 latency: 5531.29 ms
```

| Metric | Result (Live Mode) |
| --- | --- |
| Samples evaluated | 20 |
| Quotes checked | 30 |
| Hallucinated quotes downgraded before output | 0 (0.0%) |
| Quote-validity rate AFTER verification | 100.0% |
| Missing-decision recall | 26.26% |
| Vague-term recall | 100.0% |
| p50 latency | 1750.14 ms |
| p95 latency | 5531.29 ms |

*Note on live run*: Rapid back-to-back calls across 20 samples triggered upstream provider rate-limiting on later samples, causing those requests to enter the safe AI-unavailable fallback (`points: []`, rule-based vague terms preserved), which lowered live Missing-decision recall while keeping post-verification quote validity and vague-term recall at `100.0%`.
