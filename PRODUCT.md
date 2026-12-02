# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

delegated: TypeScript + Preact (popup/dashboard) + Vite (Manifest V3 multi-entry bundle) + ONNX Runtime Web / Transformers.js (local WebGPU & WASM workers) + IndexedDB

## Users

Twitter/X users on desktop Chrome, desktop Microsoft Edge, and Microsoft Edge on Android who want local, transparent control over what appears in their existing feed without external servers, subscriptions, or other extensions.

## Product Purpose

X Algorithm is a standalone Manifest V3 browser extension that quietly filters the posts in X's own **For You** and **Following** timelines using an on-device recommendation engine. It does not create a separate timeline or ask users to manage dozens of controls: the primary interaction is a single **On/Off** switch. All classification, filtering, scoring, and learning run locally.

## Positioning

Unlike keyword-muting scripts, X Algorithm runs a complete local candidate pool, semantic encoder, topic classifier, multi-category ragebait discriminator, country metadata cache, and adaptive learner — but applies the result directly to the feed X already renders. Advanced controls remain available in an optional dashboard for users who want them.

## Operating Context

- Primary surface: the user's existing `https://x.com/home` feed. A small **X Algorithm On/Off** control sits beside the For You / Following tabs. When on, posts that fail the user's local filters are hidden in place; when off, the feed is untouched.
- Secondary surface: toolbar popup with one on/off switch and a link to advanced settings.
- Optional surface: full configuration & analytics dashboard for topic weights, country rules, ragebait categories, presets, and local model controls.
- Mobile constraint: works on Microsoft Edge for Android without hard dependencies on desktop-only extension APIs (`offscreen`).

## Capabilities and Constraints

- Independent standalone operation; must not require X Analytics, X Pulse, X Bond Score, or any other extension.
- Local-only processing across three performance modes (Lightweight, Balanced, Maximum) using Web Workers, WebGPU/WASM, batching, and IndexedDB. Lightweight is zero-download and the Android-safe default.
- Honest geographic handling that distinguishes platform-inferred, self-reported, and unknown locations without fabricating nationality.
- Primary control is binary. Explicit advanced controls, strict exclusions, and account overrides still outrank learned signals.
- Real-data analytics with before/after feed composition comparisons; zero mock statistics.
- Fast page load: the content script is a small DOM observer, not a second timeline renderer.

## Brand Commitments

- Brand name: **X Algorithm**
- Tagline: **Your feed. Your rules.**
- Visual register: restrained X-native instrument UI (Lights Out black, Dim slate, Paper light themes synced cleanly), clean system typography, tabular numerals, high contrast, zero generic AI gradients.

## Product Principles

1. **Sovereign & Local**: Every embedding, cluster, filter, score, and preference vector executes on the user's device.
2. **Explainable by Default**: The background engine keeps per-signal reasoning; hidden posts expose the reason on hover, and the optional dashboard audits everything.
3. **Explicit Over Implicit**: The on/off switch is unambiguous; explicit advanced rules always override learned behavior.
4. **Native Continuity**: The user stays on X's own timeline — no second feed, no duplicate interactions, no layout takeover.
5. **Graceful Resilience**: Adapt to X GraphQL rotations, rate limits, missing location metadata, and mobile browser constraints without faking data.
