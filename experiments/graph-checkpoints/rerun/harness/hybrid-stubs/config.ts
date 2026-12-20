// STUB (simulation): the real config.ts needs zod. Returns the shipped
// defaults from the hybrid branch's DEFAULT_CONFIG for the fields the
// checkpoint CLI reads; no ~/.config file is read or written.
export function bootstrapConfigIfMissing(): void {}
export function loadConfig() {
    return {
        context_window_size: 200_000,
        checkpoint_dir_name: '.claude-checkpoints',
        checkpoint: { stale_after_days: 14, archive_keep_days: 90, resume_budget_chars: 25000, resume_mode: 'compact' as const, inject_on_clear: true }
    } as any;
}
