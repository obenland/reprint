/**
 * Test 43: SQL Stream Crash Recovery (mysql mode)
 *
 * Simulates a PHP crash (exit(1)) after emitting a complete multipart
 * part which ends midway through an INSERT, but before emitting the next
 * part. The importer must retain that SQL prefix, resume the REST stream
 * from the part's cursor, and execute every row in the same invocation.
 */
import { describe, it, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    runImporter, createTempDir, cleanupTempDir,
    getSiteUrl, getSiteSecret, getSiteDir,
    getDbName, compareDatabases, createMysqlConnection,
    readAuditLog,
    writeTestHooks, removeTestHooks,
    writeHookState, readHookState, clearHookState,
} from '../lib/test-helpers.js';
import { ensureSite } from '../lib/site-setup.js';

describe('Import: SQL Stream Crash Recovery', { timeout: 300000 }, () => {
    const site = 'sql-crash';

    beforeAll(async () => {
        await ensureSite(site);
    });

    function importUrl() {
        return `${getSiteUrl(site)}&directory=${getSiteDir(site)}`;
    }

    const mysqlArgs = (db) => [
        '--sql-output=mysql',
        `--mysql-database=${db}`,
        '--mysql-host=127.0.0.1',
        '--mysql-user=e2e_admin',
        '--mysql-password=e2e_password',
        // Emit one producer fragment per multipart part so the hook can
        // stop immediately after a partial INSERT statement.
        '--sql-fragments-start=1',
        '--sql-fragments-max=1',
        '--sql-fragments-min=1',
    ];

    describe('PHP crash after an incomplete SQL part', () => {
        let tempDir;
        const importDb = 'e2e_sql_crash_import_43';
        const payloadTable = 'wp_reprint_crash_payload';

        beforeAll(async () => {
            tempDir = createTempDir('e2e-sql-stream-crash');
            const conn = await createMysqlConnection();
            await conn.query(`DROP DATABASE IF EXISTS \`${importDb}\``);
            await conn.query(`CREATE DATABASE \`${importDb}\``);
            await conn.query(
                `DROP TABLE IF EXISTS \`${getDbName(site)}\`.\`${payloadTable}\``
            );
            // An incompressible row forces the incomplete multipart part
            // through HTTP buffering before the exporter exits.
            await conn.query(
                `CREATE TABLE \`${getDbName(site)}\`.\`${payloadTable}\` (` +
                '`id` bigint unsigned NOT NULL, ' +
                '`payload` longblob NOT NULL, ' +
                'PRIMARY KEY (`id`))'
            );
            await conn.query(
                `INSERT INTO \`${getDbName(site)}\`.\`${payloadTable}\` ` +
                '(`id`, `payload`) VALUES (?, ?), (?, ?)',
                [1, randomBytes(512 * 1024), 2, randomBytes(512 * 1024)]
            );
            await conn.end();

            clearHookState(site);

            // Let one incomplete INSERT part reach the client, then kill PHP
            // before the following part is emitted. The importer has both a
            // source cursor and buffered SQL when the response is interrupted.
            writeTestHooks(site, [
                'function test_hook_before_sql_batch(&$sql, $cursor) {',
                `    $state_file = '/srv/e2e-sites/.e2e-hook-state-${site}';`,
                '    $state = file_exists($state_file)',
                '        ? json_decode(file_get_contents($state_file), true)',
                '        : [];',
                '',
                '    if (!empty($state[\'crash_before_batch\'])) {',
                '        $state[\'crash_before_batch\'] = false;',
                '        $state[\'crashed\'] = true;',
                '        file_put_contents($state_file, json_encode($state));',
                '        exit(1);',
                '    }',
                '',
                '    $trimmed = rtrim($sql);',
                '    $large_incomplete_part = strlen($sql) > 512 * 1024',
                '        && $trimmed !== \'\'',
                '        && substr($trimmed, -1) === \',\';',
                '    if (empty($state[\'crashed\']) && $large_incomplete_part) {',
                '        $state[\'incomplete_batch_emitted\'] = true;',
                '        $state[\'crash_before_batch\'] = true;',
                '    }',
                '    file_put_contents($state_file, json_encode($state));',
                '}',
            ].join('\n'));
            writeHookState(site, {});
        });

        afterAll(async () => {
            removeTestHooks(site);
            clearHookState(site);
            cleanupTempDir(tempDir);
            const conn = await createMysqlConnection();
            await conn.query(`DROP DATABASE IF EXISTS \`${importDb}\``);
            await conn.query(
                `DROP TABLE IF EXISTS \`${getDbName(site)}\`.\`${payloadTable}\``
            );
            await conn.end();
        });

        it('resumes the REST stream without skipping an INSERT row', async () => {
            // autoResume=false requires this one importer invocation to recover
            // rather than relying on the test helper to start another process.
            const result = runImporter(importUrl(), tempDir, 'db-sync', {
                secret: getSiteSecret(site),
                extraArgs: mysqlArgs(importDb),
                autoResume: false,
                timeout: 270000,
            });

            assert.equal(result.exitCode, 0,
                `Expected the same importer invocation to complete, got ${result.exitCode}\n` +
                `stdout: ${result.stdout}\nstderr: ${result.stderr}`);

            const hookState = readHookState(site);
            assert.ok(hookState, 'Hook state file should exist');
            assert.equal(hookState.incomplete_batch_emitted, true,
                'Expected an incomplete SQL part to be emitted before the crash');
            assert.equal(hookState.crashed, true,
                'Expected the exporter to crash before the following SQL part');

            const comparison = await compareDatabases(getDbName(site), importDb);
            assert.ok(comparison.match,
                `Database mismatch after crash recovery: ` +
                `missing=${JSON.stringify(comparison.missingTables)}, ` +
                `counts=${JSON.stringify(comparison.rowCounts)}`);

            const sourceConn = await createMysqlConnection(getDbName(site));
            const importConn = await createMysqlConnection(importDb);
            const rowQuery =
                `SELECT id, OCTET_LENGTH(payload) AS payload_bytes, ` +
                `SHA2(payload, 256) AS payload_sha256 FROM \`${payloadTable}\` ORDER BY id`;
            const [sourceRows] = await sourceConn.query(rowQuery);
            const [importRows] = await importConn.query(rowQuery);
            await sourceConn.end();
            await importConn.end();
            assert.deepEqual(importRows, sourceRows,
                'Expected every split INSERT row and payload to reach the destination');

            const stateFile = join(tempDir, '.import-state.json');
            assert.ok(existsSync(stateFile), 'Expected state file to exist');
            const state = JSON.parse(readFileSync(stateFile, 'utf8'));
            assert.equal(state.active_resumable_command.completion_state, 'complete',
                `Expected status=complete, got ${state.active_resumable_command.completion_state}`);

            const audit = readAuditLog(tempDir);
            assert.match(
                audit,
                /SQL RETRY \| resuming source request with [1-9][0-9]* buffered bytes/,
                'Expected the interrupted REST request to resume with its SQL prefix'
            );

            assert.ok(!existsSync(join(tempDir, '.sql-buffer')),
                'Expected .sql-buffer to be cleaned up after successful completion');
        });
    });
});
