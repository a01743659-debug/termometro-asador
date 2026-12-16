# Adversarial review of "Termómetro de asador v1" (before any code is written)

You are an adversarial reviewer. Find what will go wrong and which decisions are still silently
assumed, so the human can answer every question ONCE, upfront. Do not be polite; be precise.
Write your review in English or Spanish; the human reads Spanish.

## Read (read-only; modify nothing)
- The plan: `plans/pending/termometro-asador-v1.md` (phases 1–5, steps 1.1–5.1, decision table).
- Working proof of concept: `tp920_test.py` (connects to the TP920, logs in, decodes probes).
- Both paths are relative to the working directory you are started in.

## Current state (verified by the orchestrator, 2026-12-16)
- No project code exists beyond `tp920_test.py`. Nothing deployed. No GitHub repo yet.
- Verified live on the user's hardware: macOS (Apple Silicon MacBook) + Python 3.9 + bleak connects to a
  ThermoPro TP920 (2 probes), fixed login accepted, °C unit command accepted, telemetry frames
  `30 0f ...` decode to 59.7 / 61.2 °C, battery 90 %. Frames arrive only when a value changes (~every 3 s
  during the test).
- BLE only works when the script runs from Terminal.app (macOS Bluetooth privacy permission is granted
  to Terminal). The device accepts a single BLE client; the official app must be closed.
- Cloudflare account active (has one unrelated Worker). Supabase free project is paused, hence Cloudflare.
- Node 24 available, no wrangler installed (would use npx), no gh CLI, no Homebrew.
- User: high-school student in hora local, México; uses iPhone + Apple Watch. Budget: $0. Family (a few
  people) should see the page. Alerts via Telegram bot. Access via one shared family password.
  The GitHub repo will be PUBLIC.
- Cooking sessions of up to ~6–8 h, outdoors, Mac indoors or near the grill. hora local summer heat ~40 °C.

## Your output (markdown, ≤1500 words)
1. **Per step, in order.** For each: (a) the most likely way it fails, as a concrete sequence;
   (b) any decision it needs that the plan does not state, phrased as a question with a recommended
   answer; (c) ordering or blocker errors. Write "none" where truly nothing.
2. **Whole program.** Gaps: Mac sleep/lid/battery/App Nap behaviour, BLE range and reconnection,
   Cloudflare free-tier limits (Workers requests, D1 writes/reads, Cron), Telegram bot setup, security
   of a public repo + shared password + ingest token, data loss, time zones, cost of polling,
   iPhone Safari behaviour, anything else. Mark which limits you verified vs. guessed.
3. **The question list.** Every question for the human, deduplicated, each with 2–3 options,
   recommendation first, the steps it affects, and BLOCKING or LATER.
Verify claims against the files; mark anything you could not verify as a guess.
