# Changelog

## FeedSculpt v1.3.0 (private release candidate)

- **Feed control:** Country and region filtering with Smooth and Strict modes, quote/repost attribution, deduplicated feed statistics, independent content filters, and transparent Blocked history. Freeze Timeline and floating controls were retired.
- **Local detection:** Added Mild and Full ragebait restrictions without changing classifier thresholds. This private desktop build includes the verified ModernBERT Q8 and Sieve QUInt8 defaults for new installations. Existing model selections, imports and stored data are retained. Android neural inference is deferred.
- **Popup:** FeedSculpt branding, six single-line tabs, System/Light/Dark appearance, and an optional model manager.
- **Final QA fixes:** Serialize concurrent model install starts; verify bundled Sieve through the same checksum action as an imported model; improve active checkbox and switch contrast in both themes; remove the unused scripting permission; keep independent filters applied across equivalent preference broadcasts and ragebait-only changes.

The exact Sieve QUInt8 desktop build is private while redistribution permission remains unconfirmed. Do not publish the private artifacts.
