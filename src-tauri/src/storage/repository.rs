use super::errors::{StorageError, StorageResult};
use crate::models::{
    CleanupReport, ClearHistoryResponse, DuplicateReport, HISTORY_CLEANUP_REPORT_LIMIT,
    HISTORY_SEARCH_MAX_CHARS, HistoryListQuery, HistoryScanItem, HistorySort,
    SCAN_REPORT_ISSUE_LIMIT, ScanHistoryDetail, ScanHistoryPage, ScanIssue, ScanResult, ScanStatus,
    ScanSummary, StorageAnalysis,
};
use rusqlite::{Connection, OptionalExtension, params};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

fn db_generation(generation: u64) -> StorageResult<i64> {
    i64::try_from(generation).map_err(|_| {
        StorageError::Database("State generation exceeded the supported range.".into())
    })
}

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

    #[cfg(test)]
    pub(crate) fn execute_batch_for_test(&self, sql: &str) -> StorageResult<()> {
        let conn = self.conn.lock().unwrap_or_else(|error| error.into_inner());
        conn.execute_batch(sql)?;
        Ok(())
    }

    pub fn persist_scan(
        &self,
        result: &ScanResult,
        analysis: &StorageAnalysis,
        generation: u64,
    ) -> StorageResult<bool> {
        let conn = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let now = now_ms();
        let stored_issues: Vec<_> = result.issues.iter().take(SCAN_REPORT_ISSUE_LIMIT).collect();
        let issues_json = serde_json::to_string(&stored_issues)?;
        let analysis_json = serde_json::to_string(analysis)?;
        let status = serde_json::to_string(&result.summary.status)?
            .trim_matches('"')
            .to_string();

        let generation_i64 = db_generation(generation)?;
        let existing: Option<(i64,)> = conn
            .query_row(
                "SELECT state_generation FROM scans WHERE scan_id = ?",
                params![result.scan_id],
                |row| Ok((row.get(0)?,)),
            )
            .optional()?;

        if let Some((existing_generation,)) = existing
            && generation_i64 <= existing_generation
        {
            return Ok(false);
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
                generation_i64,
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

        let generation_i64 = db_generation(generation)?;
        let existing: Option<(i64,)> = tx
            .query_row(
                "SELECT generation FROM duplicate_reports WHERE scan_id = ?",
                params![scan_id],
                |row| Ok((row.get(0)?,)),
            )
            .optional()?;

        if let Some((existing_generation,)) = existing
            && generation_i64 <= existing_generation
        {
            tx.rollback()?;
            return Ok(false);
        }

        tx.execute(
            r#"
            INSERT INTO duplicate_reports (scan_id, status, report_json, generation, updated_at_ms)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(scan_id) DO UPDATE SET
                status = excluded.status,
                report_json = excluded.report_json,
                generation = excluded.generation,
                updated_at_ms = excluded.updated_at_ms
            WHERE excluded.generation > duplicate_reports.generation
            "#,
            params![scan_id, status, report_json, generation_i64, now],
        )?;

        tx.execute(
            "UPDATE scans SET state_generation = MAX(state_generation, ?), updated_at_ms = ? WHERE scan_id = ?",
            params![generation_i64, now, scan_id],
        )?;
        tx.commit()?;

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

        let existing_generation: Option<i64> = tx
            .query_row(
                "SELECT state_generation FROM scans WHERE scan_id = ?",
                params![scan_id],
                |row| row.get(0),
            )
            .optional()?;

        let Some(existing_generation) = existing_generation else {
            tx.rollback()?;
            return Ok(false);
        };
        let generation_i64 = db_generation(generation)?;
        let state_update_is_current = generation_i64 > existing_generation;

        if state_update_is_current {
            if let Some((res, analysis)) = scan_update {
                let issues: Vec<_> = res.issues.iter().take(SCAN_REPORT_ISSUE_LIMIT).collect();
                let issues_json = serde_json::to_string(&issues)?;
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
                        state_generation = ?,
                        updated_at_ms = ?
                    WHERE scan_id = ? AND state_generation < ?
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
                        generation_i64,
                        now,
                        scan_id,
                        generation_i64,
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
                        generation = excluded.generation,
                        updated_at_ms = excluded.updated_at_ms
                    WHERE excluded.generation > duplicate_reports.generation
                    "#,
                    params![scan_id, dup_status, dup_json, generation_i64, now],
                )?;
            }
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
                generation_i64,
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
        let offset = query
            .page
            .checked_sub(1)
            .and_then(|page_index| page_index.checked_mul(query.page_size))
            .ok_or_else(|| {
                StorageError::InvalidQuery("The requested history page is out of range.".into())
            })?;

        let mut conditions = Vec::new();
        let mut params_vec: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();

        if let Some(ref search) = query.search {
            let trimmed = search.trim();
            if trimmed.chars().count() > HISTORY_SEARCH_MAX_CHARS {
                return Err(StorageError::InvalidQuery(format!(
                    "Search text must be at most {HISTORY_SEARCH_MAX_CHARS} characters."
                )));
            }
            if !trimmed.is_empty() {
                let pattern = format!(
                    "%{}%",
                    trimmed
                        .replace('\\', "\\\\")
                        .replace('%', "\\%")
                        .replace('_', "\\_")
                );
                conditions.push("(root LIKE ? ESCAPE '\\' OR scan_id LIKE ? ESCAPE '\\')");
                params_vec.push(Box::new(pattern.clone()));
                params_vec.push(Box::new(pattern));
            }
        }

        if let Some(status) = query.status {
            let status_str = serde_json::to_string(&status)?
                .trim_matches('"')
                .to_string();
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
            HistorySort::TotalBytesDesc => {
                "s.total_bytes DESC, s.started_at_ms DESC, s.scan_id DESC"
            }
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
                    let scan_status: ScanStatus =
                        serde_json::from_str(&format!(r#""{}""#, status_str)).map_err(|e| {
                            rusqlite::Error::FromSqlConversionFailure(
                                2,
                                rusqlite::types::Type::Text,
                                Box::new(e),
                            )
                        })?;

                    let dup_status_str: Option<String> = row.get(14)?;
                    let duplicate_status = match dup_status_str {
                        Some(s) => {
                            Some(serde_json::from_str(&format!(r#""{}""#, s)).map_err(|e| {
                                rusqlite::Error::FromSqlConversionFailure(
                                    14,
                                    rusqlite::types::Type::Text,
                                    Box::new(e),
                                )
                            })?)
                        }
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
                    let scan_status: ScanStatus =
                        serde_json::from_str(&format!(r#""{}""#, status_str)).map_err(|e| {
                            rusqlite::Error::FromSqlConversionFailure(
                                2,
                                rusqlite::types::Type::Text,
                                Box::new(e),
                            )
                        })?;

                    let issues_json: String = row.get(13)?;
                    let mut issues: Vec<ScanIssue> =
                        serde_json::from_str(&issues_json).map_err(|e| {
                            rusqlite::Error::FromSqlConversionFailure(
                                13,
                                rusqlite::types::Type::Text,
                                Box::new(e),
                            )
                        })?;
                    issues.truncate(SCAN_REPORT_ISSUE_LIMIT);

                    let analysis_json: String = row.get(14)?;
                    let analysis: StorageAnalysis =
                        serde_json::from_str(&analysis_json).map_err(|e| {
                            rusqlite::Error::FromSqlConversionFailure(
                                14,
                                rusqlite::types::Type::Text,
                                Box::new(e),
                            )
                        })?;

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

        let Some((
            id,
            summary,
            analysis,
            issues,
            total_issue_count,
            failure_message,
            persisted_at_ms,
            updated_at_ms,
        )) = scan_row
        else {
            return Ok(None);
        };

        let duplicate_report = conn
            .query_row(
                "SELECT report_json FROM duplicate_reports WHERE scan_id = ?",
                params![scan_id],
                |row| {
                    let json_str: String = row.get(0)?;
                    let report: DuplicateReport = serde_json::from_str(&json_str).map_err(|e| {
                        rusqlite::Error::FromSqlConversionFailure(
                            0,
                            rusqlite::types::Type::Text,
                            Box::new(e),
                        )
                    })?;
                    Ok(report)
                },
            )
            .optional()?;

        let total_cleanup_count: u64 = conn.query_row(
            "SELECT COUNT(*) FROM cleanups WHERE scan_id = ?",
            params![scan_id],
            |row| row.get::<_, i64>(0).map(|count| count as u64),
        )?;
        let cleanup_limit = i64::try_from(HISTORY_CLEANUP_REPORT_LIMIT).unwrap_or(i64::MAX);
        let mut stmt = conn.prepare(
            "SELECT report_json FROM cleanups WHERE scan_id = ? ORDER BY finished_at_ms DESC, cleanup_id DESC LIMIT ?",
        )?;
        let cleanup_reports = stmt
            .query_map(params![scan_id, cleanup_limit], |row| {
                let json_str: String = row.get(0)?;
                let report: CleanupReport = serde_json::from_str(&json_str).map_err(|e| {
                    rusqlite::Error::FromSqlConversionFailure(
                        0,
                        rusqlite::types::Type::Text,
                        Box::new(e),
                    )
                })?;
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
            total_cleanup_count,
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
    use crate::models::{
        CleanupOutcome, CleanupStatus, DuplicateGroup, DuplicateStatus, HistorySort, ScanIssueKind,
        ScanStatus, ScanSummary, StorageAnalysis,
    };
    use crate::storage::database::open_in_memory;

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

    fn sample_analysis(total_bytes: u64) -> StorageAnalysis {
        StorageAnalysis {
            total_bytes,
            file_count: 10,
            directory_count: 2,
            ..StorageAnalysis::default()
        }
    }

    fn sample_duplicate(scan_id: &str, reclaimable: u64) -> DuplicateReport {
        DuplicateReport {
            scan_id: scan_id.into(),
            scan_status: ScanStatus::Completed,
            status: DuplicateStatus::Completed,
            groups: Vec::<DuplicateGroup>::new(),
            total_group_count: 0,
            total_reclaimable_bytes: reclaimable,
            groups_truncated: false,
            candidate_file_count: 0,
            hashed_file_count: 0,
            hashed_bytes: 0,
            issues: Vec::new(),
            total_issue_count: 0,
            failure_message: None,
        }
    }

    fn sample_cleanup(scan_id: &str, index: u64) -> CleanupReport {
        CleanupReport {
            cleanup_id: format!("cleanup-{index}"),
            scan_id: scan_id.into(),
            status: CleanupStatus::Completed,
            started_at_ms: 2_000 + index as i64,
            finished_at_ms: 2_100 + index as i64,
            duration_ms: 100,
            total_targets: 1,
            trashed_count: 1,
            failed_count: 0,
            cancelled_count: 0,
            selected_bytes: 4,
            reclaimable_bytes: 4,
            outcomes: vec![CleanupOutcome {
                group_hash: "group-1".into(),
                relative_path: format!("copy-{index}.txt"),
                name: format!("copy-{index}.txt"),
                size_bytes: 4,
                status: crate::models::CleanupOutcomeStatus::Trashed,
                reason: None,
                message: None,
                space_reclaimable_bytes: 4,
            }],
        }
    }

    fn list_query(page: u32, page_size: u32, search: Option<&str>) -> HistoryListQuery {
        HistoryListQuery {
            page,
            page_size,
            search: search.map(str::to_owned),
            status: None,
            sort: HistorySort::StartedDesc,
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

    #[test]
    fn caps_persisted_issue_previews_and_reports_total_count() {
        let store = HistoryStore::new(open_in_memory().unwrap());
        let mut result = sample_scan_result("scan-1", "C:\\test", 1024);
        result.issues = (0..SCAN_REPORT_ISSUE_LIMIT + 10)
            .map(|index| ScanIssue {
                kind: ScanIssueKind::PermissionDenied,
                path: format!("private/{index}"),
                message: "Permission denied.".into(),
            })
            .collect();
        result.summary.issue_count = result.issues.len() as u64;
        result.summary.error_count = result.issues.len() as u64;

        assert!(
            store
                .persist_scan(&result, &sample_analysis(1024), 1)
                .unwrap()
        );

        let stored_json: String = store
            .conn
            .lock()
            .unwrap()
            .query_row(
                "SELECT issues_json FROM scans WHERE scan_id = 'scan-1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let stored_issues: Vec<ScanIssue> = serde_json::from_str(&stored_json).unwrap();
        assert_eq!(stored_issues.len(), SCAN_REPORT_ISSUE_LIMIT);

        let detail = store.get_scan_detail("scan-1").unwrap().unwrap();
        assert_eq!(detail.issues.len(), SCAN_REPORT_ISSUE_LIMIT);
        assert_eq!(detail.total_issue_count, result.summary.issue_count);
    }

    #[test]
    fn caps_cleanup_history_previews_and_reports_total_count() {
        let store = HistoryStore::new(open_in_memory().unwrap());
        let scan = sample_scan_result("scan-1", "C:\\test", 1024);
        assert!(
            store
                .persist_scan(&scan, &sample_analysis(1024), 1)
                .unwrap()
        );
        let total = HISTORY_CLEANUP_REPORT_LIMIT as u64 + 5;
        for index in 0..total {
            assert!(
                store
                    .persist_cleanup_report(
                        "scan-1",
                        &sample_cleanup("scan-1", index),
                        None,
                        None,
                        index + 2,
                    )
                    .unwrap()
            );
        }

        let detail = store.get_scan_detail("scan-1").unwrap().unwrap();
        assert_eq!(detail.cleanup_reports.len(), HISTORY_CLEANUP_REPORT_LIMIT);
        assert_eq!(detail.total_cleanup_count, total);
        assert_eq!(
            detail.cleanup_reports[0].cleanup_id,
            format!("cleanup-{}", total - 1)
        );
    }

    #[test]
    fn rejects_overflowing_pages_and_oversized_searches() {
        let store = HistoryStore::new(open_in_memory().unwrap());

        let page_error = store
            .list_history(&list_query(u32::MAX, 100, None))
            .unwrap_err();
        assert!(matches!(page_error, StorageError::InvalidQuery(_)));

        let oversized = "x".repeat(HISTORY_SEARCH_MAX_CHARS + 1);
        let search_error = store
            .list_history(&list_query(1, 10, Some(&oversized)))
            .unwrap_err();
        assert!(matches!(search_error, StorageError::InvalidQuery(_)));
    }

    #[test]
    fn stale_scan_and_cleanup_updates_do_not_overwrite_newer_state() {
        let store = HistoryStore::new(open_in_memory().unwrap());
        let newer = sample_scan_result("scan-1", "C:\\test", 2048);
        assert!(
            store
                .persist_scan(&newer, &sample_analysis(2048), 2)
                .unwrap()
        );

        let stale = sample_scan_result("scan-1", "C:\\test", 99);
        assert!(!store.persist_scan(&stale, &sample_analysis(99), 1).unwrap());
        assert!(
            store
                .persist_duplicate_report("scan-1", &sample_duplicate("scan-1", 0), 3)
                .unwrap()
        );

        let stale_cleanup_update = sample_scan_result("scan-1", "C:\\test", 111);
        let stale_duplicate = sample_duplicate("scan-1", 999);
        assert!(
            store
                .persist_cleanup_report(
                    "scan-1",
                    &sample_cleanup("scan-1", 1),
                    Some((&stale_cleanup_update, &sample_analysis(111))),
                    Some(&stale_duplicate),
                    2,
                )
                .unwrap()
        );

        let detail = store.get_scan_detail("scan-1").unwrap().unwrap();
        assert_eq!(detail.summary.total_bytes, 2048);
        assert_eq!(detail.analysis.total_bytes, 2048);
        assert_eq!(
            detail
                .duplicate_report
                .as_ref()
                .map(|report| report.total_reclaimable_bytes),
            Some(0)
        );
        assert_eq!(detail.cleanup_reports.len(), 1);

        let fresh_cleanup_update = sample_scan_result("scan-1", "C:\\test", 512);
        let fresh_duplicate = sample_duplicate("scan-1", 128);
        assert!(
            store
                .persist_cleanup_report(
                    "scan-1",
                    &sample_cleanup("scan-1", 2),
                    Some((&fresh_cleanup_update, &sample_analysis(512))),
                    Some(&fresh_duplicate),
                    4,
                )
                .unwrap()
        );
        let detail = store.get_scan_detail("scan-1").unwrap().unwrap();
        assert_eq!(detail.summary.total_bytes, 512);
        assert_eq!(detail.analysis.total_bytes, 512);
        assert_eq!(
            detail
                .duplicate_report
                .as_ref()
                .map(|report| report.total_reclaimable_bytes),
            Some(128)
        );
    }
}
