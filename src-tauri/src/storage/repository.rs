use super::errors::{StorageError, StorageResult};
use crate::models::{
    ClearHistoryResponse, CleanupReport, DuplicateReport, HistoryListQuery, HistoryScanItem,
    HistorySort, ScanHistoryDetail, ScanHistoryPage, ScanIssue, ScanResult, ScanStatus,
    ScanSummary, StorageAnalysis,
};
use rusqlite::{Connection, OptionalExtension, params};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|d| i64::try_from(d.as_millis()).ok())
        .unwrap_or(0)
}

pub struct HistoryStore {
    conn: Mutex<Connection>,
}

impl HistoryStore {
    pub fn new(conn: Connection) -> Self {
        Self {
            conn: Mutex::new(conn),
        }
    }

    pub fn persist_scan(
        &self,
        result: &ScanResult,
        analysis: &StorageAnalysis,
        generation: u64,
    ) -> StorageResult<bool> {
        let conn = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let now = now_ms();
        let issues_json = serde_json::to_string(&result.issues)?;
        let analysis_json = serde_json::to_string(analysis)?;
        let status = serde_json::to_string(&result.summary.status)?
            .trim_matches('"')
            .to_string();

        let existing: Option<(u64,)> = conn
            .query_row(
                "SELECT state_generation FROM scans WHERE scan_id = ?",
                params![result.scan_id],
                |row| Ok((row.get(0)?,)),
            )
            .optional()?;

        if let Some((existing_gen,)) = existing {
            if generation <= existing_gen {
                return Ok(false);
            }
        }

        conn.execute(
            r#"
            INSERT INTO scans (
                scan_id, root, status, file_count, directory_count, total_bytes,
                issue_count, error_count, warning_count, started_at_ms, finished_at_ms,
                duration_ms, failure_message, issues_json, analysis_json, state_generation,
                persisted_at_ms, updated_at_ms
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(scan_id) DO UPDATE SET
                root = excluded.root,
                status = excluded.status,
                file_count = excluded.file_count,
                directory_count = excluded.directory_count,
                total_bytes = excluded.total_bytes,
                issue_count = excluded.issue_count,
                error_count = excluded.error_count,
                warning_count = excluded.warning_count,
                started_at_ms = excluded.started_at_ms,
                finished_at_ms = excluded.finished_at_ms,
                duration_ms = excluded.duration_ms,
                failure_message = excluded.failure_message,
                issues_json = excluded.issues_json,
                analysis_json = excluded.analysis_json,
                state_generation = excluded.state_generation,
                updated_at_ms = excluded.updated_at_ms
            WHERE excluded.state_generation >= scans.state_generation
            "#,
            params![
                result.scan_id,
                result.summary.root,
                status,
                result.summary.file_count as i64,
                result.summary.directory_count as i64,
                result.summary.total_bytes as i64,
                result.summary.issue_count as i64,
                result.summary.error_count as i64,
                result.summary.warning_count as i64,
                result.summary.started_at_ms,
                result.summary.finished_at_ms,
                result.summary.duration_ms as i64,
                result.failure_message,
                issues_json,
                analysis_json,
                generation as i64,
                now,
                now,
            ],
        )?;

        Ok(true)
    }

    pub fn persist_duplicate_report(
        &self,
        scan_id: &str,
        report: &DuplicateReport,
        generation: u64,
    ) -> StorageResult<bool> {
        let conn = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let now = now_ms();
        let report_json = serde_json::to_string(report)?;
        let status = serde_json::to_string(&report.status)?
            .trim_matches('"')
            .to_string();

        let scan_exists: bool = conn.query_row(
            "SELECT COUNT(*) FROM scans WHERE scan_id = ?",
            params![scan_id],
            |row| Ok(row.get::<_, i64>(0)? > 0),
        )?;

        if !scan_exists {
            return Ok(false);
        }

        let existing: Option<(u64,)> = conn
            .query_row(
                "SELECT generation FROM duplicate_reports WHERE scan_id = ?",
                params![scan_id],
                |row| Ok((row.get(0)?,)),
            )
            .optional()?;

        if let Some((existing_gen,)) = existing {
            if generation <= existing_gen {
                return Ok(false);
            }
        }

        conn.execute(
            r#"
            INSERT INTO duplicate_reports (scan_id, status, report_json, generation, updated_at_ms)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(scan_id) DO UPDATE SET
                status = excluded.status,
                report_json = excluded.report_json,
                generation = excluded.generation,
                updated_at_ms = excluded.updated_at_ms
            WHERE excluded.generation >= duplicate_reports.generation
            "#,
            params![scan_id, status, report_json, generation as i64, now],
        )?;

        conn.execute(
            "UPDATE scans SET state_generation = MAX(state_generation, ?), updated_at_ms = ? WHERE scan_id = ?",
            params![generation as i64, now, scan_id],
        )?;

        Ok(true)
    }

    pub fn persist_cleanup_report(
        &self,
        scan_id: &str,
        report: &CleanupReport,
        scan_update: Option<(&ScanResult, &StorageAnalysis)>,
        duplicate_update: Option<&DuplicateReport>,
        generation: u64,
    ) -> StorageResult<bool> {
        let mut conn = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let tx = conn.transaction()?;
        let now = now_ms();
        let report_json = serde_json::to_string(report)?;
        let status = serde_json::to_string(&report.status)?
            .trim_matches('"')
            .to_string();

        let scan_exists: bool = tx.query_row(
            "SELECT COUNT(*) FROM scans WHERE scan_id = ?",
            params![scan_id],
            |row| Ok(row.get::<_, i64>(0)? > 0),
        )?;

        if !scan_exists {
            tx.rollback()?;
            return Ok(false);
        }

        if let Some((res, analysis)) = scan_update {
            let issues_json = serde_json::to_string(&res.issues)?;
            let analysis_json = serde_json::to_string(analysis)?;
            let scan_status = serde_json::to_string(&res.summary.status)?
                .trim_matches('"')
                .to_string();

            tx.execute(
                r#"
                UPDATE scans SET
                    root = ?,
                    status = ?,
                    file_count = ?,
                    directory_count = ?,
                    total_bytes = ?,
                    issue_count = ?,
                    error_count = ?,
                    warning_count = ?,
                    failure_message = ?,
                    issues_json = ?,
                    analysis_json = ?,
                    state_generation = MAX(state_generation, ?),
                    updated_at_ms = ?
                WHERE scan_id = ?
                "#,
                params![
                    res.summary.root,
                    scan_status,
                    res.summary.file_count as i64,
                    res.summary.directory_count as i64,
                    res.summary.total_bytes as i64,
                    res.summary.issue_count as i64,
                    res.summary.error_count as i64,
                    res.summary.warning_count as i64,
                    res.failure_message,
                    issues_json,
                    analysis_json,
                    generation as i64,
                    now,
                    scan_id,
                ],
            )?;
        }

        if let Some(dup) = duplicate_update {
            let dup_status = serde_json::to_string(&dup.status)?
                .trim_matches('"')
                .to_string();
            let dup_json = serde_json::to_string(dup)?;
            tx.execute(
                r#"
                INSERT INTO duplicate_reports (scan_id, status, report_json, generation, updated_at_ms)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(scan_id) DO UPDATE SET
                    status = excluded.status,
                    report_json = excluded.report_json,
                    generation = MAX(duplicate_reports.generation, excluded.generation),
                    updated_at_ms = excluded.updated_at_ms
                "#,
                params![scan_id, dup_status, dup_json, generation as i64, now],
            )?;
        }

        tx.execute(
            r#"
            INSERT INTO cleanups (cleanup_id, scan_id, status, started_at_ms, finished_at_ms, report_json, generation, persisted_at_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(cleanup_id) DO NOTHING
            "#,
            params![
                report.cleanup_id,
                scan_id,
                status,
                report.started_at_ms,
                report.finished_at_ms,
                report_json,
                generation as i64,
                now,
            ],
        )?;

        tx.commit()?;
        Ok(true)
    }

    pub fn list_history(&self, query: &HistoryListQuery) -> StorageResult<ScanHistoryPage> {
        if query.page == 0 || query.page_size == 0 || query.page_size > 100 {
            return Err(StorageError::InvalidQuery(
                "Page number must be >= 1 and page size between 1 and 100.".into(),
            ));
        }

        let conn = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let offset = (query.page - 1) * query.page_size;

        let mut conditions = Vec::new();
        let mut params_vec: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();

        if let Some(ref search) = query.search {
            let trimmed = search.trim();
            if !trimmed.is_empty() {
                let pattern = format!("%{}%", trimmed.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"));
                conditions.push("(root LIKE ? ESCAPE '\\' OR scan_id LIKE ? ESCAPE '\\')");
                params_vec.push(Box::new(pattern.clone()));
                params_vec.push(Box::new(pattern));
            }
        }

        if let Some(status) = query.status {
            let status_str = serde_json::to_string(&status)?.trim_matches('"').to_string();
            conditions.push("status = ?");
            params_vec.push(Box::new(status_str));
        }

        let where_clause = if conditions.is_empty() {
            "".to_string()
        } else {
            format!("WHERE {}", conditions.join(" AND "))
        };

        let count_sql = format!("SELECT COUNT(*) FROM scans {}", where_clause);
        let total_items: u64 = conn.query_row(
            &count_sql,
            rusqlite::params_from_iter(params_vec.iter().map(|p| p.as_ref())),
            |row| row.get::<_, i64>(0).map(|v| v as u64),
        )?;

        let order_clause = match query.sort {
            HistorySort::StartedDesc => "s.started_at_ms DESC, s.scan_id DESC",
            HistorySort::StartedAsc => "s.started_at_ms ASC, s.scan_id ASC",
            HistorySort::TotalBytesDesc => "s.total_bytes DESC, s.started_at_ms DESC, s.scan_id DESC",
            HistorySort::FileCountDesc => "s.file_count DESC, s.started_at_ms DESC, s.scan_id DESC",
        };

        let list_sql = format!(
            r#"
            SELECT
                s.scan_id, s.root, s.status, s.file_count, s.directory_count, s.total_bytes,
                s.issue_count, s.error_count, s.warning_count, s.started_at_ms, s.finished_at_ms,
                s.duration_ms, s.persisted_at_ms, s.updated_at_ms,
                dr.status AS duplicate_status,
                (SELECT COUNT(*) FROM cleanups c WHERE c.scan_id = s.scan_id) AS cleanup_count
            FROM scans s
            LEFT JOIN duplicate_reports dr ON dr.scan_id = s.scan_id
            {}
            ORDER BY {}
            LIMIT ? OFFSET ?
            "#,
            where_clause, order_clause
        );

        params_vec.push(Box::new(query.page_size as i64));
        params_vec.push(Box::new(offset as i64));

        let mut stmt = conn.prepare(&list_sql)?;
        let items = stmt
            .query_map(
                rusqlite::params_from_iter(params_vec.iter().map(|p| p.as_ref())),
                |row| {
                    let status_str: String = row.get(2)?;
                    let scan_status: ScanStatus = serde_json::from_str(&format!(r#""{}""#, status_str))
                        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(2, rusqlite::types::Type::Text, Box::new(e)))?;

                    let dup_status_str: Option<String> = row.get(14)?;
                    let duplicate_status = match dup_status_str {
                        Some(s) => Some(
                            serde_json::from_str(&format!(r#""{}""#, s))
                                .map_err(|e| rusqlite::Error::FromSqlConversionFailure(14, rusqlite::types::Type::Text, Box::new(e)))?,
                        ),
                        None => None,
                    };

                    Ok(HistoryScanItem {
                        scan_id: row.get(0)?,
                        summary: ScanSummary {
                            root: row.get(1)?,
                            status: scan_status,
                            file_count: row.get::<_, i64>(3)? as u64,
                            directory_count: row.get::<_, i64>(4)? as u64,
                            total_bytes: row.get::<_, i64>(5)? as u64,
                            issue_count: row.get::<_, i64>(6)? as u64,
                            error_count: row.get::<_, i64>(7)? as u64,
                            warning_count: row.get::<_, i64>(8)? as u64,
                            started_at_ms: row.get(9)?,
                            finished_at_ms: row.get(10)?,
                            duration_ms: row.get::<_, i64>(11)? as u64,
                        },
                        duplicate_status,
                        cleanup_count: row.get::<_, i64>(15)? as u64,
                        persisted_at_ms: row.get(12)?,
                        updated_at_ms: row.get(13)?,
                    })
                },
            )?
            .collect::<Result<Vec<_>, _>>()?;

        Ok(ScanHistoryPage {
            items,
            total_items,
            page: query.page,
            page_size: query.page_size,
        })
    }

    pub fn get_scan_detail(&self, scan_id: &str) -> StorageResult<Option<ScanHistoryDetail>> {
        let conn = self.conn.lock().unwrap_or_else(|e| e.into_inner());

        let scan_row = conn
            .query_row(
                r#"
                SELECT
                    scan_id, root, status, file_count, directory_count, total_bytes,
                    issue_count, error_count, warning_count, started_at_ms, finished_at_ms,
                    duration_ms, failure_message, issues_json, analysis_json,
                    persisted_at_ms, updated_at_ms
                FROM scans WHERE scan_id = ?
                "#,
                params![scan_id],
                |row| {
                    let status_str: String = row.get(2)?;
                    let scan_status: ScanStatus = serde_json::from_str(&format!(r#""{}""#, status_str))
                        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(2, rusqlite::types::Type::Text, Box::new(e)))?;

                    let issues_json: String = row.get(13)?;
                    let issues: Vec<ScanIssue> = serde_json::from_str(&issues_json)
                        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(13, rusqlite::types::Type::Text, Box::new(e)))?;

                    let analysis_json: String = row.get(14)?;
                    let analysis: StorageAnalysis = serde_json::from_str(&analysis_json)
                        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(14, rusqlite::types::Type::Text, Box::new(e)))?;

                    Ok((
                        row.get::<_, String>(0)?,
                        ScanSummary {
                            root: row.get(1)?,
                            status: scan_status,
                            file_count: row.get::<_, i64>(3)? as u64,
                            directory_count: row.get::<_, i64>(4)? as u64,
                            total_bytes: row.get::<_, i64>(5)? as u64,
                            issue_count: row.get::<_, i64>(6)? as u64,
                            error_count: row.get::<_, i64>(7)? as u64,
                            warning_count: row.get::<_, i64>(8)? as u64,
                            started_at_ms: row.get(9)?,
                            finished_at_ms: row.get(10)?,
                            duration_ms: row.get::<_, i64>(11)? as u64,
                        },
                        analysis,
                        issues,
                        row.get::<_, i64>(6)? as u64,
                        row.get::<_, Option<String>>(12)?,
                        row.get::<_, i64>(15)?,
                        row.get::<_, i64>(16)?,
                    ))
                },
            )
            .optional()?;

        let Some((id, summary, analysis, issues, total_issue_count, failure_message, persisted_at_ms, updated_at_ms)) = scan_row else {
            return Ok(None);
        };

        let duplicate_report = conn
            .query_row(
                "SELECT report_json FROM duplicate_reports WHERE scan_id = ?",
                params![scan_id],
                |row| {
                    let json_str: String = row.get(0)?;
                    let report: DuplicateReport = serde_json::from_str(&json_str)
                        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e)))?;
                    Ok(report)
                },
            )
            .optional()?;

        let mut stmt = conn.prepare(
            "SELECT report_json FROM cleanups WHERE scan_id = ? ORDER BY finished_at_ms DESC, cleanup_id DESC",
        )?;
        let cleanup_reports = stmt
            .query_map(params![scan_id], |row| {
                let json_str: String = row.get(0)?;
                let report: CleanupReport = serde_json::from_str(&json_str)
                    .map_err(|e| rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e)))?;
                Ok(report)
            })?
            .collect::<Result<Vec<_>, _>>()?;

        Ok(Some(ScanHistoryDetail {
            scan_id: id,
            summary,
            analysis,
            issues,
            total_issue_count,
            failure_message,
            duplicate_report,
            cleanup_reports,
            persisted_at_ms,
            updated_at_ms,
        }))
    }

