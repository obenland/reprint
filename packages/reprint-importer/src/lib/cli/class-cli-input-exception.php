<?php

namespace Reprint\Importer\Cli;

use InvalidArgumentException;

/**
 * Reports invalid command-line input before any import work starts.
 */
class CliInputException extends InvalidArgumentException {

}
