// Customer notes (NEW_FEATURES_SPEC §2.1/2.2 + FLUTTER_SPEC §3.6).
// Data-entry guard so a runaway paste doesn't push multi-MB content
// into the DB. Matches the same convention the legacy Customer.notes
// column uses elsewhere in the app.
export const MAX_NOTE_CONTENT_LENGTH = 2000