    pub fn clear_history(&self) -> StorageResult<ClearHistoryResponse> {
        let conn = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let count: u64 = conn.query_row("SELECT COUNT(*) FROM scans", [], |row| {
            row.get::<_, i64>(0).map(|v| v as u64)
        })?;
        conn.execute("DELETE FROM scans", [])?;
        Ok(ClearHistoryResponse {
            cleared_scan_count: count,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::database::open_in_memory;
    use crate::models::{ScanSummary, StorageAnalysis, ScanStatus, HistorySort};

    fn sample_scan_result(scan_id: &str, root: &str, total_bytes: u64) -> ScanResult {
        ScanResult {
            scan_id: scan_id.to_string(),
            summary: ScanSummary {
                root: root.to_string(),
                status: ScanStatus::Completed,
                file_count: 10,
                directory_count: 2,
                total_bytes,
                issue_count: 0,
                error_count: 0,
                warning_count: 0,
                started_at_ms: 1000,
                finished_at_ms: 1500,
                duration_ms: 500,
            },
            entries: Vec::new(),
            issues: Vec::new(),
            failure_message: None,
        }
    }

    #[test]
    fn persists_and_queries_scan_history() {
        let conn = open_in_memory().unwrap();
        let store = HistoryStore::new(conn);

        let result = sample_scan_result("scan-1", "C:\\test", 1024);
        let analysis = StorageAnalysis {
            total_bytes: 1024,
            file_count: 10,
            directory_count: 2,
            ..StorageAnalysis::default()
        };

        assert!(store.persist_scan(&result, &analysis, 1).unwrap());

        let page = store
            .list_history(&HistoryListQuery {
                page: 1,
                page_size: 10,
                search: None,
                status: None,
                sort: HistorySort::StartedDesc,
            })
            .unwrap();

        assert_eq!(page.total_items, 1);
        assert_eq!(page.items.len(), 1);
        assert_eq!(page.items[0].scan_id, "scan-1");
        assert_eq!(page.items[0].summary.total_bytes, 1024);

        let detail = store.get_scan_detail("scan-1").unwrap().unwrap();
        assert_eq!(detail.scan_id, "scan-1");
        assert_eq!(detail.summary.root, "C:\\test");
        assert_eq!(detail.analysis.total_bytes, 1024);

        let cleared = store.clear_history().unwrap();
        assert_eq!(cleared.cleared_scan_count, 1);

        let page_empty = store
            .list_history(&HistoryListQuery {
                page: 1,
                page_size: 10,
                search: None,
                status: None,
                sort: HistorySort::StartedDesc,
            })
            .unwrap();
        assert_eq!(page_empty.total_items, 0);
    }
}

