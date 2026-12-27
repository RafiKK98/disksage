use super::errors::{StorageError, StorageResult};
use rusqlite::Connection;
use std::path::Path;
use std::time::Duration;

pub const CURRENT_SCHEMA_VERSION: i32 = 1;

pub fn open_database(path: &Path) -> StorageResult<Connection> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| {
            StorageError::Database(format!("Could not create database directory: {error}"))
        })?;
    }

    let mut conn = Connection::open(path)?;
    configure_connection(&mut conn)?;
    run_migrations(&mut conn)?;
    Ok(conn)
}

pub fn open_in_memory() -> StorageResult<Connection> {
    let mut conn = Connection::open_in_memory()?;
    configure_connection(&mut conn)?;
    run_migrations(&mut conn)?;
    Ok(conn)
}

fn configure_connection(conn: &mut Connection) -> StorageResult<()> {
    conn.busy_timeout(Duration::from_secs(5))?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    Ok(())
}

fn run_migrations(conn: &mut Connection) -> StorageResult<()> {
    let version: i32 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;

    if version > CURRENT_SCHEMA_VERSION {
        return Err(StorageError::UnsupportedSchema(format!(
            "Database schema version {version} is newer than supported version {CURRENT_SCHEMA_VERSION}."
        )));
    }

    if version < 1 {
        let tx = conn.transaction()?;
        tx.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS scans (
                scan_id TEXT PRIMARY KEY NOT NULL,
                root TEXT NOT NULL,
                status TEXT NOT NULL,
                file_count INTEGER NOT NULL,
                directory_count INTEGER NOT NULL,
                total_bytes INTEGER NOT NULL,
                issue_count INTEGER NOT NULL,
                error_count INTEGER NOT NULL,
                warning_count INTEGER NOT NULL,
                started_at_ms INTEGER NOT NULL,
                finished_at_ms INTEGER NOT NULL,
                duration_ms INTEGER NOT NULL,
                failure_message TEXT,
                issues_json TEXT NOT NULL,
                analysis_json TEXT NOT NULL,
                state_generation INTEGER NOT NULL,
                persisted_at_ms INTEGER NOT NULL,
                updated_at_ms INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_scans_started_at ON scans(started_at_ms DESC, scan_id DESC);
            CREATE INDEX IF NOT EXISTS idx_scans_status ON scans(status, started_at_ms DESC);

            CREATE TABLE IF NOT EXISTS duplicate_reports (
                scan_id TEXT PRIMARY KEY NOT NULL REFERENCES scans(scan_id) ON DELETE CASCADE,
                status TEXT NOT NULL,
                report_json TEXT NOT NULL,
                generation INTEGER NOT NULL,
                updated_at_ms INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS cleanups (
                cleanup_id TEXT PRIMARY KEY NOT NULL,
                scan_id TEXT NOT NULL REFERENCES scans(scan_id) ON DELETE CASCADE,
                status TEXT NOT NULL,
                started_at_ms INTEGER NOT NULL,
                finished_at_ms INTEGER NOT NULL,
                report_json TEXT NOT NULL,
                generation INTEGER NOT NULL,
                persisted_at_ms INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_cleanups_scan ON cleanups(scan_id, finished_at_ms DESC);
            "#,
        )?;
        tx.pragma_update(None, "user_version", CURRENT_SCHEMA_VERSION)?;
        tx.commit()?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_in_memory_and_enforces_pragmas() {
        let conn = open_in_memory().expect("in-memory db should open");
        let version: i32 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(version, CURRENT_SCHEMA_VERSION);

        let fk: i32 = conn
            .query_row("PRAGMA foreign_keys", [], |row| row.get(0))
            .unwrap();
        assert_eq!(fk, 1);
    }
}
