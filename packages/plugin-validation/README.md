# `@nodebraid/plugin-validation`

Activation-scoped, renderer-independent graph validation capability for
NodeBraid. Domain Plugins register named synchronous validation rules for
`node`, `edge`, or `graph` scopes; the Service incrementally evaluates affected
entities and publishes frozen, canonically sorted `ValidationSnapshot` values
aligned with `documentRevision`, `portGeneration`, and `ruleGeneration`.

Rule registrations disappear with their owning Activation. Duplicate rule IDs
fail explicitly with `RULE_ALREADY_REGISTERED`. Rules that throw, return
thenables, or return malformed findings are isolated per rule via host
diagnostics and recorded in `failedRuleIds` without blocking Kernel commits or
affecting healthy rules.
