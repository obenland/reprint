<?php

namespace Reprint\Importer\Cli\Commands;

/**
 * Pull remote files into the local tree.
 */
class FilesPullCommand extends AbstractCliCommand {

    public function get_name(): string
    {
        return 'files-pull';
    }

    public function get_aliases(): array
    {
        return ['files-sync'];
    }

    public function get_short_description(): string
    {
        return 'Pull all files (initial) or only changes (delta)';
    }

    public function get_long_description(): string
    {
        return "Downloads files from the remote site into --fs-root.\n"
            . "\n"
            . "On the first run, indexes the full remote directory tree and then\n"
            . "downloads every file. On subsequent runs, re-indexes the remote tree,\n"
            . "diffs against the local index, and downloads only what changed.\n"
            . "Interrupted pulls resume from the last saved cursor.\n"
            . "\n"
            . "Runs files-index internally when no index exists yet.\n";
    }

    public function get_extra_help(): ?string
    {
        return "Filter modes:\n"
            . "  none             Pull all files (default)\n"
            . "  essential-files   Skip uploads, pull only code/config/themes/plugins.\n"
            . "                    The skipped file list is saved for later retrieval.\n"
            . "  skipped-earlier   Pull only files skipped by a prior essential-files run.\n"
            . "\n"
            . "Output files:\n"
            . "  (fs-root)/                              Downloaded files\n"
            . "  .import-index.jsonl                     Local file index\n"
            . "  .import-remote-index.jsonl              Remote index snapshot\n"
            . "  .import-download-list.jsonl             Files pending download\n"
            . "  .import-download-list-skipped.jsonl     Skipped files (when --filter=essential-files)\n"
            . "  .import-state.json                      Resumable state\n"
            . "  .import-audit.log                       Audit log\n";
    }

    protected function command_options(): array
    {
        return [
            $this->state_directory_option(),
            $this->filesystem_root_option(),
            $this->secret_option(),
            $this->abort_option(),
            $this->verbose_option(),
            $this->no_follow_symlinks_option(),
            ...$this->follow_symlinks_options(),
            $this->filesystem_nonempty_option(),
            $this->include_caches_option(),
            $this->filter_option(),
            $this->extra_directory_option(),
            ...$this->file_selection_options(),
        ];
    }
}
