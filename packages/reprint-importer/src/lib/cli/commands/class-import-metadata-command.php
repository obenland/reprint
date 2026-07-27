<?php

namespace Reprint\Importer\Cli\Commands;

use Reprint\Importer\Cli\CliCommand;

/**
 * Print local import lifecycle metadata.
 */
class ImportMetadataCommand extends AbstractCliCommand {

    public function get_name(): string
    {
        return 'import-metadata';
    }

    public function get_short_description(): string
    {
        return 'Print local import lifecycle metadata as JSON';
    }

    public function get_usage(): string
    {
        return 'reprint import-metadata --state-dir=DIR';
    }

    public function get_long_description(): string
    {
        return "Reads --state-dir/.import-state.json and prints metadata for\n"
            . "host integrations. No network calls are made.\n";
    }

    public function get_extra_help(): ?string
    {
        return "Example:\n"
            . "  reprint import-metadata --state-dir=./state | jq '.hasCompletedOnce'\n";
    }

    public function get_positional_arguments(): array
    {
        return [];
    }

    public function get_filesystem_root_requirement(): string
    {
        return CliCommand::FILESYSTEM_ROOT_UNUSED;
    }

    protected function command_options(): array
    {
        return [
            $this->state_directory_option(),
        ];
    }
}
