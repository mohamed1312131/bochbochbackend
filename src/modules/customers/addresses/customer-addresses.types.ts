// Customer addresses (NEW_FEATURES_SPEC §2.1/§2.2, FLUTTER_SPEC §3.7).
// Data-entry guards. Lengths mirror the DB column widths so that any
// over-length payload is rejected at the API boundary rather than
// failing the DB-side write.
export const MAX_ADDRESS_LABEL_LENGTH = 50
export const MAX_ADDRESS_LINE_LENGTH = 500
export const MAX_ADDRESS_CITY_LENGTH = 100
export const MAX_ADDRESS_DELIVERY_NOTES_LENGTH = 500
