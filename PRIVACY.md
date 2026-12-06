# FeedSculpt privacy policy

**Last updated: December 6, 2026**

FeedSculpt is an independent browser extension for filtering and ranking the X (formerly Twitter) timeline. It is not affiliated with X or Microsoft. The extension processes feed data for the features you turn on; there is no FeedSculpt account or FeedSculpt server that receives your feed.

## What FeedSculpt uses

- **X pages and posts.** On `x.com` and `twitter.com`, FeedSculpt reads supported timeline responses and visible page content. Depending on the feature, this includes post text and media references, account names, handles and IDs, timestamps, available engagement indicators, and feed context. It does not use this access to read direct messages or collect general browser history from unrelated sites.
- **Country-filter information.** It reads or looks up X's account-country or region information and may save that result with the corresponding X handle or account ID to apply your rules. This is X account metadata, not your device's GPS location.
- **Preferences and feedback.** It saves your filter and ranking settings, selected interests and models, user feedback, learned interests, and filtered-post history. It can keep local post and analysis caches and local diagnostics for maintenance and troubleshooting. This information is kept in your browser profile, including extension storage, IndexedDB, or local model storage as applicable.
- **Your X session.** When a feature requests feed, account, country, or search information, it may make a normal read-only request to X in the signed-in browser session. The page bridge uses X's session request authorization and anti-forgery value to make these same-site requests; it does not send those values to FeedSculpt or a model provider. FeedSculpt does not ask for your X password.

## Network activity and local inference

- **X and its media and static-file hosts.** X receives its own authenticated feed and account requests, which may include account identifiers and the search terms needed for enabled search or interest-based features. The extension may retrieve X media and read X-hosted public script files as text to identify X request metadata; it does not execute those downloaded files as extension code. These connections are governed by [X's privacy policy](https://x.com/en/privacy).
- **Optional model files.** On supported desktop builds, selected optional models may be downloaded from their upstream artifact provider, such as Hugging Face. Model files are downloaded for use on your device; your feed text, images and X session data are not sent to the model provider for inference. The download provider receives the connection request and normal network metadata, subject to its own privacy policy.
- **Desktop and Android differences.** The published v1.3.1 desktop package runs included neural models on-device for supported features. The separate v1.3.1 Edge Android build does not provide Sieve or ModernBERT neural inference. Local rule-based and compatible filtering and ranking features do not require a FeedSculpt backend.

FeedSculpt does not sell user data, use it for advertising, or send analytics or feed contents to a FeedSculpt server. The extension uses website data only to provide its disclosed filtering, ranking, and related controls. Diagnostics are local unless you choose to share them, for example when reporting an issue.

## Your choices, retention, and removal

You can disable FeedSculpt or individual features at any time. In its UI, you can clear the blocked-post log and learned-interest history and manage optional model files. Cached feed information and country metadata are periodically pruned; other local preferences and records may remain until cleared or the extension is removed. To remove FeedSculpt's local data completely, uninstall it from the browser profile. Removing FeedSculpt does not remove data already held by X or change X's history.

## Questions and changes

For questions, use the [FeedSculpt support and issue page](https://github.com/Maserbytes/x-algorithm/issues). That page is public; do not include passwords, session details, private content, or other sensitive information. Updates to this policy will be posted here.
